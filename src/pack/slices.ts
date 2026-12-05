// 'stream' 型条目的切片缓冲与单条前沿解码器：顺序写缓存、往回拖优先命中切片，避免重复重解。
import type { ByteSource, PackCache } from '../types/pack.ts';
import { aborted, notReadable, readError } from './errors.ts';

/** 切片大小、前沿预解量、内存保留片数、并发写入背压上限（测试会改小）。 */
export const SLICES = { size: 16 << 20, ahead: 4 << 20, memory: 2, writes: 2 };
const FILES = 8; // 最近访问的已缓存切片 File 句柄数

export interface Sliced {
  readonly source: ByteSource;
  reached(): number;
  broken(): boolean;
  release(): void;
}
export interface Slices {
  open(pack: string, entry: string, bs: ByteSource, cache: PackCache | null, store: boolean): Sliced;
  close(pack: string): void;
}

interface Waiter {
  from: number;
  to: number;
  done(b: Uint8Array): void;
  fail(e: unknown): void;
}
interface Front {
  key: string;
  pack: string;
  entry: string;
  bs: ByteSource;
  size: number;
  /** 锁定创建时的 SLICES.size，避免运行中变更导致切片对齐错乱。 */
  slice: number;
  cache: PackCache | null;
  users: number;
  store: number;
  pos: number;
  base: number;
  parts: Uint8Array[];
  ahead: number;
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
  ctl: AbortController | null;
  pumping: boolean;
  error: unknown;
  closed: boolean;
  waiters: Set<Waiter>;
  recent: Map<number, Blob>;
  files: Map<number, File>;
  writes: number;
  wake: (() => void) | null;
  last: number;
  unguard: (() => void) | null;
}

const clamp = (size: number, a: number, b: number): [number, number] => {
  const s = Math.max(0, Math.min(size, Math.floor(a)));
  return [s, Math.max(s, Math.min(size, Math.floor(b)))];
};
const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());

