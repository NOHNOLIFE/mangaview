// 整理顺序（一次性排序）、书名编辑、B 快捷键端到端测试：独立临时配置 + OPFS 测试图，不读取用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';

const t = await openBrowser({ name: 'shelfsort', lang: 'en-US' });
const { cdp, js, wait, delay, shot, origin } = t;
try {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  // 先按 C、A、B 的顺序写入图片（文件夹时间 C < A < B），再按 A、B、C 的顺序添加（添加时间 A < B < C）。
  const write = (name) =>
    js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('${name}',{create:true});
    for(let i=0;i<3;i++){const out=await (await dir.getFileHandle(i+'.svg',{create:true})).createWritable();await out.write('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="teal"/></svg>');await out.close();}})()`);
  for (const n of ['Book C', 'Book A', 'Book B']) {
    await write(n);
    await delay(60);
  }
  for (const [i, n] of ['Book A', 'Book B', 'Book C'].entries()) {
    await js(
      `(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('${n}');window.showDirectoryPicker=async()=>dir;document.querySelector('${i ? '#bar' : '#empty'} [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`,
    );
    await wait(() => js(`bookTitle.textContent==='${n}'`));
    await delay(30);
  }
  const codes = { b: ['KeyB', 66, 'b'] };
  const press = async (k) => {
    const [code, vk, text] = codes[k];
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, text });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  };
  // B 打开书架；焦点不在输入框时再按 B 关闭。
  await js('reader.focus()');
  await press('b');
  await wait(() => js('shelf.open'));
  await js(`document.querySelector('#views [data-view="shelf"]').focus()`);
  await press('b');
  await wait(() => js('!shelf.open'));
  await press('b');
  await wait(() => js('shelf.open'));
  // 打开时焦点落在当前书（最后添加的 Book C）的卡片上，而不是搜索框；/ 聚焦搜索框。
  assert.equal(
    await js(`document.activeElement.closest('.book')?.querySelector('.pick').getAttribute('aria-label')`),
    'Book C',
  );
  await cdp('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: '/',
    code: 'Slash',
    windowsVirtualKeyCode: 191,
    text: '/',
  });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: '/', code: 'Slash', windowsVirtualKeyCode: 191 });
  assert.equal(await js('document.activeElement.id'), 'query');
  assert.equal(await js('query.value'), '');
  await press('b');
  await delay(150);
  assert.equal(await js('shelf.open&&query.value'), 'b', 'Typing B in the search box does not close the shelf');
  await js(`query.value='';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  // 卡片按瀑布流绝对定位，DOM 顺序不等于列表顺序；用卡片上的序号还原顺序。
  const order = () =>
    js(
      `[...document.querySelectorAll('#books .book')].map(b=>[+b.dataset.i,b.querySelector('.pick').getAttribute('aria-label')]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]).join()`,
    );
  // 整理顺序：点一次整理一次（读完需要的数据后一次排好），等列表变成期望的顺序。
  const sortBy = async (v, want) => {
    await js(`sortBtn.click();sortPop.querySelector('[data-sort="${v}"]').click()`);
    await wait(async () => (await order()) === want);
  };
  assert.equal(await js('sortBtn.title'), 'Arrange books');
  assert.equal(await order(), 'Book C,Book B,Book A', 'Default: newest added first');
  await sortBy('addedOld', 'Book A,Book B,Book C');
  await sortBy('nameDesc', 'Book C,Book B,Book A');
  await sortBy('nameAsc', 'Book A,Book B,Book C');
  await sortBy('folderNew', 'Book B,Book A,Book C');
  assert.ok(
    await js(
      `import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).every(b=>Number.isFinite(b.folderTime)))`,
    ),
    'Folder times are stored',
  );
  await sortBy('folderOld', 'Book C,Book A,Book B');
  // 顺序随书目保存；上一本 / 下一本按同一顺序（当前是最后添加的 Book C，按文件夹时间正序整理后它排第一）。
  await js('shelf.close()');
  await js('reader.focus()');
  await js(`document.querySelector('#controlbar [data-act="next"]').click()`);
  await wait(() => js(`bookTitle.textContent==='Book A'`));
  await js(`document.querySelector('#controlbar [data-act="next"]').click()`);
  await wait(() => js(`bookTitle.textContent==='Book B'`));
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='Book B'`));
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'));
  await wait(async () => (await order()) === 'Book C,Book A,Book B');
  assert.equal(await js(`localStorage.getItem('mv2:shelfSort')`), null, 'No sort setting is stored');
  // 编辑书名：显示名改变并参与搜索，文件夹名不变，顺序不随之重排；留空恢复。
  await sortBy('nameAsc', 'Book A,Book B,Book C');
  const card = (n) =>
    `[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.pick').getAttribute('aria-label')==='${n}')`;
  await js(
    `__hover(${card('Book A')}).querySelector('.actions .more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='Edit title').click()`,
  );
  await wait(() => js('renameBook.open'));
  assert.equal(await js('renameInput.value'), 'Book A');
  assert.equal(await js('renameHint.textContent'), 'Original name: Book A. Leave empty to restore it.');
  await js(`renameInput.value='  Zeta  ';renameForm.requestSubmit()`);
  await wait(() => js('!renameBook.open'));
  await wait(async () => (await order()) === 'Zeta,Book B,Book C');
  const rec = await js(
    `import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).find(b=>b.name==='Zeta'))`,
  );
  assert.equal(rec.title, 'Book A');
  await js(`query.value='book a';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  await wait(async () => (await order()) === 'Zeta', 'Search still matches the folder name');
  await js(`query.value='';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  await wait(async () => (await order()) === 'Zeta,Book B,Book C', 'Search cleared');
  await js(`${card('Book B')}.querySelector('.pick').click()`);
  await wait(() => js('!shelf.open'));
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'));
  await js(
    `__hover(${card('Zeta')}).querySelector('.actions .more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='Edit title').click()`,
  );
  await wait(() => js('renameBook.open'));
  await js(`renameInput.value='';renameForm.requestSubmit()`);
  await wait(async () => (await order()) === 'Book A,Book B,Book C');
  assert.equal(
    await js(
      `import('./src/core/store.ts').then(async({storage})=>'name' in (await storage().books.getAll()).find(b=>b.title==='Book A'))`,
    ),
    false,
  );
  await shot('shelf-sort');
  // Shift+S / Shift+↓ 下一本、Shift+W / Shift+↑ 上一本（按书架上的顺序：已按名称整理为 A、B、C）：按下切换一次，按住（自动重复）不连续切换。
  await js('shelf.close()');
  await wait(() => js(`bookTitle.textContent==='Book B'`));
  await js('reader.focus()');
  const keys = { ArrowRight: 39, ArrowLeft: 37, ArrowUp: 38, ArrowDown: 40, d: 68, a: 65, s: 83, w: 87 };
  const code = (k) => (k.length > 1 ? k : 'Key' + k.toUpperCase());
  const down = (k, shift = false, repeat = false) =>
    cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: k.length === 1 && shift ? k.toUpperCase() : k,
      code: code(k),
      windowsVirtualKeyCode: keys[k],
      modifiers: shift ? 8 : 0,
      autoRepeat: repeat,
      ...(k.length === 1 ? { text: shift ? k.toUpperCase() : k } : {}),
    });
  const up = (k, shift = false) =>
    cdp('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: k.length === 1 && shift ? k.toUpperCase() : k,
      code: code(k),
      windowsVirtualKeyCode: keys[k],
      modifiers: shift ? 8 : 0,
    });
  const shiftPress = async (k) => {
    await down(k, true);
    for (let i = 0; i < 4; i++) {
      await delay(40);
      await down(k, true, true);
    }
    await up(k, true);
    await delay(150);
  };
  const is = async (n) => {
    await wait(() => js(`bookTitle.textContent==='${n}'`));
    await delay(200);
    assert.equal(await js('bookTitle.textContent'), n, 'One book per press');
  };
  await js('reader.scrollTop=0');
  await shiftPress('s');
  await is('Book C');
  await shiftPress('w');
  await is('Book B');
  await shiftPress('ArrowDown');
  await is('Book C');
  await shiftPress('ArrowUp');
  await is('Book B');
  await shiftPress('ArrowUp');
  await is('Book A');
  assert.equal(await js('reader.scrollTop'), 0, 'Shift+W / ↑ does not scroll');
  await shiftPress('s');
  await is('Book B');
  // 长按 A / D / ← / → 不再切书，也不翻屏（长按暂无功能）；短按只翻一屏。
  for (const k of ['ArrowRight', 'ArrowLeft', 'd', 'a']) {
    await js('reader.scrollTop=200');
    await down(k);
    await delay(700);
    await up(k);
    await delay(150);
    assert.equal(await js('bookTitle.textContent'), 'Book B', k + ' hold does not change books');
    assert.equal(await js('reader.scrollTop'), 200, k + ' hold does not turn the page');
  }
  await js('reader.scrollTop=0');
  await down('d');
  await delay(60);
  await up('d');
  await wait(
    () => js('reader.scrollTop===Math.max(1,reader.clientHeight-64)'),
    'Tap turns one screen (it slides there)',
  );
  assert.equal(await js('bookTitle.textContent'), 'Book B');
  await delay(100);
  assert.equal(await js('document.querySelector(".hold").hidden'), true, 'No ring for page keys');
  t.pass(
    'B shortcut, arranging the shelf once (added / folder time / name, both directions), order kept across reloads, prev/next order, rename in place and restore, Shift+W / S / ↑ / ↓ change books once per press, holding A / D / arrows does not change books',
  );
} finally {
  await t.close();
}
