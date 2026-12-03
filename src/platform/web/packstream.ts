// 流式播放地址（StreamHost 的 Web 实现，契约见 src/types/pack.ts）：压缩包里要变换才能读的音视频（'stream' / 'seekable'，含超过单条缓存上限的大文件）
// 不整体解压，交给 <video> / <audio> 一个同源地址 <scope>__pack/<token>/<文件名>；Service Worker（src/sw.ts，只做转发）拦截它，
// 经 MessageChannel 回到登记了这个 token 的窗口，由本模块按 Range 向 ByteSource 要字节、按块（约 1MB，SW 一侧拉一块给一块，有背压）回应。
// 规则见 {HiBako_H}/pwa/docs/guide/engineering/performance.md「压缩包」。
// - 没有 Service Worker 控制本页（开发服务器、首次打开还没接管、强制刷新）时 url() 返回 null，调用方退回缓存路径。
// - 'stream' 型往回定位要从头重解，代价很高：每个 token 留至多 POOL 条顺序流（游标），请求起点在某条游标之后不远（SKIP_NEAR 以内，
//   或不超过起点的一半——重开也要从头解到起点）时沿用它、顺序跳过中间的字节；往回或跳得很远才重开。请求被取消时游标留着给下一个请求接着用。
//   同一 token 上的读取串行（一个解码状态）。'direct' / 'seekable' 直接按范围 read。
// - 大小一律用 number 计算与拼进 Content-Range / Content-Length（2^53 以内精确），不用位运算，支持超过 10GB 的条目；任何路径都不攒整份。
// - 读取限时（READ_MS，'stream' 型新开或远跳时按要跳过的字节数加时）；首块读不出回 500、超时回 504，中途失败让响应体出错。
// - 有请求在进行时每 ALIVE_MS 向 Service Worker 发一条消息，免得它闲置被浏览器停掉、正在播放的响应断掉。
// - 消息监听与 token 表是模块级单例：一个窗口里多次 createStreamHost() 共用，不会互相回 404。
import type { ByteSource, StreamHost } from '../../types/pack.ts';

const CHUNK = 1 << 20,
  SKIP_NEAR = 64 << 20,
  POOL = 3,
  READ_MS = 20000,
  SKIP_RATE = 16 << 20, // 估计的顺序解码速度下限（字节 / 秒），用来给长距离跳过加时
  ALIVE_MS = 20000;

const TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
};

/** 顺序流游标：pos 是下一个要交出的字节在条目里的位置。 */
interface Cursor {
  pos: number;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  ctl: AbortController;
  rest: Uint8Array | null; // 上次读多出来的
  used: number; // 最近使用的序号（LRU）
}
interface Entry {
  src: ByteSource;
  type: string;
  chunk: number;
  pool: Cursor[];
  lock: Promise<unknown>;
}

/** 解析 Range 头，返回 [start, end)；没有或看不懂（多段等）为 null（回整份 200）；不可满足为 'bad'（416）。 */
export function parseRange(header: string | null, size: number): [number, number] | null | 'bad' {
  const m = header && /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start: number, end: number;
  if (!m[1]) {
    const n = Number(m[2]);
    if (!n) return 'bad';
    start = Math.max(0, size - n);
    end = size;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]) + 1, size) : size;
  }
  return start < size && start < end ? [start, end] : 'bad';
}

/** 读失败的状态码：超时 504，其余 500。 */
class Timeout extends Error {}
const timed = <T>(p: Promise<T>, ms: number, onTimeout: () => void): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      reject(new Timeout());
    }, ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });

const tokens = new Map<string, Entry>();
let listening = false,
  active = 0,
  alive: ReturnType<typeof setInterval> | undefined,
  tick = 0;

function track(delta: number): void {
  active += delta;
  if (active > 0 && alive === undefined)
    alive = setInterval(() => navigator.serviceWorker?.controller?.postMessage({ mvPackAlive: 1 }), ALIVE_MS);
  else if (active <= 0 && alive !== undefined) {
    clearInterval(alive);
    alive = undefined;
  }
}

function closeCursor(c: Cursor): void {
  c.ctl.abort();
  c.reader.cancel().catch(() => {});
}

/** 串行执行同一 token 上的读取（一个解码状态，不并发）。 */
function serial<T>(e: Entry, fn: () => Promise<T>): Promise<T> {
  const run = e.lock.then(fn, fn);
  e.lock = run.catch(() => {});
  return run;
}

/** 选一条可沿用的游标：在 pos 之前、距离近（或比从头重解省）的里面挑最近的。 */
function pick(pool: Cursor[], pos: number): Cursor | undefined {
  let best: Cursor | undefined;
  for (const c of pool) {
    const gap = pos - c.pos;
    if (gap < 0 || (gap > SKIP_NEAR && gap > pos / 2)) continue;
    if (!best || c.pos > best.pos) best = c;
  }
  return best;
}

