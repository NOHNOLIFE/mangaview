// 找不到文件夹 / 句柄失效的提示条（#access）：除恢复入口外带「打开书架」按钮（工具栏收起、名称区看不到时也能进书架切书），
// 提示条不超出窗口。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest({ name: 'access', size: '420,700' }, async ({ js, wait, tap, shot }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the app starts');
  await js('access.hidden=false');
  await wait(() => js('access.getAnimations().length===0'), 'the bar has dropped in');
  assert.equal(await js(`document.querySelector('#access [data-act="shelf"]').textContent`), '打开书架');
  const box = await js(
    `(()=>{const r=access.getBoundingClientRect(),b=document.querySelector('#access [data-act="shelf"]').getBoundingClientRect();return {l:r.left,r:r.right,w:innerWidth,bl:b.left,br:b.right};})()`,
  );
  assert.ok(box.l >= 0 && box.r <= box.w, 'The bar stays inside a narrow window: ' + JSON.stringify(box));
  assert.ok(box.bl >= box.l && box.br <= box.r, 'The button stays inside the bar: ' + JSON.stringify(box));
  await shot('access-bar');
  await tap('#access [data-act="shelf"]');
  await wait(() => js('shelf.open'), 'the bookshelf opens');
  return 'the access bar has an Open bookshelf button that opens the bookshelf and fits a narrow window';
});
