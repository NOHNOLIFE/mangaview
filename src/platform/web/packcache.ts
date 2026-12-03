// 解压缓存（PackCache 的 Web 实现）：数据文件夹的 cache/pack/（没选数据文件夹而用了「暂用浏览器存储」时在 OPFS 里，布局相同）。
// 契约见 types/pack.ts；规则见 {HiBako_H}/pwa/docs/guide/engineering/data.md「存储位置」与 performance.md「压缩包」。
// 布局：cache/pack/index.json（包指纹 → { d: 目录名, at: 最近访问, e: { 条目名哈希: 字节数 } }）+ <包指纹哈希>/{ id（包指纹原文，丢了索引时重建用）, <条目路径哈希>… }。
//   文件名一律是哈希、不带扩展名（不被系统索引、不生成缩略图）；索引里也只有哈希，不留包内路径。
// - put：createWritable 流式写（按约 1MB 攒块写入，不在内存里攒整份；单个条目可达上限的一半，默认 5GB），写完 close 才替换进去、才记进索引（写到一半中断不留半截）；
//   写入期间对这个包持有共享锁，不被别的窗口淘汰。
// - 索引：内存里一份，改动记成操作，去抖（约 1 秒）后在 Web Lock 'mv-pack-index' 里「读盘上最新的 → 应用本窗口的操作 → 写回」，再经 BroadcastChannel
//   （'mv-pack-cache'）通知别的窗口下次用到时重读；读不出（丢了、坏了）按目录重建（各包目录里的 id 文件、条目文件的大小与修改时间）。
// - 淘汰（core/packlru.ts）：写入前放不下（加上新条目超过上限的 90%）先按最近访问淘汰别的包到 70% 减去新条目，腾不出（加上仍超过上限）就不写；
//   写入后超过 90% 再淘汰到 70%。hold 中的包（Web Lock 'mv-pack:<指纹>' 共享模式）跳过：淘汰前以 ifAvailable 试取排他锁，取不到就跳过。清空同样跳过打开中的包。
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
  CHUNK = 1 << 20, // 写入攒块的大小
  SAVE_DELAY = 1000,
  TOUCH_EVERY = 60000, // 访问时间至多每分钟记一次盘
  WAIT = 5000; // get 的限时（卡住的磁盘当作没缓存）

interface PackRec {
  /** 目录名（包指纹的哈希）。 */
  d: string;
  at: number;
  /** 条目路径的哈希 → 字节数。 */
  e: Record<string, number>;
}
interface Index {
  v: 1;
  packs: Record<string, PackRec>;
}
type Op =
  | { t: 'put'; fp: string; d: string; e: string; size: number; at: number }
  | { t: 'touch'; fp: string; at: number }
  | { t: 'del'; fp: string }
  | { t: 'delEntry'; fp: string; e: string };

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

function apply(ix: Index, op: Op): void {
  const rec = ix.packs[op.fp];
  if (op.t === 'put') {
    const r = (ix.packs[op.fp] ??= { d: op.d, at: op.at, e: {} });
    r.e[op.e] = op.size;
    r.at = Math.max(r.at, op.at);
  } else if (op.t === 'touch') {
    if (rec) rec.at = Math.max(rec.at, op.at);
  } else if (op.t === 'del') delete ix.packs[op.fp];
  else if (rec) delete rec.e[op.e];
}
const sizeOf = (r: PackRec) => Object.values(r.e).reduce((n, x) => n + x, 0);
const usesOf = (ix: Index): PackUse[] => Object.entries(ix.packs).map(([id, r]) => ({ id, size: sizeOf(r), at: r.at }));

// 目录的异步遍历不在 TypeScript 的 DOM 库（DOM.AsyncIterable 未启用）里：在这里声明一次。
type Entries = { entries(): AsyncIterableIterator<[string, FileSystemHandle]> };
const entriesOf = (d: FileSystemDirectoryHandle) => (d as unknown as Entries).entries();
const notFound = (e: unknown) => (e as { name?: string } | null)?.name === 'NotFoundError';

