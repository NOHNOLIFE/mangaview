// 为非 direct 压缩包条目提供 Service Worker Range 流式地址；消息监听与 token 表为模块级单例。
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
  ms: number;
  reads: Set<AbortController>;
}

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

class Timeout extends Error {}
/** ms 内 moved() 无变化才判定超时，允许大条目从头解时持续推进而不误判。 */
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

function readChunk(e: Entry, pos: number, want: number, ctl: AbortController): Promise<Uint8Array> {
  const { src } = e,
    stop = () => ctl.abort();
  e.reads.add(ctl);
  const p = src.read(pos, pos + want, ctl.signal),
    reached = src.reached?.bind(src),
    run = reached ? progressed(p, e.ms, reached, stop) : timed(p, e.ms, stop);
  return run.then((b) => b.slice()).finally(() => e.reads.delete(ctl)); // 复制一份，避免 buffer transfer 影响缓存视图
}

const status = (err: unknown) => (err instanceof Timeout ? 504 : 500);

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
