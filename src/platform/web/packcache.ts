// 解压缓存（PackCache 的 Web 实现）：数据文件夹的 cache/pack/（没选数据文件夹而用了「暂用浏览器存储」时在 OPFS 里，布局相同）。
// 契约见 types/pack.ts；规则见 {HiBako_H}/pwa/docs/guide/engineering/data.md「存储位置」与 performance.md「压缩包」。
// 布局：cache/pack/index.json（包指纹 → { d: 目录名, s: { 切片名: [字节数, 最近访问] } }）+ <包指纹哈希>/{ id（包指纹原文，丢了索引时重建用）, <条目路径哈希>-<偏移（36 进制）>… }。
//   边解压边播放时解出的内容按切片存（切片大小与偏移由 pack/slices.ts 定），键为「条目 + 偏移」；文件名一律是哈希加偏移、不带扩展名（不被系统索引、不生成缩略图），
//   索引里也只有哈希，不留包内路径。旧版的整条缓存（只有条目哈希的文件、v1 索引）在重建索引时删掉。
// - put：一个切片整块交来（Blob），createWritable 写，close 才替换进去、才记进索引并立即写进盘上的索引（写到一半中断不留半截）；写入期间对这个包持有共享锁，不被别的窗口淘汰。
// - 索引：内存里一份，改动记成操作，去抖（约 1 秒；新写的切片立即）后在 Web Lock 'mv-pack-index' 里「读盘上最新的 → 应用本窗口的操作 → 写回」，再经 BroadcastChannel
//   （'mv-pack-cache'）通知别的窗口下次用到时重读；读不出（丢了、坏了、旧版）按目录重建（各包目录里的 id 文件、切片文件的大小与修改时间）。
// - 淘汰（core/packlru.ts，以切片为单位，单个文件不设上限）：写入前放不下（加上新切片超过上限的 90%）先按最近访问淘汰到 70% 减去新切片，腾不出（加上仍超过上限）就不写；
//   写入后超过 90% 再淘汰到 70%。跳过：guard 守护的切片（播放中条目当前位置附近的）；别的窗口打开中的包（Web Lock 'mv-pack:<指纹>' 共享模式）——
//   本窗口没 hold 的包，淘汰前以 ifAvailable 试取排他锁，取不到就跳过整个包；本窗口 hold 的包直接按切片淘汰（被别的窗口同时用着时，它们读切片失败会退回解码）。
//   清空时跳过打开中的包（本窗口或别的窗口 hold、正在写入的）。
// - 数据文件夹不可用（未选、没授权）时：get 为 null、put 为 false、usage 为 0，不抛错。位置变化（host.onChange）后丢掉内存里的一切重新开始。
import type { DataDirHost } from '../../types/platform.ts';
import type { PackCache } from '../../types/pack.ts';
import { cacheLimits, pickEvict, usedBy } from '../../core/packlru.ts';
import type { PackUse } from '../../core/packlru.ts';
import { withTimeout } from '../../core/async.ts';
import { dirHandle } from './datadir.ts';

const INDEX = 'index.json',
  ID = 'id',
  LOCK = 'mv-pack:', // + 包指纹：hold 共享，淘汰时 ifAvailable 排他
  INDEX_LOCK = 'mv-pack-index',
  SAVE_DELAY = 1000,
  TOUCH_EVERY = 60000, // 访问时间至多每分钟记一次盘
  WAIT = 5000; // get 的限时（卡住的磁盘当作没缓存）
const SLICE_NAME = /^([0-9a-f]{16})-([0-9a-z]+)$/,
  OLD_ENTRY = /^[0-9a-f]{16}$/; // 旧版的整条缓存

interface PackRec {
  /** 目录名（包指纹的哈希）。 */
  d: string;
  /** 切片名 → [字节数, 最近访问]。 */
  s: Record<string, [number, number]>;
}
interface Index {
  v: 2;
  packs: Record<string, PackRec>;
}
type Op =
  | { t: 'put'; fp: string; d: string; s: string; size: number; at: number }
  | { t: 'touch'; fp: string; s: string; at: number }
  | { t: 'del'; fp: string }
  | { t: 'delSlice'; fp: string; s: string };