async function readIndex(dir: FileSystemDirectoryHandle): Promise<Index | null> {
  try {
    const ix = JSON.parse(await (await (await dir.getFileHandle(INDEX)).getFile()).text()) as Index;
    return ix && ix.v === 1 && ix.packs && typeof ix.packs === 'object' ? ix : null;
  } catch {
    return null;
  }
}
async function writeText(dir: FileSystemDirectoryHandle, name: string, text: string): Promise<void> {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(text);
  await w.close();
}
// 索引丢了或坏了：按目录重建。不删任何东西（可能有别的窗口正在写）；认不出的目录（没有 id）不计入，清空时一并删掉。
async function rebuild(dir: FileSystemDirectoryHandle): Promise<Index> {
  const ix: Index = { v: 1, packs: {} };
  for await (const [name, h] of entriesOf(dir)) {
    if (h.kind !== 'directory') continue;
    let fp: string | null = null,
      at = 0;
    const e: Record<string, number> = {};
    try {
      for await (const [n, fh] of entriesOf(h as FileSystemDirectoryHandle)) {
        if (fh.kind !== 'file') continue;
        const f = await (fh as FileSystemFileHandle).getFile();
        if (n === ID) fp = await f.text();
        else if (f.size) {
          e[n] = f.size;
          at = Math.max(at, f.lastModified);
        }
      }
    } catch {
      continue;
    }
    if (fp && hashName(fp) === name) ix.packs[fp] = { d: name, at, e };
  }
  return ix;
}

