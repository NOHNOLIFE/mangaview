// ZIP / CBZ 读取（OpenPack 的 ZIP 实现）。只读文件尾的中央目录建索引，不解条目内容；建好索引后抽检少量条目的本地头（30 字节 + 文件名）以拦住
// 「中央目录尚存但内容已覆写或截断」的损坏包，其余条目在首次打开时核对本地头。
// - ZIP64（扩展字段 0x0001、EOCD64 与其定位记录）；自解压等带前缀数据的单卷包按中央目录的实际位置校正偏移。
// - 分卷：parts 按卷序传入。文件尾记录的「本卷号」> 0 为 ZIP 跨卷包（.z01… + .zip），偏移按各卷起点换算；否则为按字节切的分卷（.zip.001…），直接拼接。
//   都用 new Blob(parts) 拼成一个逻辑文件（不复制）。卷数不对时抛 NotFoundError（missingVolumes）。
// - 文件名编码：有 UTF-8 标志或 Info-ZIP Unicode 路径字段（0x7075）的按 UTF-8；其余整包统一一种：UTF-8 严格解码全部成功即用，
//   否则 GBK 与 Shift_JIS 都试，按字节的合理性打分选（nameScore：常用汉字、假名加分，GBK 扩展区的生僻字、半角片假名等扣分）。
// - 过滤 __MACOSX/、Thumbs.db、.DS_Store、desktop.ini；目录条目不列出；其余文件不论类型全部保留（以后的 txt / pdf 也在索引里）。
// - 取法（PackAccess）：仅存储且未加密 → direct；WinZip AES 加密的仅存储条目 → seekable；deflate、ZipCrypto、AES + deflate → stream。
//   不支持的压缩方法（deflate64、bzip2、LZMA…）与强加密照样列出（索引里标 unsupported），取它时抛 NotReadableError。
// - 密码：加密条目缺密码或不对抛 PasswordError，只读开头校验（ZipCrypto 的 12 字节头、AES 的 2 字节校验值），不解整个条目。
import type { ByteSource, OpenPack, PackAccess, PackEntry, PackIndex, PackReader } from '../types/pack.ts';
import { aesDerive, crc32, ZipCrypto } from './crypto.ts';
import { missingVolumes, notFound, notReadable, passwordError, errName } from './errors.ts';
import { ctrStream, directSource, inflate, seekableSource, streamSource, zipCryptoStream } from './source.ts';
import type { StreamSource } from './source.ts';

const SIG_LOCAL = 0x04034b50,
  SIG_CENTRAL = 0x02014b50,
  SIG_EOCD = 0x06054b50,
  SIG_EOCD64 = 0x06064b50,
  SIG_LOC64 = 0x07064b50;
const u16 = (b: Uint8Array, i: number): number => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number): number => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const u64 = (b: Uint8Array, i: number): number => u32(b, i) + u32(b, i + 4) * 0x100000000;
const bytes = async (blob: Blob, a: number, b: number): Promise<Uint8Array> =>
  new Uint8Array(await blob.slice(a, b).arrayBuffer());

