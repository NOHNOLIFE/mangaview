// 离线运行（src/sw.ts）：首次访问后全部壳文件已进缓存，之后静态服务器停掉（local_run.bat 的窗口关闭），
// 再次打开、刷新应用仍能完整启动——本地版（vite preview，127.0.0.1:4173）就靠这一点脱离命令行窗口使用。独立临时配置，不读取用户的数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest({ name: 'offline' }, async ({ js, wait, cdp, stopServer, delay, origin }) => {
  await wait(() => js('!!navigator.serviceWorker.controller'), 'the service worker controls the page');
  // 预缓存装完（install 完成即 active）：等到缓存里有入口页和脚本。
  await wait(
    () =>
      js(
        'caches.keys().then(async k=>{for(const n of k){const c=await caches.open(n);if((await c.keys()).length>20)return true}return false})',
      ),
    'the shell is cached',
  );
  stopServer();
  await delay(300);
  assert.equal(
    await js('fetch("./sw.js",{cache:"no-store"}).then(()=>true,()=>false)'),
    false,
    'The server is really down',
  );
  await cdp('Page.navigate', { url: origin });
  await wait(
    () =>
      js('document.readyState==="complete"&&!!document.querySelector("#reader")&&!!navigator.serviceWorker.controller'),
    'the app starts from the cache while the server is off',
  );
  await cdp('Page.reload');
  await wait(
    () => js('document.readyState==="complete"&&!!document.querySelector("#reader")'),
    'the app reloads offline',
  );
  assert.equal(
    await js('document.querySelector("#empty")?.hidden===false||!!document.querySelector("#shelf")'),
    true,
    'The shelf renders',
  );
  return 'offline';
});
