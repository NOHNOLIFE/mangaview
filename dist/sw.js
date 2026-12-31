// 接管 v1（workbox）的 Service Worker：清掉它的缓存、注销自己，再让已打开的页面重新载入到说明页。
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      // 同一个 github.io 源下还有别的站，只删本目录的。
      for (const k of await caches.keys()) if (k.includes(self.registration.scope)) await caches.delete(k);
      const pages = await self.clients.matchAll({ type: 'window' });
      await self.registration.unregister();
      await Promise.all(pages.map((c) => c.navigate(c.url).catch(() => {})));
    })(),
  ),
);