/** 文件名编码的候选（整包统一一种）。 */
export const NAME_ENCODINGS = ['utf-8', 'gbk', 'shift_jis'] as const;
type Legacy = 'gbk' | 'shift_jis';
// 一个名字按 GBK / Shift_JIS 读时的合理性（只看字节，ASCII 不计分）。GBK：GB2312 一级汉字（最常用的 3755 个）+2，
// 二级汉字与符号 0，GBK 扩展区（生僻字）−3；Shift_JIS：平假名、片假名 +3，JIS 第一水准汉字 +2，常用符号（「」・ー 等）+1，第二水准 0，
// 半角片假名 −3（GBK 的汉字字节在 Shift_JIS 里多半落在这里），外字与扩展区 −3；不成字的 −10。
export function nameScore(raw: Uint8Array, enc: Legacy): number {
  let score = 0;
  for (let i = 0; i < raw.length;) {
    const a = raw[i];
    if (a < 0x80) {
      i++;
      continue;
    }
    if (enc === 'shift_jis' && a >= 0xa1 && a <= 0xdf) {
      score -= 3; // 半角片假名
      i++;
      continue;
    }
    const b = raw[i + 1];
    if (b === undefined) return score - 10;
    i += 2;
    if (enc === 'gbk') {
      if (a === 0x80 || a === 0xff || b < 0x40 || b === 0x7f || b === 0xff) score -= 10;
      else if (b >= 0xa1 && a >= 0xb0 && a <= 0xd7) score += 2;
      else if (b >= 0xa1 && ((a >= 0xd8 && a <= 0xf7) || (a >= 0xa1 && a <= 0xa9))) score += 0;
      else score -= 3;
      continue;
    }
    if (!((a >= 0x81 && a <= 0x9f) || (a >= 0xe0 && a <= 0xfc)) || b < 0x40 || b === 0x7f || b > 0xfc) score -= 10;
    else if ((a === 0x82 && b >= 0x9f && b <= 0xf1) || (a === 0x83 && b <= 0x96)) score += 3;
    else if ((a === 0x88 && b >= 0x9f) || (a >= 0x89 && a <= 0x97) || (a === 0x98 && b <= 0x72)) score += 2;
    else if (a === 0x81) score += 1;
    else if (a === 0x82 || a === 0x83 || (a >= 0x98 && a <= 0x9f) || (a >= 0xe0 && a <= 0xea)) score += 0;
    else score -= 3;
  }
  return score;
}
/**
 * 给一批没有 UTF-8 标志的原始文件名选编码（整包一种）：UTF-8 严格解码全部成功即用；否则 GBK 与 Shift_JIS 里先比能无错解出的个数，
 * 再比合理性总分（nameScore；日文名常被 GBK 无错解出而成乱码，所以不能只看能否解码），相同时取 Shift_JIS。
 */
export function pickEncoding(raws: readonly Uint8Array[]): string {
  const decodes = (enc: string): number => {
    const d = new TextDecoder(enc, { fatal: true });
    let ok = 0;
    for (const r of raws)
      try {
        d.decode(r);
        ok++;
      } catch {
        // 这个候选解不了它
      }
    return ok;
  };
  if (decodes('utf-8') === raws.length) return 'utf-8';
  const rate = (enc: Legacy): [number, number] => [decodes(enc), raws.reduce((n, r) => n + nameScore(r, enc), 0)],
    [gOk, gScore] = rate('gbk'),
    [sOk, sScore] = rate('shift_jis');
  return gOk > sOk || (gOk === sOk && gScore > sScore) ? 'gbk' : 'shift_jis';
}

const JUNK_NAMES = new Set(['thumbs.db', '.ds_store', 'desktop.ini']);
/** 系统生成的垃圾条目（不列出）。path 为已规范化的包内路径。 */
export function isJunk(path: string): boolean {
  const parts = path.toLowerCase().split('/');
  return parts.includes('__macosx') || JUNK_NAMES.has(parts[parts.length - 1]);
}
/** 包内路径规范化：'\\' 当作 '/'，去掉空段、'.' 与 '..'。 */
export const cleanPath = (name: string): string =>
  name
    .replaceAll('\\', '/')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/');

function dosTime(date: number, time: number): number | undefined {
  if (!date) return undefined;
  const t = new Date(
    (date >> 9) + 1980,
    ((date >> 5) & 15) - 1,
    date & 31,
    time >> 11,
    (time >> 5) & 63,
    (time & 31) * 2,
  ).getTime();
  return Number.isFinite(t) ? t : undefined;
}

/** 条目在包里的位置与解法（索引之外、reader 内部用）。 */
interface Raw {
  method: number;
  flags: number;
  crc: number;
  time: number;
  /** 本地头的绝对偏移（拼接后的逻辑文件里）。 */
  offset: number;
  packed: number;
  size: number;
  /** 中央目录里的原始文件名（用来核对本地头）。 */
  name: Uint8Array;
  aes?: { strength: number; method: number };
  /** 数据起点（读过本地头后才知道）。 */
  start?: number;
}
const CHECK_SAMPLES = 16;
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
const sampleIndices = (n: number): number[] => {
  if (n <= CHECK_SAMPLES) return Array.from({ length: n }, (_, i) => i);
  const ids = new Set<number>([0, 1, n - 1]),
    mid = CHECK_SAMPLES - ids.size;
  for (let k = 0; k < mid; k++) ids.add(Math.round(2 + (k * (n - 4)) / (mid - 1)));
  return [...ids].sort((a, b) => a - b);
};

