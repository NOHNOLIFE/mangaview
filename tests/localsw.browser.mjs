// 本地运行时的离线缓存（sw.js）：程序文件以磁盘为准，不升版本号也能在重新载入后看到改动；服务没开时用最后一次读到的内容。
// 其他地址仍是缓存优先、按版本号整体更新（tests/update.browser.mjs）。测试服务器的端口是随机的，改写 sw.js 里的本地运行端口。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

let port = '',
  build = '';
const serve = (path, data) => {
  if (path === 'sw.js') return data.toString().replace("'4173'", "'" + port + "'");
  if (!build) return data;
  if (path === 'index.html')
    return data.toString().replace('</head>', '<meta name="test-build" content="' + build + '"></head>');
  if (path === 'src/app.mjs') return data.toString() + '\nwindow.testBuild = ' + JSON.stringify(build) + ';\n';
  return data;
};
await browserTest({ name: 'localsw', serve, open: false }, async ({ origin, cdp, js, wait, stopServer }) => {
  port = new URL(origin).port;
  const ready = () =>
    wait(
      () => js('document.readyState==="complete"&&!!document.querySelector("#reader")&&!!window.mvCtx'),
      'the app loads',
    );
  const seen = () => js('[document.querySelector("meta[name=test-build]")?.content??"old",window.testBuild??"old"]');
  const reload = async () => {
    await js('window.before=1');
    await cdp('Page.reload');
    await wait(() => js('window.before===undefined'), 'the old page goes');
    await ready();
  };
  await cdp('Page.navigate', { url: origin });
  await ready();
  await wait(() => js('!!navigator.serviceWorker.controller'), 'the service worker controls the page');
  await reload();
  assert.deepEqual(await seen(), ['old', 'old']);
  // 改磁盘上的文件、不动 sw.js：重新载入即是新内容，页面与模块一致。
  build = 'a';
  await reload();
  assert.deepEqual(await seen(), ['a', 'a'], 'A reload shows the files on disk without a version bump');
  build = 'b';
  await reload();
  assert.deepEqual(await seen(), ['b', 'b']);
  assert.ok(await js('!!navigator.serviceWorker.controller'), 'The service worker is still in charge');
  // 服务没开：仍能打开，内容是最后一次读到的，不退回安装缓存时的旧文件。
  stopServer();
  const t0 = Date.now();
  await reload();
  const took = Date.now() - t0;
  assert.deepEqual(await seen(), ['b', 'b'], 'Without the server the last files seen are used');
  assert.ok(took < 10000, 'Opening without the server is not held up file by file: ' + took + ' ms');
  return 'a local run follows the files on disk and falls back to the last seen ones (offline reload ' + took + ' ms)';
});