// 流式写一个文件：按 CHUNK 攒块写入；字节数必须正好是 size；出错、被取消都 abort（原文件不变）。
async function pour(
  fh: FileSystemFileHandle,
  size: number,
  data: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): Promise<boolean> {
  const reader = data.getReader();
  const stop = () => void reader.cancel().catch(() => {});
  signal?.addEventListener('abort', stop);
  let w: FileSystemWritableFileStream | null = null;
  try {
    w = await fh.createWritable();
    let n = 0,
      buf = new Uint8Array(CHUNK),
      len = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (signal?.aborted) throw new DOMException('', 'AbortError');
      if (done) break;
      n += value.byteLength;
      if (n > size) throw new RangeError('more bytes than expected');
      if (len && len + value.byteLength > CHUNK) {
        await w.write(buf.subarray(0, len));
        buf = new Uint8Array(CHUNK);
        len = 0;
      }
      if (value.byteLength >= CHUNK)
        await w.write(value as Uint8Array<ArrayBuffer>); // 流里的块不会是 SharedArrayBuffer 上的视图
      else {
        buf.set(value, len);
        len += value.byteLength;
      }
    }
    if (len) await w.write(buf.subarray(0, len));
    if (n !== size) throw new RangeError('fewer bytes than expected');
    await w.close();
    return true;
  } catch {
    stop();
    await w?.abort().catch(() => {});
    return false;
  } finally {
    signal?.removeEventListener('abort', stop);
  }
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
    timer: ReturnType<typeof setTimeout> | 0 = 0;
  const held = new Map<string, number>(), // 本窗口 hold 的包（引用计数）
    writing = new Map<string, Promise<boolean>>(); // 包指纹 + '\n' + 条目 → 进行中的 put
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
    try {
      await withLock(INDEX_LOCK, async () => {
        const ix = (await readIndex(dir)) ?? (await rebuild(dir));
        for (const op of [...mine, ...ops]) apply(ix, op);
        await writeText(dir, INDEX, JSON.stringify(ix));
        idx = ix;
        stale = false;
      });
      channel?.postMessage('index');
    } catch {
      // 写不了索引：内存里的照用，丢了下次按目录重建
    }
  }
  const isHeld = (fp: string) => (held.get(fp) ?? 0) > 0 || [...writing.keys()].some((k) => k.startsWith(fp + '\n'));
  // 删一个包的目录：先试取排他锁（打开中的包在别的窗口持有共享锁），取不到返回 false。
  async function evict(dir: FileSystemDirectoryHandle, fp: string, d = hashName(fp)): Promise<boolean> {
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
  // 按最近访问淘汰到 target 以下；keep（正在写的包）、本窗口 hold 的、取不到锁的跳过。
  async function trim(dir: FileSystemDirectoryHandle, target: number, keep: string): Promise<void> {
    const skip = new Set<string>([keep]);
    for (;;) {
      const ix = await index(dir);
      const [id] = pickEvict(usesOf(ix), target, (fp) => skip.has(fp) || isHeld(fp));
      if (id === undefined) return;
      if (!(await evict(dir, id, ix.packs[id]?.d))) skip.add(id);
    }
  }
  async function store(
    pack: string,
    entry: string,
    size: number,
    data: ReadableStream<Uint8Array>,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const dir = await root();
    if (!dir || signal?.aborted) return false;
    let ix = await index(dir);
    const e = hashName(entry),
      d = hashName(pack);
    if (ix.packs[pack]?.e[e] === size) {
      void data.cancel().catch(() => {}); // 已经有了：不读这份数据
      return true;
    }
    const lim = cacheLimits(maxBytes());
    if (size > lim.entry) return false;
    if (usedBy(usesOf(ix)) + size > lim.high) await trim(dir, Math.max(0, lim.low - size), pack);
    ix = await index(dir);
    if (usedBy(usesOf(ix)) + size > maxBytes()) return false; // 腾不出地方（都在打开中）
    let created = false,
      file: FileSystemFileHandle | null = null;
    const sub = await dir.getDirectoryHandle(d, { create: true });
    try {
      await sub.getFileHandle(ID);
    } catch {
      await writeText(sub, ID, pack);
    }
    try {
      file = await sub.getFileHandle(e);
    } catch {
      file = await sub.getFileHandle(e, { create: true });
      created = true;
    }
    if (!(await pour(file, size, data, signal))) {
      if (created) await sub.removeEntry(e).catch(() => {});
      return false;
    }
    record({ t: 'put', fp: pack, d, e, size, at: Date.now() });
    if (usedBy(usesOf(await index(dir))) > lim.high) await trim(dir, lim.low, pack);
    return true;
  }

  const cache: PackCache = {
    async get(pack, entry) {
      const read = async (): Promise<File | null> => {
        const dir = await root();
        if (!dir) return null;
        const rec = (await index(dir)).packs[pack],
          e = hashName(entry),
          size = rec?.e[e];
        if (!rec || size === undefined) return null;
        let f: File | null = null;
        try {
          f = await (await (await dir.getDirectoryHandle(rec.d)).getFileHandle(e)).getFile();
        } catch {}
        if (!f || f.size !== size) {
          record({ t: 'delEntry', fp: pack, e }); // 被删了或不完整：当作没有
          return null;
        }
        const now = Date.now();
        if (now - rec.at > TOUCH_EVERY) record({ t: 'touch', fp: pack, at: now });
        return f;
      };
      return withTimeout(read(), WAIT).catch(() => null);
    },
    put(pack, entry, size, data, signal) {
      const key = pack + '\n' + entry,
        running = writing.get(key);
      if (running) {
        void data.cancel().catch(() => {});
        return running;
      }
      const release = cache.hold(pack); // 写入期间不被别的窗口淘汰
      const job = store(pack, entry, size, data, signal)
        .catch(() => false)
        .then((ok) => {
          if (!ok) void data.cancel().catch(() => {});
          return ok;
        })
        .finally(() => {
          writing.delete(key);
          release();
        });
      writing.set(key, job);
      return job;
    },
    entryMax: () => cacheLimits(maxBytes()).entry,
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
      for (const [fp, rec] of Object.entries(ix.packs)) if (!isHeld(fp)) await evict(dir, fp, rec.d);
      const known = new Set(Object.values(ix.packs).map((r) => r.d));
      for await (const [name, h] of entriesOf(dir)) {
        if (h.kind !== 'directory' || known.has(name)) continue;
        let fp = '';
        try {
          fp = await (await (await (h as FileSystemDirectoryHandle).getFileHandle(ID)).getFile()).text();
        } catch {}
        if (fp && hashName(fp) === name) {
          if (!isHeld(fp)) await evict(dir, fp, name);
        } else await dir.removeEntry(name, { recursive: true }).catch(() => {});
      }
      await flush();
    },
  };
  return cache;
}