export function createSlices(): Slices {
  const fronts = new Map<string, Front>();

  function grab(f: Front, from: number, to: number): Uint8Array {
    const out = new Uint8Array(to - from);
    let at = f.base;
    for (const p of f.parts) {
      const a = Math.max(from, at),
        b = Math.min(to, at + p.length);
      if (a < b) out.set(p.subarray(a - at, b - at), a - from);
      at += p.length;
      if (at >= to) break;
    }
    return out;
  }
  function settle(f: Front): void {
    for (const w of f.waiters)
      if (w.from >= f.base && w.to <= f.pos) {
        f.waiters.delete(w);
        w.done(grab(f, w.from, w.to));
      }
  }
  function failAll(f: Front, e: unknown): void {
    for (const w of f.waiters) w.fail(e);
    f.waiters.clear();
  }
  function stopReader(f: Front): void {
    f.ctl?.abort();
    f.reader?.cancel().catch(() => {});
    f.reader = f.ctl = null;
  }
  // 往回要的切片没有：从开头新开一条（等待者留着，新的前沿经过时满足它们）。
  function restart(f: Front): void {
    stopReader(f);
    f.pos = f.base = 0;
    f.parts = [];
    f.ahead = 0;
  }
  // 切片写盘背压：排队写入过多时等待，防止内存持续堆积
  async function finish(f: Front): Promise<void> {
    const off = f.base,
      blob = new Blob(f.parts as BlobPart[]);
    f.parts = [];
    f.base = f.pos;
    f.recent.delete(off);
    f.recent.set(off, blob);
    for (const k of f.recent.keys()) if (f.recent.size > SLICES.memory) f.recent.delete(k);
    const cache = f.cache;
    if (!f.store || !cache) return;
    f.writes++;
    void cache
      .put(f.pack, f.entry, off, blob)
      .catch(() => false)
      .finally(() => {
        f.writes--;
        const w = f.wake;
        f.wake = null;
        w?.();
      });
    while (f.writes > SLICES.writes && !f.closed) await new Promise<void>((r) => (f.wake = r));
  }
  async function pump(f: Front): Promise<void> {
    if (f.pumping) return;
    f.pumping = true;
    try {
      while (!f.closed && !f.error && f.pos < f.size && (f.waiters.size || f.pos < f.ahead)) {
        if (!f.reader) {
          f.ctl = new AbortController();
          f.reader = f.bs.stream(0, f.ctl.signal).getReader();
        }
        const reader = f.reader;
        let r: ReadableStreamReadResult<Uint8Array>;
        try {
          r = await reader.read();
        } catch (e) {
          if (reader !== f.reader || f.closed) continue; // 重开或关闭时取消的旧流
          throw e;
        }
        if (reader !== f.reader) continue;
        if (r.done) throw notReadable('pack entry is shorter than recorded');
        let chunk = r.value;
        while (chunk.length && f.pos < f.size && reader === f.reader) {
          const end = Math.min(f.base + f.slice, f.size),
            take = Math.min(end - f.pos, chunk.length);
          f.parts.push(take === chunk.length ? chunk : chunk.subarray(0, take));
          f.pos += take;
          chunk = chunk.subarray(take);
          settle(f);
          if (f.pos === end) await finish(f);
        }
        if (f.pos >= f.size && reader === f.reader) stopReader(f); // 解到头了：放掉解码状态
      }
    } catch (e) {
      if (!f.closed) {
        f.error = readError(e);
        stopReader(f);
        failAll(f, f.error);
      }
    } finally {
      f.pumping = false;
    }
  }
  async function cached(f: Front, off: number, len: number, from: number, to: number): Promise<Uint8Array | null> {
    if (off === f.base && to <= f.pos) return grab(f, from, to);
    const mem = f.recent.get(off);
    if (mem?.size === len) return bytesOf(mem.slice(from - off, to - off));
    let file = f.files.get(off) ?? null;
    if (!file && f.cache) {
      file = await f.cache.get(f.pack, f.entry, off).catch(() => null);
      if (file?.size !== len) file = null;
      if (file) {
        f.files.set(off, file);
        for (const k of f.files.keys()) if (f.files.size > FILES) f.files.delete(k);
      }
    }
    if (!file) return null;
    try {
      return await bytesOf(file.slice(from - off, to - off));
    } catch {
      f.files.delete(off); // 被别的窗口淘汰了：当作没有
      return null;
    }
  }
  function fromFront(f: Front, from: number, to: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (from < f.base) restart(f);
    f.ahead = Math.max(f.ahead, Math.min(f.size, to + SLICES.ahead));
    if (from >= f.base && to <= f.pos) return Promise.resolve(grab(f, from, to));
    return new Promise<Uint8Array>((resolve, reject) => {
      const stop = (): void => {
        f.waiters.delete(w);
        reject(aborted());
      };
      const w: Waiter = {
        from,
        to,
        done(b) {
          signal?.removeEventListener('abort', stop);
          resolve(b);
        },
        fail(e) {
          signal?.removeEventListener('abort', stop);
          reject(e);
        },
      };
      signal?.addEventListener('abort', stop, { once: true });
      f.waiters.add(w);
      void pump(f);
    });
  }
  async function read(f: Front, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    const [a, b] = clamp(f.size, start, end),
      out = new Uint8Array(b - a);
    f.last = a;
    for (let at = a; at < b;) {
      if (signal?.aborted || f.closed) throw aborted();
      const off = at - (at % f.slice),
        len = Math.min(f.slice, f.size - off),
        to = Math.min(b, off + len);
      let got = await cached(f, off, len, at, to);
      if (!got) {
        if (f.error) throw f.error;
        if (at < f.base && f.recent.get(off)?.size === len) continue; // 查缓存期间前沿刚解完这片：从内存里取，不重开
        got = await fromFront(f, at, to, signal);
      }
      out.set(got, at - a);
      at = to;
    }
    return out;
  }
  function close(f: Front): void {
    if (f.closed) return;
    f.closed = true;
    if (fronts.get(f.key) === f) fronts.delete(f.key);
    stopReader(f);
    failAll(f, aborted());
    f.unguard?.();
    f.unguard = null;
    f.recent.clear();
    f.files.clear();
    f.parts = [];
    f.wake?.();
  }

  return {
    open(pack, entry, bs, cache, store) {
      const key = pack + '\n' + entry;
      let f = fronts.get(key);
      if (!f) {
        f = {
          key,
          pack,
          entry,
          bs,
          size: bs.size,
          slice: Math.max(1, SLICES.size),
          cache,
          users: 0,
          store: 0,
          pos: 0,
          base: 0,
          parts: [],
          ahead: 0,
          reader: null,
          ctl: null,
          pumping: false,
          error: null,
          closed: false,
          waiters: new Set(),
          recent: new Map(),
          files: new Map(),
          writes: 0,
          wake: null,
          last: 0,
          unguard: null,
        };
        fronts.set(key, f);
      }
      const front = f;
      front.cache ??= cache;
      front.users++;
      if (store) {
        front.store++;
        if (!front.unguard && front.cache)
          front.unguard = front.cache.guard(pack, entry, () => [
            front.last - front.slice,
            front.last + 2 * front.slice,
          ]);
      }
      let done = false;
      const source: ByteSource = {
        size: front.size,
        access: bs.access,
        read: (a, b, signal) => read(front, a, b, signal),
        stream(start = 0, signal) {
          let pos = clamp(front.size, start, front.size)[0];
          return new ReadableStream<Uint8Array>(
            {
              async pull(ctl) {
                if (pos >= front.size) return ctl.close();
                const n = Math.min(1 << 20, front.size - pos);
                ctl.enqueue(await read(front, pos, pos + n, signal));
                pos += n;
              },
            },
            { highWaterMark: 0 },
          );
        },
        reached: () => front.pos,
      };
      return {
        source,
        reached: () => front.pos,
        broken: () => !!front.error,
        release() {
          if (done) return;
          done = true;
          front.users--;
          if (store && !--front.store) {
            front.unguard?.();
            front.unguard = null;
          }
          if (front.users <= 0) close(front);
        },
      };
    },
    close(pack) {
      for (const f of [...fronts.values()]) if (f.pack === pack) close(f);
    },
  };
}