/** 从游标读出 [pos, pos+want) 中的一块（可能少于 want，但不为空，除非到了结尾）。 */
async function readCursor(c: Cursor, pos: number, want: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let got = 0;
  while (got < want) {
    let buf = c.rest;
    c.rest = null;
    if (!buf) {
      const r = await c.reader.read();
      if (r.done) break;
      buf = r.value;
    }
    if (c.pos < pos) {
      // 顺序跳过
      const skip = Math.min(pos - c.pos, buf.length);
      c.pos += skip;
      if (skip < buf.length) c.rest = buf.subarray(skip);
      continue;
    }
    const take = Math.min(want - got, buf.length);
    parts.push(take === buf.length ? buf : buf.subarray(0, take));
    if (take < buf.length) c.rest = buf.subarray(take);
    c.pos += take;
    got += take;
  }
  if (parts.length === 1) return parts[0].slice(); // 复制一份：交出去的会被转移（transfer），不能是别人的缓冲的视图
  const out = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** 读 [pos, pos+want)。 */
function readChunk(e: Entry, pos: number, want: number): Promise<Uint8Array> {
  const { src } = e;
  if (src.access !== 'stream') {
    const ctl = new AbortController();
    return timed(src.read(pos, pos + want, ctl.signal), READ_MS, () => ctl.abort()).then((b) => b.slice());
  }
  return serial(e, async () => {
    let c = pick(e.pool, pos),
      skip = c ? pos - c.pos : pos; // 新开的顺序流也要从头解到 pos（实现若有检查点会更快）
    if (!c) {
      if (e.pool.length >= POOL) {
        const old = e.pool.reduce((a, b) => (a.used < b.used ? a : b));
        e.pool.splice(e.pool.indexOf(old), 1);
        closeCursor(old);
      }
      const ctl = new AbortController();
      c = { pos, reader: src.stream(pos, ctl.signal).getReader(), ctl, rest: null, used: 0 };
      e.pool.push(c);
    }
    c.used = ++tick;
    const cur = c;
    try {
      return await timed(readCursor(cur, pos, want), READ_MS + (skip / SKIP_RATE) * 1000, () => closeCursor(cur));
    } catch (err) {
      const i = e.pool.indexOf(cur);
      if (i >= 0) e.pool.splice(i, 1);
      closeCursor(cur);
      throw err;
    }
  });
}

const status = (err: unknown) => (err instanceof Timeout ? 504 : 500);

/** 回应 Service Worker 转来的一个请求：先回状态与头（带第一块），之后按 SW 的 'pull' 一块一块给，'cancel' 即停。 */
async function serve(token: string, range: string | null, port: MessagePort): Promise<void> {
  const e = tokens.get(token);
  if (!e) {
    port.postMessage({ status: 404 });
    port.close();
    return;
  }
  port.postMessage({ ack: 1 });
  const size = e.src.size,
    r = parseRange(range, size);
  if (r === 'bad') {
    port.postMessage({ status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    port.close();
    return;
  }
  let [pos, end] = r ?? [0, size],
    stopped = false;
  const headers: Record<string, string> = {
    'Content-Type': e.type,
    'Content-Length': String(end - pos),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  if (r) headers['Content-Range'] = 'bytes ' + pos + '-' + (end - 1) + '/' + size;
  track(1);
  const finish = () => {
    if (stopped) return;
    stopped = true;
    track(-1);
    port.close();
  };
  const next = async (): Promise<Uint8Array | null> => {
    if (pos >= end) return null;
    if (tokens.get(token) !== e) throw Error('released');
    const b = await readChunk(e, pos, Math.min(e.chunk, end - pos));
    if (!b.length) throw Error('short read');
    pos += b.length;
    return b;
  };
  let first: Uint8Array | null;
  try {
    first = await next();
  } catch (err) {
    port.postMessage({ status: status(err) });
    return finish();
  }
  port.postMessage({ status: r ? 206 : 200, headers, chunk: first }, first ? [first.buffer] : []);
  if (!first) return finish();
  port.onmessage = async ({ data }) => {
    if (stopped) return;
    if (data !== 'pull') return finish();
    try {
      const b = await next();
      if (stopped) return;
      if (b) port.postMessage({ chunk: b }, [b.buffer]);
      else {
        port.postMessage({ done: 1 });
        finish();
      }
    } catch (err) {
      if (!stopped) port.postMessage({ error: status(err) });
      finish();
    }
  };
}

function listen(sw: ServiceWorkerContainer): void {
  if (listening) return;
  listening = true;
  sw.addEventListener('message', (ev) => {
    const d = ev.data as { mvPack?: unknown; range?: unknown } | null;
    if (!d || typeof d.mvPack !== 'string' || !ev.ports[0]) return;
    void serve(d.mvPack, typeof d.range === 'string' ? d.range : null, ev.ports[0]);
  });
  sw.startMessages();
}

/** opts.chunk：每块字节数（默认 1MB，测试用小块验证分块与顺序流沿用）。 */
export function createStreamHost(opts: { chunk?: number } = {}): StreamHost {
  return {
    url(src, info) {
      const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined,
        ctrl = sw?.controller;
      if (!sw || !ctrl) return null;
      listen(sw);
      const token = crypto.randomUUID(),
        name = info.name.split('/').pop() || 'file',
        ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
      const e: Entry = {
        src,
        type: info.mime || TYPES[ext] || 'application/octet-stream',
        chunk: Math.max(1, opts.chunk ?? CHUNK),
        pool: [],
        lock: Promise.resolve(),
      };
      tokens.set(token, e);
      // 作用域：sw.js 按默认作用域（脚本所在目录）注册
      const url = new URL('__pack/' + token + '/' + encodeURIComponent(name), new URL('./', ctrl.scriptURL)).href;
      return {
        url,
        release() {
          if (tokens.get(token) !== e) return;
          tokens.delete(token);
          void serial(e, async () => {
            for (const c of e.pool.splice(0)) closeCursor(c);
          });
        },
      };
    },
  };
}
