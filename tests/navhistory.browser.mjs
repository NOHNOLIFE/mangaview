// 后退 / 前进（reader/navhistory.ts，规则在 core/navstack.ts）：书、书架页签、播放器模式的状态栈；鼠标侧键、Alt+← / →、浏览器自带的后退 / 前进（History API 哨兵）三种入口；
// 阅读位置不记录；自动切书只改写栈顶；对话框开着时不响应；连按不丢步。独立临时配置 + OPFS 测试图，不碰任何真实数据。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';

const t = await openBrowser({ name: 'navhistory', size: '1100,760', lang: 'en-US', open: false });
const { cdp, js, wait, origin } = t;
try {
  await cdp('Page.navigate', { url: origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'));
  // 四本书 A–D（各 2 页）。
  await js(`(async()=>{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('lib',{create:true});
    for(const n of 'ABCD'){const d=await root.getDirectoryHandle(n,{create:true});
      for(let j=0;j<2;j++){const w=await (await d.getFileHandle(j+'.svg',{create:true})).createWritable();await w.write('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="hsl('+(n.charCodeAt(0)*37+j*40)+',50%,40%)"/></svg>');await w.close();}}
    window.showDirectoryPicker=async()=>root;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(
    async () => (await js(`import('./src/core/store.ts').then(({storage})=>storage().books.getAll())`)).length === 4,
  );
  await js(`(async()=>{const {storage}=await import('./src/core/store.ts');const all=await storage().books.getAll();
    localStorage.setItem('mv2:last',JSON.stringify(all.find(b=>b.title==='A').id));})()`);
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='A'&&mvCtx.started`));
  const state = () => js(`bookTitle.textContent+'|'+(shelf.open?mvCtx.shelfView():'-')+'|'+(mvCtx.deck.on?'deck':'-')`);
  const is = async (want, what) => {
    await wait(async () => (await state()) === want, what + ' → ' + want).catch(async (e) => {
      throw Error(
        e.message +
          ' | now ' +
          (await state()) +
          ' | ' +
          (await js('JSON.stringify([mvCtx.nav&&1,history.state,history.length])')),
      );
    });
    assert.equal(await state(), want, what);
  };
  const frame = () => js('new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)))');
  const side = async (button) => {
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button, clickCount: 1, x: 500, y: 400 });
    await frame();
  };
  const openShelf = () => js('barTitle.click()');
  const tab = (view) => js(`document.querySelector('#views [data-view="${view}"]').click()`);
  const nextBook = async () => {
    await js('document.querySelector("#controlbar [data-act=next]").click()');
    await frame();
  };
  // 第一次用户操作之后才放历史哨兵。
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
  await wait(() => js("history.state?.mvNav==='M'"), 'the history sentinels are planted');

  // A → 书架 → 全部页签 → 点 B → C → D（侧键）
  await is('A|-|-', 'start');
  await openShelf();
  await wait(() => js('shelf.open'));
  await tab('all');
  await is('A|all|-', 'shelf on All');
  await js('document.querySelector("#books .book .pick").click()'); // 第一张卡片
  await wait(async () => (await state()).endsWith('|-|-'));
  const first = (await state()).split('|')[0];
  await nextBook();
  const second = await js('bookTitle.textContent');
  await nextBook();
  const third = await js('bookTitle.textContent');
  assert.equal(new Set(['A', first, second, third]).size >= 3, true, 'books switched: ' + [first, second, third]);
  await side('back');
  await is(second + '|-|-', 'back 1');
  await side('back');
  await is(first + '|-|-', 'back 2');
  await side('back');
  await is('A|all|-', 'back 3 (shelf page under the old book)');
  await side('back');
  await is('A|shelf|-', 'back 4 (the first tab)');
  await side('back');
  await is('A|-|-', 'back 5');
  await side('back');
  await is('A|-|-', 'at the start nothing happens');
  await side('forward');
  await is('A|shelf|-', 'forward 1');
  await side('forward');
  await side('forward');
  await is(first + '|-|-', 'quick forwards keep every step');

  // 后退之后的新操作丢掉前进的部分。
  await side('back');
  await js('shelf.close()');
  await wait(() => js('!shelf.open'));
  await js('document.querySelector("#controlbar [data-act=prev]").click()');
  await frame();
  const other = await js('bookTitle.textContent');
  await side('forward');
  await is(other + '|-|-', 'forward after a new action does nothing');

  // 播放器模式：进入 / 退出各一步。
  await js('mvCtx.deck.enter()');
  await wait(() => js('mvCtx.deck.on'));
  await side('back');
  await is(other + '|-|-', 'back leaves the player');
  await side('forward');
  await is(other + '|-|deck', 'forward re-enters the player (no playback)');
  await js('mvCtx.deck.exit()');
  await is(other + '|-|-', 'exit by button');
  await js('mvCtx.nav.back()');
  await is(other + '|-|deck', 'back after the exit goes into the player again');
  await js('mvCtx.deck.exit()');

  // Alt+← / →。
  await cdp('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: 'ArrowLeft',
    code: 'ArrowLeft',
    windowsVirtualKeyCode: 37,
    modifiers: 1,
  });
  await cdp('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'ArrowLeft',
    code: 'ArrowLeft',
    windowsVirtualKeyCode: 37,
    modifiers: 1,
  });
  await wait(async () => (await state()) !== other + '|-|-', 'Alt+Left goes back');

  // 浏览器自带的后退 / 前进（History API）：经哨兵处理，处理完回到中间那条。
  const before = await state();
  await js('history.back()');
  await wait(async () => (await state()) !== before, 'history.back() is routed');
  await wait(() => js("history.state?.mvNav==='M'"), 'back on the middle sentinel');
  await js('history.forward()');
  await wait(async () => (await state()) === before, 'history.forward() is routed');
  await wait(() => js("history.state?.mvNav==='M'"), 'back on the middle sentinel again');

  // 对话框开着时不响应；自动切书（auto）只改写栈顶。
  const now = await state();
  await js('help.showModal()');
  await side('back');
  await js('history.back()');
  await frame();
  assert.equal(await state(), now, 'Ignored while a dialog is open');
  await wait(() => js("history.state?.mvNav==='M'"));
  await js('help.close()');
  await js(`mvCtx.select(mvCtx.readingList().find(b=>b!==mvCtx.current),{auto:true})`);
  await frame();
  const auto = await state();
  assert.notEqual(auto, now);
  await side('back');
  assert.notEqual(await state(), auto, 'back skips the replaced state');
  t.pass(
    'side buttons, Alt+arrows and browser history route to one stack; player mode, shelf tabs and books are steps; dialogs block',
  );
} finally {
  await t.close();
}
