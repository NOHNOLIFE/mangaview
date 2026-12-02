// 版本更新提示（reader/update.ts）：新版本在后台下载完成后主动弹出常驻提示；「稍后」收起且本窗口继续用旧版本，
// 重新载入后（新版本仍在等待）再次提示；「立即刷新」让新版本接管并重新载入到新版本。首次安装不提示。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

let updated = false;
const serve = (path, data) => {
  if (!updated) return data;
  if (path === 'sw.js')
    return data.toString().replace(/(cacheName\s*=\s*prefix\s*\+\s*)(['"])[^'"]+\2/, "$1'browser-test-update'");
  if (path === 'index.html') return data.toString().replace('</head>', '<meta name="test-build" content="new"></head>');
  return data;
};
await browserTest({ name: 'update', serve }, async ({ js, wait, tap, shot, cdp, delay }) => {
  const bar = () => js('!!document.querySelector("#swUpdate:popover-open")');
  const build = () => js('document.querySelector("meta[name=test-build]")?.content??"old"');
  await wait(() => js('!!navigator.serviceWorker.controller'), 'the first version controls the page');
  await delay(300);
  assert.equal(await bar(), false, 'The first install shows no update notice');
  // 载入时还没有被接管（首次安装）：换一次页面，让它从旧版本的缓存启动。
  await cdp('Page.reload');
  await wait(() => js('document.readyState==="complete"&&!!navigator.serviceWorker.controller&&!offline.hidden'));
  assert.equal(await bar(), false);
  // 发布新版本：再次检查时在后台下载，下载完成即提示；页面没有重新载入，仍是旧版本。
  updated = true;
  await js('window.keep=1;navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>1)');
  await wait(bar, 'the update notice');
  assert.equal(await js('document.querySelector("#swUpdate > span").textContent'), '新版本已就绪，刷新后生效');
  assert.equal(await js('document.querySelector("#swUpdate .primary").textContent'), '立即刷新');
  const box = await js(
    `(()=>{const r=document.querySelector('#swUpdate').getBoundingClientRect();return {l:r.left,r:r.right,w:innerWidth};})()`,
  );
  assert.ok(box.l >= 0 && box.r <= box.w, 'The notice stays inside the window: ' + JSON.stringify(box));
  await shot('update-notice');
  assert.deepEqual([await js('window.keep'), await build()], [1, 'old'], 'The open window keeps the old version');
  // 「稍后」：收起，本窗口不再提示（再检查一次也不弹）。
  await tap('#swUpdate .icon-btn');
  await wait(async () => !(await bar()));
  await js('navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>1)');
  await delay(400);
  assert.deepEqual([await bar(), await js('window.keep'), await build()], [false, 1, 'old']);
  // 重新载入：只有这一个窗口时新版本仍在等待，启动后再次提示。
  await cdp('Page.reload');
  await wait(bar, 'the notice again after a reload');
  assert.equal(await build(), 'old', 'A plain reload still runs the old version');
  // 「立即刷新」：新版本接管，页面重新载入到新版本，不再提示。
  await js('window.keep=2');
  await tap('#swUpdate .primary');
  await wait(async () => (await build()) === 'new', 'the page reloads into the new version');
  await wait(() => js('document.readyState==="complete"&&!!navigator.serviceWorker.controller'));
  await delay(400);
  assert.deepEqual([await bar(), await js('window.keep??null')], [false, null]);
  return 'a downloaded update shows a notice, Later keeps the old version, Refresh now reloads into the new one';
});