// 解不了的：强加密（标志位 6）、仅存储与 deflate 之外的压缩方法、方法 99 却没有 AES 扩展字段。
const unsupported = (r: Raw): boolean => {
  const method = r.aes ? r.aes.method : r.method;
  return !!(r.flags & 0x40) || (method !== 0 && method !== 8) || (r.method === 99 && !r.aes);
};

export const openZip: OpenPack = async (parts, opts) => {
  if (!parts.length) throw notFound('no pack file');
  const all = parts.length === 1 ? parts[0] : new Blob([...parts]),
    total = all.size;
  // 文件尾记录（EOCD）：注释至多 65535 字节，从后往前找签名。
  const tailAt = Math.max(0, total - (22 + 65535 + 20)),
    tail = await bytes(all, tailAt, total);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--)
    if (u32(tail, i) === SIG_EOCD && i + 22 + u16(tail, i + 20) <= tail.length) {
      e = i;
      break;
    }
  if (e < 0) throw notReadable('not a zip file');
  let thisDisk = u16(tail, e + 4),
    cdDisk = u16(tail, e + 6),
    count = u16(tail, e + 10),
    cdSize = u32(tail, e + 12),
    cdOff = u32(tail, e + 16);
  const loc64 = e >= 20 && u32(tail, e - 20) === SIG_LOC64;
  if (loc64) thisDisk = Math.max(0, u32(tail, e - 20 + 16) - 1);
  const spanned = thisDisk > 0;
  if (spanned && parts.length !== thisDisk + 1) throw missingVolumes(thisDisk + 1, parts.length);
  const base: number[] = [0];
  if (spanned) for (let i = 1; i < parts.length; i++) base[i] = base[i - 1] + parts[i - 1].size;
  const abs = (disk: number, off: number): number => (spanned ? (base[disk] ?? NaN) : 0) + off;
  let delta = 0;
  if (loc64) {
    const l = e - 20,
      at = abs(u32(tail, l + 4), u64(tail, l + 8)),
      r = await bytes(all, at, at + 56);
    if (u32(r, 0) !== SIG_EOCD64) throw notReadable('bad zip64 end record');
    cdDisk = u32(r, 20);
    count = u64(r, 32);
    cdSize = u64(r, 40);
    cdOff = u64(r, 48);
  } else if (!spanned) delta = tailAt + e - (cdOff + cdSize); // 前面多出的数据（自解压包）：按中央目录实际所在处校正
  if (delta < 0) delta = 0;
  const cdAt = abs(cdDisk, cdOff) + delta;
  if (!Number.isFinite(cdAt) || cdAt + cdSize > total) throw notReadable('bad central directory');
  const cd = await bytes(all, cdAt, cdAt + cdSize);

  // 中央目录逐项解析。
  interface Item {
    raw: Raw;
    name: Uint8Array;
    utf8: boolean;
    unicode?: string;
    encrypted: boolean;
    lastModified?: number;
    dir: boolean;
  }
  const items: Item[] = [];
  let p = 0,
    n = 0;
  for (; n < count && p + 46 <= cd.length && u32(cd, p) === SIG_CENTRAL; n++) {
    const flags = u16(cd, p + 8),
      nameLen = u16(cd, p + 28),
      extraLen = u16(cd, p + 30),
      commentLen = u16(cd, p + 32);
    if (p + 46 + nameLen + extraLen + commentLen > cd.length) throw notReadable('bad central directory');
    const name = cd.subarray(p + 46, p + 46 + nameLen),
      extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
    let packed = u32(cd, p + 20),
      size = u32(cd, p + 24),
      offset = u32(cd, p + 42),
      disk = u16(cd, p + 34),
      lastModified = dosTime(u16(cd, p + 14), u16(cd, p + 12)),
      unicode: string | undefined,
      aes: Raw['aes'];
    for (let x = 0; x + 4 <= extra.length;) {
      const id = u16(extra, x),
        len = u16(extra, x + 2),
        d = extra.subarray(x + 4, x + 4 + len);
      x += 4 + len;
      if (id === 0x0001) {
        // ZIP64：只有主记录里为全 1 的字段才出现，按固定顺序
        let q = 0;
        if (size === 0xffffffff && q + 8 <= d.length) ((size = u64(d, q)), (q += 8));
        if (packed === 0xffffffff && q + 8 <= d.length) ((packed = u64(d, q)), (q += 8));
        if (offset === 0xffffffff && q + 8 <= d.length) ((offset = u64(d, q)), (q += 8));
        if (disk === 0xffff && q + 4 <= d.length) disk = u32(d, q);
      } else if (id === 0x7075 && d.length > 5 && d[0] === 1 && u32(d, 1) === crc32(name)) {
        unicode = new TextDecoder().decode(d.subarray(5));
      } else if (id === 0x5455 && d.length >= 5 && d[0] & 1) {
        lastModified = u32(d, 1) * 1000;
      } else if (id === 0x000a && d.length >= 8) {
        for (let t = 4; t + 4 <= d.length;) {
          const tag = u16(d, t),
            sz = u16(d, t + 2);
          if (tag === 1 && sz >= 8 && t + 12 <= d.length) {
            lastModified = Math.round(u64(d, t + 4) / 10000 - 11644473600000);
            break;
          }
          t += 4 + sz;
        }
      } else if (id === 0x9901 && d.length >= 7) {
        aes = { strength: d[4], method: u16(d, 5) };
      }
    }
    const last = name[name.length - 1];
    items.push({
      raw: {
        method: u16(cd, p + 10),
        flags,
        crc: u32(cd, p + 16),
        time: u16(cd, p + 12),
        offset: abs(disk, offset) + delta,
        packed,
        size,
        name,
        ...(aes ? { aes } : {}),
      },
      name,
      utf8: !!(flags & 0x800),
      ...(unicode ? { unicode } : {}),
      encrypted: !!(flags & 1),
      ...(lastModified !== undefined && Number.isFinite(lastModified) ? { lastModified } : {}),
      dir: last === 0x2f || last === 0x5c || (!!(u32(cd, p + 38) & 0x10) && size === 0),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (count > 0 && (!items.length || (n < count && p + 46 <= cd.length))) throw notReadable('bad central directory');
  const legacy = items.filter((it) => !it.utf8 && it.unicode === undefined).map((it) => it.name),
    dec = new TextDecoder(legacy.length ? pickEncoding(legacy) : 'utf-8'),
    utf8 = new TextDecoder();

  const info = new Map<PackEntry, Raw>(),
    seen = new Set<string>(),
    entries: PackEntry[] = [];
  for (const it of items) {
    if (it.dir) continue;
    const path = cleanPath(it.unicode ?? (it.utf8 ? utf8 : dec).decode(it.name));
    if (!path || isJunk(path) || seen.has(path)) continue;
    seen.add(path);
    const r = it.raw;
    if (!Number.isFinite(r.offset) || r.offset < 0 || r.offset + 30 + r.name.length + r.packed > total)
      throw notReadable('entry data out of range');
    const method = r.aes ? r.aes.method : r.method,
      stored = method === 0,
      access: PackAccess = !it.encrypted ? (stored ? 'direct' : 'stream') : r.aes && stored ? 'seekable' : 'stream';
    const entry: PackEntry = {
      path,
      size: r.size,
      packed: r.packed,
      ...(it.lastModified !== undefined ? { lastModified: it.lastModified } : {}),
      encrypted: it.encrypted,
      access,
      ...(unsupported(r) ? { unsupported: true as const } : {}),
    };
    entries.push(entry);
    info.set(entry, r);
  }
  const index: PackIndex = {
    format: 'zip',
    entries,
    encrypted: entries.some((x) => x.encrypted),
    encryptedNames: false,
  };

  // 顺序解的来源：包关闭时丢掉它们的游标（弱引用，不拦着回收）。
  let live: Array<WeakRef<StreamSource>> = [];
  const track = (s: StreamSource): StreamSource => {
    if (live.length >= 64) live = live.filter((w) => w.deref());
    live.push(new WeakRef(s));
    return s;
  };
  async function start(r: Raw): Promise<number> {
    if (r.start !== undefined) return r.start;
    const need = 30 + r.name.length,
      h = await bytes(all, r.offset, r.offset + need);
    if (h.length < need || u32(h, 0) !== SIG_LOCAL) throw notReadable('bad local header');
    const lFlags = u16(h, 6),
      lMethod = u16(h, 8),
      lCrc = u32(h, 14),
      lPacked = u32(h, 18),
      lSize = u32(h, 22),
      lNameLen = u16(h, 26),
      lExtraLen = u16(h, 28),
      dd = !!((lFlags | r.flags) & 8);
    if (
      lMethod !== r.method ||
      lNameLen !== r.name.length ||
      !sameBytes(h.subarray(30, need), r.name) ||
      (lPacked !== 0xffffffff && !(dd && lPacked === 0) && lPacked !== r.packed) ||
      (lSize !== 0xffffffff && !(dd && lSize === 0) && lSize !== r.size) ||
      (!(dd && lCrc === 0) && lCrc !== r.crc)
    )
      throw notReadable('bad local header');
    const at = r.offset + need + lExtraLen;
    if (at + r.packed > total) throw notReadable('entry data out of range');
    return (r.start = at);
  }
  for (const i of sampleIndices(entries.length)) await start(info.get(entries[i])!);
  async function open(entry: PackEntry, password = opts?.password): Promise<ByteSource> {
    const r = info.get(entry);
    if (!r) throw notFound('not an entry of this pack');
    const method = r.aes ? r.aes.method : r.method;
    if (unsupported(r)) throw notReadable('unsupported zip method ' + method);
    const a = await start(r),
      b = a + r.packed;
    if (b > total) throw notReadable('entry data out of range');
    if (!(r.flags & 1))
      return method === 0
        ? directSource(all.slice(a, a + r.size))
        : track(streamSource(r.size, () => inflate(all.slice(a, b).stream())));
    if (password == null) throw passwordError();
    if (r.aes) {
      const sl = 4 + r.aes.strength * 4,
        head = await bytes(all, a, a + sl + 2),
        { key, verifier } = await aesDerive(password, head.subarray(0, sl), r.aes.strength);
      if (verifier[0] !== head[sl] || verifier[1] !== head[sl + 1]) throw passwordError();
      const cipher = all.slice(a + sl + 2, b - 10);
      return method === 0
        ? seekableSource(cipher, key)
        : track(streamSource(r.size, () => inflate(cipher.stream().pipeThrough(ctrStream(key)))));
    }
    const head = await bytes(all, a, a + 12),
      z = ZipCrypto.of(password);
    z.decrypt(head);
    // 校验字节：有数据描述符（标志位 3）时取修改时间的高字节，否则取 CRC 的高字节
    if (head[11] !== (r.flags & 8 ? (r.time >>> 8) & 255 : r.crc >>> 24)) throw passwordError();
    const body = all.slice(a + 12, b),
      plain = (): ReadableStream<Uint8Array<ArrayBuffer>> => body.stream().pipeThrough(zipCryptoStream(z.clone()));
    return track(streamSource(r.size, method === 8 ? () => inflate(plain()) : plain));
  }
  const reader: PackReader = {
    index,
    open,
    async checkPassword(password) {
      const e = entries.find((x) => x.encrypted);
      if (!e) return true;
      try {
        await open(e, password);
        return true;
      } catch (x) {
        if (errName(x) === 'PasswordError') return false;
        throw x;
      }
    },
    close() {
      for (const w of live) w.deref()?.close();
      live = [];
    },
  };
  return reader;
};
