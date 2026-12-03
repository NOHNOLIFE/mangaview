// 压缩包测试样本生成器（Node，现场生成，不读任何真实文件）：按需造 ZIP / CBZ 的字节。
// 支持：仅存储与 deflate（另可标成不支持的 bzip2，数据原样存放）、ZipCrypto、WinZip AES（AE-2，AES-128/192/256，仅存储或 deflate）、原始字节文件名（GBK / Shift_JIS，不设 UTF-8 标志）、
// 强制 ZIP64 字段、目录条目、按字节切的分卷（split）与 ZIP 跨卷包（span：.z01… + .zip，记录里的卷号与卷内偏移按卷换算）。
import { createCipheriv, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';

const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
function dos(date) {
  const t = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    d = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { t, d };
}

// ---- 加密 ---------------------------------------------------------------------------------------------------
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crcByte = (c, b) => (CRC[(c ^ b) & 255] ^ (c >>> 8)) >>> 0;
function zipCrypto(password, data, check) {
  let k0 = 0x12345678,
    k1 = 0x23456789,
    k2 = 0x34567890;
  const update = (b) => {
    k0 = crcByte(k0, b);
    k1 = (Math.imul((k1 + (k0 & 255)) >>> 0, 134775813) + 1) >>> 0;
    k2 = crcByte(k2, k1 >>> 24);
  };
  for (const b of Buffer.from(password, 'utf8')) update(b);
  const plain = Buffer.concat([randomBytes(11), Buffer.from([check]), data]),
    out = Buffer.alloc(plain.length);
  for (let i = 0; i < plain.length; i++) {
    const t = (k2 | 2) & 0xffff;
    out[i] = plain[i] ^ ((Math.imul(t, t ^ 1) >>> 8) & 255);
    update(plain[i]);
  }
  return out;
}
/** WinZip AES 的 CTR（计数器 128 位小端、从 1 起），用 Node 的 aes-*-ecb 生成密钥流：测试拿它对照 src/pack/aes.ts。 */
export function winzipCtr(key, data, pos = 0) {
  const first = Math.floor(pos / 16),
    blocks = Math.ceil((pos + data.length) / 16) - first,
    ctr = Buffer.alloc(blocks * 16);
  for (let i = 0; i < blocks; i++) ctr.writeBigUInt64LE(BigInt(first + i + 1), i * 16);
  const c = createCipheriv('aes-' + key.length * 8 + '-ecb', key, null);
  c.setAutoPadding(false);
  const ks = Buffer.concat([c.update(ctr), c.final()]),
    out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks[(pos % 16) + i];
  return out;
}
function aes(password, data, strength) {
  const n = 8 + strength * 8,
    salt = randomBytes(n / 2),
    dk = pbkdf2Sync(Buffer.from(password, 'utf8'), salt, 1000, 2 * n + 2, 'sha1'),
    ct = winzipCtr(dk.subarray(0, n), data),
    mac = createHmac('sha1', dk.subarray(n, 2 * n))
      .update(ct)
      .digest()
      .subarray(0, 10);
  return Buffer.concat([salt, dk.subarray(2 * n), ct, mac]);
}

/**
 * entries：[{ name: string | Buffer（原始字节，不设 UTF-8 标志）, data?: Buffer | string, method?: 'store' | 'deflate' | 'bzip2'（只标方法号 12，数据不压缩：读取端应认作不支持）,
 *   enc?: 'zipcrypto' | 'aes', strength?: 1 | 2 | 3, password?: string, dir?: true, mtime?: Date, utf8?: boolean（默认：string 名字含非 ASCII 时设）}]
 * opts：{ zip64?: true（所有大小与偏移都走 ZIP64 字段）, span?: 每卷字节数（返回 Buffer[]：.z01… 在前、.zip 最后）, password?: 默认密码, prefix?: Buffer（自解压前缀） }
 * 返回 Buffer（span 时为 Buffer[]）。
 */
export function makeZip(entries, opts = {}) {
  const z64 = !!opts.zip64,
    span = opts.span ?? 0,
    head = span ? u32(0x08074b50) : Buffer.alloc(0);
  const locals = [],
    metas = [];
  let pos = head.length;
  const diskOf = (abs) => (span ? Math.floor(abs / span) : 0),
    rel = (abs) => (span ? abs % span : abs);
  for (const e of entries) {
    const nameBuf = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name, 'utf8'),
      utf8 = e.utf8 ?? (!Buffer.isBuffer(e.name) && /[^\x00-\x7f]/.test(e.name)),
      raw = e.dir ? Buffer.alloc(0) : Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '', 'utf8'),
      crc = crc32(raw),
      deflate = e.method === 'deflate',
      body = deflate ? deflateRawSync(raw) : raw,
      password = e.password ?? opts.password,
      { t, d } = dos(e.mtime ?? new Date(2024, 0, 2, 3, 4, 6));
    let method = deflate ? 8 : e.method === 'bzip2' ? 12 : 0,
      flags = utf8 ? 0x800 : 0,
      payload = body,
      extra = Buffer.alloc(0),
      crcField = crc;
    if (e.enc === 'zipcrypto') {
      flags |= 1;
      payload = zipCrypto(password, body, crc >>> 24);
    } else if (e.enc === 'aes') {
      const strength = e.strength ?? 3;
      flags |= 1;
      payload = aes(password, body, strength);
      extra = Buffer.concat([u16(0x9901), u16(7), u16(2), Buffer.from('AE'), Buffer.from([strength]), u16(method)]);
      method = 99;
      crcField = 0;
    }
    const offset = pos,
      lzip = z64 ? Buffer.concat([u16(1), u16(16), u64(raw.length), u64(payload.length)]) : Buffer.alloc(0);
    const local = Buffer.concat([
      u32(0x04034b50),
      u16(z64 ? 45 : 20),
      u16(flags),
      u16(method),
      u16(t),
      u16(d),
      u32(crcField),
      u32(z64 ? 0xffffffff : payload.length),
      u32(z64 ? 0xffffffff : raw.length),
      u16(nameBuf.length),
      u16(lzip.length + extra.length),
      nameBuf,
      lzip,
      extra,
    ]);
    locals.push(local, payload);
    pos += local.length + payload.length;
    metas.push({
      nameBuf,
      flags,
      method,
      t,
      d,
      crcField,
      csize: payload.length,
      usize: raw.length,
      offset,
      extra,
      dir: !!e.dir,
    });
  }
  const cdStart = pos,
    cds = [];
  for (const m of metas) {
    const zx = z64
      ? Buffer.concat([u16(1), u16(28), u64(m.usize), u64(m.csize), u64(rel(m.offset)), u32(diskOf(m.offset))])
      : Buffer.alloc(0);
    cds.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(z64 ? 45 : 20),
        u16(z64 ? 45 : 20),
        u16(m.flags),
        u16(m.method),
        u16(m.t),
        u16(m.d),
        u32(m.crcField),
        u32(z64 ? 0xffffffff : m.csize),
        u32(z64 ? 0xffffffff : m.usize),
        u16(m.nameBuf.length),
        u16(zx.length + m.extra.length),
        u16(0),
        u16(z64 ? 0xffff : diskOf(m.offset)),
        u16(0),
        u32(m.dir ? 0x10 : 0),
        u32(z64 ? 0xffffffff : rel(m.offset)),
        m.nameBuf,
        zx,
        m.extra,
      ]),
    );
  }
  const cd = Buffer.concat(cds),
    tailLen = (z64 ? 56 + 20 : 0) + 22,
    total = cdStart + cd.length + tailLen,
    lastDisk = span ? Math.floor((total - 1) / span) : 0,
    eocd64At = cdStart + cd.length;
  const tail = [];
  if (z64) {
    tail.push(
      Buffer.concat([
        u32(0x06064b50),
        u64(44),
        u16(45),
        u16(45),
        u32(lastDisk),
        u32(diskOf(cdStart)),
        u64(metas.length),
        u64(metas.length),
        u64(cd.length),
        u64(rel(cdStart)),
      ]),
      Buffer.concat([u32(0x07064b50), u32(diskOf(eocd64At)), u64(rel(eocd64At)), u32(lastDisk + 1)]),
    );
  }
  tail.push(
    Buffer.concat([
      u32(0x06054b50),
      u16(z64 ? 0xffff : lastDisk),
      u16(z64 ? 0xffff : diskOf(cdStart)),
      u16(z64 ? 0xffff : metas.length),
      u16(z64 ? 0xffff : metas.length),
      u32(z64 ? 0xffffffff : cd.length),
      u32(z64 ? 0xffffffff : rel(cdStart)),
      u16(0),
    ]),
  );
  const all = Buffer.concat([head, ...locals, cd, ...tail]);
  // 自解压前缀：记录里的偏移按没有前缀写，读取端按中央目录的实际位置校正
  if (opts.prefix && !span) return Buffer.concat([opts.prefix, all]);
  return span ? split(all, span) : all;
}
/** 按字节切（.zip.001…，也用来把跨卷包切成各卷）。 */
export function split(buf, size) {
  const out = [];
  for (let i = 0; i < buf.length; i += size) out.push(buf.subarray(i, i + size));
  return out;
}
/** 内容可按位置推算的文本：第 n 行为 9 位行号加换行（每行 10 字节），byteAt(i) 给出第 i 个字节。 */
export const lines = (n) => {
  const b = Buffer.alloc(n * 10);
  for (let i = 0; i < n; i++) b.write(String(i).padStart(9, '0') + '\n', i * 10, 'latin1');
  return b;
};
export const lineByte = (i) => (String(Math.floor(i / 10)).padStart(9, '0') + '\n').charCodeAt(i % 10);
/** GBK「中文」与 Shift_JIS「テスト」「ｱ」的原始字节。 */
export const GBK_ZHONGWEN = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]);
export const SJIS_TESUTO = Buffer.from([0x83, 0x65, 0x83, 0x58, 0x83, 0x67]);
export const SJIS_HALF_A = Buffer.from([0xb1]);
