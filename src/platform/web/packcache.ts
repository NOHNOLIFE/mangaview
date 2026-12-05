// 数据文件夹 cache/pack/ 下的分片解压缓存，切片大小与偏移由 pack/slices.ts 决定。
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
  d: string;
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
    if (!Object.keys(rec.s).length) delete ix.packs[op.fp]; // 空包不再占位，便于清空时移除空目录
  }
}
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
// 重建索引时仅删除旧版整条缓存，保留不认识的文件避免误删其他窗口正在写的临时文件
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
    flying = new Set<Op[]>(),
    timer: ReturnType<typeof setTimeout> | 0 = 0;
  const held = new Map<string, number>(),
    writing = new Map<string, Promise<boolean>>(),
    guards = new Map<string, Set<() => readonly [number, number]>>();
  let channel: BroadcastChannel | null | undefined; // 首次使用时惰性建通道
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
