// Service Worker：由 scripts/mv-plugin.ts 输出到产物根目录 sw.js，负责离线缓存与压缩包流式转发。
export {}; // 让本文件成为模块：下面的 declare 只在本文件内生效，不与 WebWorker 库的全局 self 冲突
declare const self: ServiceWorkerGlobalScope;
declare const __MV_VERSION__: string;
declare const __MV_PRECACHE__: string[];
declare const __MV_LAZY__: string[];

const prefix = 'mangaview-shell:' + self.registration.scope + ':',
  cacheName = prefix + __MV_VERSION__,
  // 按需块（体积较大、多数用户用不到）不进预缓存，首次用到时写入版本无关的运行时缓存。
  lazyName = 'mangaview-lazy:' + self.registration.scope;
const shell = __MV_PRECACHE__.map((p) => new URL(p, self.registration.scope).href),
  lazy = __MV_LAZY__.map((p) => new URL(p, self.registration.scope).href),
  index = new URL('index.html', self.registration.scope).href;
self.addEventListener('install', (e) =>
  e.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      await cache.addAll(shell.map((url) => new Request(url, { cache: 'reload' })));
    })(),
  ),
);
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
      const extra = await caches.open(lazyName);
      for (const req of await extra.keys()) if (!lazy.includes(req.url)) await extra.delete(req);
      await self.clients.claim();
    })(),
  ),
);
// 不自动 skipWaiting：避免阅读中的窗口混用新旧资源，等用户确认刷新后再接管。
self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

// 流式请求进行时由窗口定时发消息保活，防止 worker 闲置被回收。
const packBase = self.registration.scope + '__pack/',
  ASK_MS = 10000; // 窗口回「认识这个 token」的时限（读数据的时限由窗口自己管）
interface PackHead {
  ack?: 1;
  status?: number;
  headers?: Record<string, string>;
  chunk?: Uint8Array | null;
  done?: 1;
  error?: number;
}
function askPack(client: Client, token: string, range: string | null): Promise<Response | null> {
  const { port1: port, port2 } = new MessageChannel();
  return new Promise<Response | null>((resolve) => {
    const timer = setTimeout(() => {
      port.close();
      resolve(null);
    }, ASK_MS);
    let pending: { ctl: ReadableStreamDefaultController<Uint8Array>; done: () => void } | null = null,
      first: Uint8Array | null = null,
      ended = false;
    const end = () => {
      ended = true;
      port.close();
    };
    port.onmessage = ({ data }: MessageEvent<PackHead>) => {
      if (data.ack) {
        clearTimeout(timer); // 窗口认识这个 token：之后由窗口按自己的读取时限回应
        return;
      }
      if (data.status) {
        clearTimeout(timer);
        if (data.status === 404) {
          end();
          return resolve(null);
        }
        if (data.status >= 300 || !data.chunk) {
          end();
          return resolve(new Response(null, { status: data.status, headers: data.headers }));
        }
        first = data.chunk;
        return resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              pull: (ctl) =>
                new Promise<void>((done) => {
                  if (first) {
                    ctl.enqueue(first);
                    first = null;
                    return done();
                  }
                  if (ended) {
                    ctl.close();
                    return done();
                  }
                  pending = { ctl, done };
                  port.postMessage('pull');
                }),
              cancel: () => {
                if (!ended) port.postMessage('cancel');
                end();
              },
            }),
            { status: data.status, headers: data.headers },
          ),
        );
      }
      const p = pending;
      pending = null;
      if (!p) return;
      if (data.chunk) p.ctl.enqueue(data.chunk);
      else if (data.done) {
        end();
        p.ctl.close();
      } else {
        end();
        p.ctl.error(new Error('pack stream ' + (data.error ?? 500)));
      }
      p.done();
    };
    client.postMessage({ mvPack: token, range }, [port2]);
  });
}
async function packResponse(e: FetchEvent, path: string): Promise<Response> {
  const token = decodeURIComponent(path.split('/')[0]),
    range = e.request.headers.get('range'),
    own = e.clientId ? await self.clients.get(e.clientId) : undefined;
  if (own) {
    const res = await askPack(own, token, range);
    if (res) return res;
  }
  for (const c of await self.clients.matchAll({ type: 'window' })) {
    if (c.id === own?.id) continue;
    const res = await askPack(c, token, range);
    if (res) return res;
  }
  return new Response(null, { status: 404 });
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  url.hash = '';
  url.search = '';
  if (url.href.startsWith(packBase)) {
    e.respondWith(packResponse(e, url.href.slice(packBase.length)));
    return;
  }
  const key = url.href === self.registration.scope ? index : url.href;
  if (shell.includes(key))
    e.respondWith(caches.open(cacheName).then(async (cache) => (await cache.match(key)) || fetch(e.request)));
  else if (lazy.includes(key))
    e.respondWith(
      caches.open(lazyName).then(async (cache) => {
        const hit = await cache.match(key);
        if (hit) return hit;
        const res = await fetch(e.request);
        if (res.ok) e.waitUntil(cache.put(key, res.clone()));
        return res;
      }),
    );
});