// 64 位的字符串哈希（两路 32 位混合），16 位十六进制：目录名与条目文件名。
export function hashName(s: string): string {
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

/** 切片文件名：条目路径的哈希 + '-' + 偏移（36 进制）。 */
export const sliceName = (entry: string, offset: number): string => hashName(entry) + '-' + offset.toString(36);

function apply(ix: Index, op: Op): void {
  const rec = ix.packs[op.fp];
  if (op.t === 'put') {
    const r = (ix.packs[op.fp] ??= { d: op.d, s: {} });
    r.s[op.s] = [op.size, Math.max(op.at, r.s[op.s]?.[1] ?? 0)];
  } else if (op.t === 'touch') {
    const x = rec?.s[op.s];
    if (x) x[1] = Math.max(x[1], op.at);
  } else if (op.t === 'del') delete ix.packs[op.fp];
  else if (rec) {
    delete rec.s[op.s];
    if (!Object.keys(rec.s).length) delete ix.packs[op.fp]; // 没有切片了：不再算有缓存的包（空目录清空时删掉）
  }
}
// 淘汰用的一项：id = 包指纹 + '\n' + 切片名。
const usesOf = (ix: Index): PackUse[] =>
  Object.entries(ix.packs).flatMap(([fp, r]) =>
    Object.entries(r.s).map(([s, [size, at]]) => ({ id: fp + '\n' + s, size, at })),
  );
const split = (id: string): [string, string] => {
  const i = id.lastIndexOf('\n');
  return [id.slice(0, i), id.slice(i + 1)];
};

// 目录的异步遍历不在 TypeScript 的 DOM 库（DOM.AsyncIterable 未启用）里：在这里声明一次。
type Entries = { entries(): AsyncIterableIterator<[string, FileSystemHandle]> };
const entriesOf = (d: FileSystemDirectoryHandle) => (d as unknown as Entries).entries();
const notFound = (e: unknown) => (e as { name?: string } | null)?.name === 'NotFoundError';

async function readIndex(dir: FileSystemDirectoryHandle): Promise<Index | null> {
  try {
    const ix = JSON.parse(await (await (await dir.getFileHandle(INDEX)).getFile()).text()) as Index;
    return ix && ix.v === 2 && ix.packs && typeof ix.packs === 'object' ? ix : null;
  } catch {
    return null;
  }
}
async function writeText(dir: FileSystemDirectoryHandle, name: string, text: string): Promise<void> {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(text);
  await w.close();
}
// 索引丢了、坏了或是旧版：按目录重建。只删旧版的整条缓存文件（别的不认识的可能是别的窗口正在写的临时文件）；认不出的目录（没有 id）不计入，清空时一并删掉。
async function rebuild(dir: FileSystemDirectoryHandle): Promise<Index> {
  const ix: Index = { v: 2, packs: {} };
  for await (const [name, h] of entriesOf(dir)) {
    if (h.kind !== 'directory') continue;
    const sub = h as FileSystemDirectoryHandle;
    let fp: string | null = null;
    const s: PackRec['s'] = {},
      old: string[] = [];
    try {
      for await (const [n, fh] of entriesOf(sub)) {
        if (fh.kind !== 'file') continue;
        if (OLD_ENTRY.test(n)) {
          old.push(n);
          continue;
        }
        const f = await (fh as FileSystemFileHandle).getFile();
        if (n === ID) fp = await f.text();
        else if (SLICE_NAME.test(n) && f.size) s[n] = [f.size, f.lastModified];
      }
      for (const n of old) await sub.removeEntry(n).catch(() => {});
    } catch {
      continue;
    }
    if (fp && hashName(fp) === name && Object.keys(s).length) ix.packs[fp] = { d: name, s };
  }
  return ix;
}

// Web Locks：没有时（极旧的浏览器）当作总能取到。
const lockManager = (): LockManager | undefined => (navigator as { locks?: LockManager }).locks;
function tryLock(name: string): Promise<(() => void) | null> {
  const l = lockManager();
  if (!l) return Promise.resolve(() => {});
  return new Promise((resolve, reject) => {
    l.request(name, { mode: 'exclusive', ifAvailable: true }, (lock) => {
      if (!lock) return resolve(null);
      return new Promise<void>((done) => resolve(done));
    }).catch(reject);
  });
}
const withLock = <T>(name: string, fn: () => Promise<T>): Promise<T> => {
  const l = lockManager();
  return l ? l.request(name, fn) : fn();
};

export function createPackCache(host: DataDirHost, maxBytes: () => number): PackCache {
  let rootP: Promise<FileSystemDirectoryHandle | null> | null = null,
    idx: Index | null = null,
    loading: Promise<Index> | null = null,
    stale = false,
    ops: Op[] = [],
    flying = new Set<Op[]>(), // 正在写进盘里的批次
    timer: ReturnType<typeof setTimeout> | 0 = 0;
  const held = new Map<string, number>(), // 本窗口 hold 的包（引用计数）
    writing = new Map<string, Promise<boolean>>(), // 包指纹 + '\n' + 切片名 → 进行中的 put
    guards = new Map<string, Set<() => readonly [number, number]>>(); // 包指纹 + '\n' + 条目哈希 → 守护的范围
  let channel: BroadcastChannel | null | undefined; // 第一次用到缓存时才建
  const listen = () => {
    if (channel !== undefined) return;
    channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('mv-pack-cache') : null;
    channel?.addEventListener('message', () => (stale = true));
  };
  host.onChange(() => {
    rootP = idx = loading = null;
    ops = [];
    stale = false;
  });

  const root = (): Promise<FileSystemDirectoryHandle | null> => (
    listen(),
    (rootP ??= host
      .dir(['cache', 'pack'])
      .then((r) => r && dirHandle(r))
      .catch(() => null)
      .then((h) => {
        if (!h) rootP = null; // 不可用不记住：选好位置、恢复授权后下次就能用
        return h;
      }))
  );
  function index(dir: FileSystemDirectoryHandle): Promise<Index> {
    if (idx && !stale) return Promise.resolve(idx);
    return (loading ??= (async () => {
      stale = false;
      const ix = (await readIndex(dir)) ?? (await rebuild(dir));
      for (const batch of flying) for (const op of batch) apply(ix, op);
      for (const op of ops) apply(ix, op);
      return (idx = ix);
    })().finally(() => (loading = null)));
  }
  function record(op: Op): void {
    if (idx) apply(idx, op);
    ops.push(op);
    timer ||= setTimeout(() => void flush(), SAVE_DELAY);
  }
  // 把本窗口的操作写进盘上的索引（读最新的、应用、写回，在索引锁里完成），再通知别的窗口。
  async function flush(): Promise<void> {
    clearTimeout(timer);
    timer = 0;
    const dir = await root();
    if (!dir || !ops.length) return;
    const mine = ops;
    ops = [];
    flying.add(mine);
    try {
      await withLock(INDEX_LOCK, async () => {
        const ix = (await readIndex(dir)) ?? (await rebuild(dir));
        // 连同别的还没写完的批次与之后新记的操作（都可重复应用）：写回的、留在内存里的索引都不漏掉它们；
        // 写盘期间又记下的操作在换上内存索引前再补一次
        const catchUp = (): void => {
          for (const batch of flying) for (const op of batch) apply(ix, op);
          for (const op of ops) apply(ix, op);
        };
        catchUp();
        await writeText(dir, INDEX, JSON.stringify(ix));
        catchUp();
        idx = ix;
        stale = false;
      });
      channel?.postMessage('index');
    } catch {
      // 写不了索引：内存里的照用，丢了下次按目录重建
    } finally {
      flying.delete(mine);
    }
  }
  const isHeld = (fp: string) => (held.get(fp) ?? 0) > 0 || [...writing.keys()].some((k) => k.startsWith(fp + '\n'));
  // 守护中的切片：播放中的条目当前位置附近的。
  function guarded(ix: Index, id: string): boolean {
    const [fp, s] = split(id),
      m = SLICE_NAME.exec(s),
      near = m && guards.get(fp + '\n' + m[1]);
    if (!m || !near?.size) return false;
    const from = parseInt(m[2], 36),
      to = from + (ix.packs[fp]?.s[s]?.[0] ?? 0);
    for (const f of near) {
      const [a, b] = f();
      if (from < b && to > a) return true;
    }
    return false;
  }
  // 删一个包的目录（清空）：先试取排他锁（打开中的包在别的窗口持有共享锁），取不到返回 false。
  async function evictPack(dir: FileSystemDirectoryHandle, fp: string, d = hashName(fp)): Promise<boolean> {
    const release = await tryLock(LOCK + fp).catch(() => null);
    if (!release) return false;
    try {
      await dir.removeEntry(d, { recursive: true }).catch((e) => {
        if (!notFound(e)) throw e;
      });
      record({ t: 'del', fp });
      return true;
    } catch {
      return false;
    } finally {
      release();
    }
  }
  // 删一个包里的几个切片：本窗口 hold 的直接删；否则先试取排他锁（别的窗口打开着就取不到），取不到返回 false。
  async function evictSlices(dir: FileSystemDirectoryHandle, ix: Index, fp: string, names: string[]): Promise<boolean> {
    const rec = ix.packs[fp];
    if (!rec) return false;
    const release = (held.get(fp) ?? 0) > 0 ? () => {} : await tryLock(LOCK + fp).catch(() => null);
    if (!release) return false;
    try {
      const sub = await dir.getDirectoryHandle(rec.d).catch((e) => {
        if (notFound(e)) return null;
        throw e;
      });
      for (const s of names) {
        await sub?.removeEntry(s).catch((e) => {
          if (!notFound(e)) throw e;
        });
        record({ t: 'delSlice', fp, s });
      }
      return true;
    } catch {
      return false;
    } finally {
      release();
    }
  }
  // 按最近访问淘汰到 target 以下；守护中的切片、正在写的、别的窗口打开中的包跳过。
  async function trim(dir: FileSystemDirectoryHandle, target: number): Promise<void> {
    const skip = new Set<string>();
    for (;;) {
      const ix = await index(dir);
      const ids = pickEvict(usesOf(ix), target, (id) => skip.has(split(id)[0]) || writing.has(id) || guarded(ix, id));
      if (!ids.length) return;
      const byPack = new Map<string, string[]>();
      for (const id of ids) {
        const [fp, s] = split(id);
        byPack.set(fp, [...(byPack.get(fp) ?? []), s]);
      }
      for (const [fp, names] of byPack) if (!(await evictSlices(dir, ix, fp, names))) skip.add(fp);
    }
  }
  async function store(
    pack: string,
    entry: string,
    offset: number,
    data: Blob,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const dir = await root();
    if (!dir || signal?.aborted) return false;
    let ix = await index(dir);
    const s = sliceName(entry, offset),
      d = hashName(pack),
      size = data.size;
    if (ix.packs[pack]?.s[s]?.[0] === size) return true;
    const lim = cacheLimits(maxBytes());
    if (usedBy(usesOf(ix)) + size > lim.high) await trim(dir, Math.max(0, lim.low - size));
    ix = await index(dir);
    if (usedBy(usesOf(ix)) + size > maxBytes()) return false; // 腾不出地方（都在守护中或打开中）
    const sub = await dir.getDirectoryHandle(d, { create: true });
    try {
      await sub.getFileHandle(ID);
    } catch {
      await writeText(sub, ID, pack);
    }
    const fh = await sub.getFileHandle(s, { create: true });
    let w: FileSystemWritableFileStream | null = null;
    try {
      w = await fh.createWritable();
      await w.write(data);
      if (signal?.aborted) throw new DOMException('', 'AbortError');
      await w.close();
    } catch {
      await w?.abort().catch(() => {});
      if (!ix.packs[pack]?.s[s]) await sub.removeEntry(s).catch(() => {});
      return false;
    }
    record({ t: 'put', fp: pack, d, s, size, at: Date.now() });
    await flush(); // 新切片马上记进盘上的索引（不等去抖），写好才算写完：随即关掉页面也不会留下索引里没有的切片
    if (usedBy(usesOf(await index(dir))) > lim.high) await trim(dir, lim.low);
    return true;
  }

  const cache: PackCache = {
    async get(pack, entry, offset) {
      const read = async (): Promise<File | null> => {
        const dir = await root();
        if (!dir) return null;
        const rec = (await index(dir)).packs[pack],
          s = sliceName(entry, offset),
          x = rec?.s[s];
        if (!rec || !x) return null;
        let f: File | null = null;
        try {
          f = await (await (await dir.getDirectoryHandle(rec.d)).getFileHandle(s)).getFile();
        } catch {}
        if (!f || f.size !== x[0]) {
          record({ t: 'delSlice', fp: pack, s }); // 被删了或不完整：当作没有
          return null;
        }
        const now = Date.now();
        if (now - x[1] > TOUCH_EVERY) record({ t: 'touch', fp: pack, s, at: now });
        return f;
      };
      return withTimeout(read(), WAIT).catch(() => null);
    },
    put(pack, entry, offset, data, signal) {
      const key = pack + '\n' + sliceName(entry, offset),
        running = writing.get(key);
      if (running) return running;
      const release = cache.hold(pack); // 写入期间不被别的窗口淘汰
      const job = store(pack, entry, offset, data, signal)
        .catch(() => false)
        .finally(() => {
          writing.delete(key);
          release();
        });
      writing.set(key, job);
      return job;
    },
    guard(pack, entry, near) {
      const key = pack + '\n' + hashName(entry),
        set = guards.get(key) ?? new Set();
      guards.set(key, set);
      set.add(near);
      return () => {
        set.delete(near);
        if (!set.size && guards.get(key) === set) guards.delete(key);
      };
    },
    hold(pack) {
      held.set(pack, (held.get(pack) ?? 0) + 1);
      let done = false,
        unlock: (() => void) | null = null;
      lockManager()
        ?.request(
          LOCK + pack,
          { mode: 'shared' },
          () =>
            new Promise<void>((r) => {
              if (done) r();
              else unlock = r;
            }),
        )
        .catch(() => {});
      return () => {
        if (done) return;
        done = true;
        const n = (held.get(pack) ?? 1) - 1;
        if (n > 0) held.set(pack, n);
        else held.delete(pack);
        unlock?.();
      };
    },
    async drop(pack) {
      const dir = await root();
      if (!dir) return;
      await dir.removeEntry(hashName(pack), { recursive: true }).catch(() => {});
      record({ t: 'del', fp: pack });
      await flush();
    },
    async packs() {
      const dir = await root();
      return dir ? Object.keys((await index(dir)).packs) : [];
    },
    async usage() {
      const dir = await root();
      return dir ? usedBy(usesOf(await index(dir))) : 0;
    },
    // 清空：打开中的包（本窗口或别的窗口 hold、正在写入的）留下，其余连同认不出的目录一并删掉。
    async clear() {
      const dir = await root();
      if (!dir) return;
      const ix = await index(dir);
      for (const [fp, rec] of Object.entries(ix.packs)) if (!isHeld(fp)) await evictPack(dir, fp, rec.d);
      const known = new Set(Object.values(ix.packs).map((r) => r.d));
      for await (const [name, h] of entriesOf(dir)) {
        if (h.kind !== 'directory' || known.has(name)) continue;
        let fp = '';
        try {
          fp = await (await (await (h as FileSystemDirectoryHandle).getFileHandle(ID)).getFile()).text();
        } catch {}
        if (fp && hashName(fp) === name) {
          if (!isHeld(fp)) await evictPack(dir, fp, name);
        } else await dir.removeEntry(name, { recursive: true }).catch(() => {});
      }
      await flush();
    },
  };
  return cache;
}
