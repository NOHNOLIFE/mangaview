// Service Worker（离线缓存）。构建时由 scripts/mv-plugin.ts 输出为产物根目录的 sw.js：
// 预缓存清单（__MV_PRECACHE__）按产物文件自动生成，缓存名里的版本号（__MV_VERSION__）来自 package.json。
// 按需块清单（__MV_LAZY__，老音轨兜底的 Mediabunny 核心与 WASM 解码器，体积大、绝大多数用户用不到）不进预缓存：
// 首次用到时从网络取并放进运行时缓存（缓存名与版本无关，块文件名带内容哈希；换版本后清掉清单里没有的旧块），之后（含离线）直接用缓存。
// 不自行 skipWaiting，阅读中的窗口保持使用完整旧版本，用户在「新版本已就绪」的提示里点「立即刷新」
// （src/reader/update.ts 发来 'skipWaiting'）才提前接管，随后各窗口重新载入。
export {}; // 让本文件成为模块：下面的 declare 只在本文件内生效，不与 WebWorker 库的全局 self 冲突
declare const self: ServiceWorkerGlobalScope;
declare const __MV_VERSION__: string;
declare const __MV_PRECACHE__: string[];
declare const __MV_LAZY__: string[];

const prefix = 'mangaview-shell:' + self.registration.scope + ':',
  cacheName = prefix + __MV_VERSION__,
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
      const extra = await caches.open(lazyName); // 清掉新版本清单里没有的按需块
      for (const req of await extra.keys()) if (!lazy.includes(req.url)) await extra.delete(req);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  url.hash = '';
  url.search = '';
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
