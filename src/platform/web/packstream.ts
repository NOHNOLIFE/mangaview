// 流式播放地址（StreamHost 的 Web 实现，契约见 src/types/pack.ts）：压缩包里要解压才能读的音视频（不是 'direct' 的）
// 不整体解压，交给 <video> / <audio> 一个同源地址 <scope>__pack/<token>/<文件名>；Service Worker（src/sw.ts，只做转发）拦截它，
// 经 MessageChannel 回到登记了这个 token 的窗口，由本模块按 Range 向 ByteSource 要字节、按块（约 1MB，SW 一侧拉一块给一块，有背压）回应。
// 规则见 {HiBako_H}/pwa/docs/guide/engineering/performance.md「压缩包」。
// - 没有 Service Worker 控制本页（开发服务器、首次打开还没接管、强制刷新）时 url() 返回 null，调用方按读不出处理。
// - 一律按范围 read：'stream' 型交来的是 pack/slices.ts 的切片来源（前沿解码器、切片、往回拖不重开都在那里），本模块不另开顺序流。
// - 大小一律用 number 计算与拼进 Content-Range / Content-Length（2^53 以内精确），不用位运算，支持超过 10GB 的条目；任何路径都不攒整份。
// - 读取限时按进展：来源有 reached()（前沿位置）时，它 READ_MS（约 30 秒）内没有任何变化才算超时——数据还没解到时响应先等着，只要前沿还在前进就一直等，
//   所以大条目往后远跳要从头解很久也不会判失败；没有 reached() 的（'seekable'）每块固定限时 READ_MS。读出错（解码器报错）或超时：首块回 500 / 504，中途让响应体出错。
// - 有请求在进行时每 ALIVE_MS 向 Service Worker 发一条消息，免得它闲置被浏览器停掉、正在播放的响应断掉。
// - release()：立即中止这个 token 上进行中的读取（截帧等用完即放的不会在后台接着等）。
// - 消息监听与 token 表是模块级单例：一个窗口里多次 createStreamHost() 共用，不会互相回 404。
import type { ByteSource, StreamHost, StreamUrl } from '../../types/pack.ts';

const CHUNK = 1 << 20,
  READ_MS = 30000,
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

interface Entry {
  src: ByteSource;
  type: string;
  chunk: number;
  /** 读取限时（毫秒，默认 READ_MS）。 */
  ms: number;
  /** 进行中的读取：release 时一并中止。 */
  reads: Set<AbortController>;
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
/** 按进展限时：ms 毫秒内 moved() 的值没有变化才算超时（调 onTimeout 并以 Timeout 失败）。 */
const progressed = <T>(p: Promise<T>, ms: number, moved: () => number, onTimeout: () => void): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    let last = moved(),
      at = Date.now();
    const timer = setInterval(
      () => {
        const now = moved();
        if (now !== last) {
          last = now;
          at = Date.now();
        } else if (Date.now() - at >= ms) {
          clearInterval(timer);
          onTimeout();
          reject(new Timeout());
        }
      },
      Math.min(1000, ms / 4),
    );
    p.then(
      (v) => {
        clearInterval(timer);
        resolve(v);
      },
      (e) => {
        clearInterval(timer);
        reject(e);
      },
    );
  });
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
  alive: ReturnType<typeof setInterval> | undefined;

function track(delta: number): void {
  active += delta;
  if (active > 0 && alive === undefined)
    alive = setInterval(() => navigator.serviceWorker?.controller?.postMessage({ mvPackAlive: 1 }), ALIVE_MS);
  else if (active <= 0 && alive !== undefined) {
    clearInterval(alive);
    alive = undefined;
  }
}

/** 读 [pos, pos+want)：有 reached() 的按进展限时，其余固定限时；超时、release、请求被取消（ctl）都中止这次读取。 */
function readChunk(e: Entry, pos: number, want: number, ctl: AbortController): Promise<Uint8Array> {
  const { src } = e,
    stop = () => ctl.abort();
  e.reads.add(ctl);
  const p = src.read(pos, pos + want, ctl.signal),
    reached = src.reached?.bind(src),
    run = reached ? progressed(p, e.ms, reached, stop) : timed(p, e.ms, stop);
  return run.then((b) => b.slice()).finally(() => e.reads.delete(ctl)); // 复制一份：交出去的会被转移（transfer）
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
    stopped = false,
    reading: AbortController | null = null;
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
    reading?.abort(); // 请求被取消：撤下还在等的读取，不让前沿为它白解
    track(-1);
    port.close();
  };
  const next = async (): Promise<Uint8Array | null> => {
    if (pos >= end) return null;
    if (tokens.get(token) !== e) throw Error('released');
    reading = new AbortController();
    const b = await readChunk(e, pos, Math.min(e.chunk, end - pos), reading);
    reading = null;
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

/** opts.chunk：每块字节数（默认 1MB，测试用小块验证分块）；opts.readMs：读取限时（默认 READ_MS，测试改小）。 */
export function createStreamHost(opts: { chunk?: number; readMs?: number } = {}): StreamHost {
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
        ms: opts.readMs ?? READ_MS,
        reads: new Set(),
      };
      tokens.set(token, e);
      // 作用域：sw.js 按默认作用域（脚本所在目录）注册
      const url = new URL('__pack/' + token + '/' + encodeURIComponent(name), new URL('./', ctrl.scriptURL)).href;
      const out: StreamUrl = {
        url,
        release() {
          if (tokens.get(token) !== e) return;
          tokens.delete(token);
          for (const c of e.reads) c.abort(); // 进行中的读取马上失败
          e.reads.clear();
        },
      };
      return out;
    },
  };
}
