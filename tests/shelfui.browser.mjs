// 书架界面（焦点、增量更新、筛选、预设、导航范围、标签联想、存储提示、布局）端到端测试：独立临时配置 + OPFS 测试图，不读取用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { launch } from './chrome.mjs';
import { answerConfirm } from './harness.mjs';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const binary = process.argv[2];
if (!binary) throw Error('Usage: node tests/shelfui.browser.mjs <chrome-or-edge-executable>');
const profile = await mkdtemp(join(process.env.MV_TEST_TEMP || tmpdir(), 'mv-shelfui-'));
const mime = {
  mjs: 'text/javascript',
  js: 'text/javascript',
  html: 'text/html',
  webmanifest: 'application/manifest+json',
  png: 'image/png',
  css: 'text/css',
};
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
    if (!/^(?:[\w-]+\/)*[\w.-]+$/.test(path)) throw Error();
    const data = await readFile(new URL('../' + path, import.meta.url));
    res.writeHead(200, { 'Content-Type': mime[path.split('.').pop()], 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port + '/';
const chrome = launch(binary, profile);
let ws,
  id = 0;
const pending = new Map(),
  errors = [];
async function wait(check) {
  let last;
  for (let i = 0; i < 150; i++) {
    try {
      last = await check();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await delay(50);
  }
  throw Error('Timed out: ' + check + '; last: ' + last);
}
try {
  const port = await wait(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]);
  const target = (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find((t) => t.type === 'page');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.reject(Error(m.error.message));
      else p.resolve(m.result);
    }
    if (m.method === 'Runtime.exceptionThrown')
      errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const js = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const shot = async (name) => {
    if (!process.env.MV_SHOTS) return;
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(process.env.MV_SHOTS, name + '.png'), Buffer.from(data, 'base64'));
  };
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  // 书架书签列表默认不常驻，这里固定为常驻（检查导航范围）。存储占用打桩为 90%，测试满额提示。
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `Object.defineProperty(navigator,'languages',{value:['en-US']});if(localStorage.getItem('mv2:shelfmarks')===null)localStorage.setItem('mv2:shelfmarks','true');
    if(!localStorage.getItem('mv2:shelfSort'))localStorage.setItem('mv2:shelfSort','"nameAsc"');navigator.storage.estimate=async()=>({usage:90e6,quota:100e6});`,
  });
  await cdp('Page.navigate', { url: origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  // 80 本书 B01…B80，页数 1~5 张循环；封面比例三种循环，瀑布流里高度不同。
  await js(`(async()=>{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('lib',{create:true});
    for(let i=1;i<=80;i++){const d=await root.getDirectoryHandle('B'+String(i).padStart(2,'0'),{create:true});
      for(let j=0;j<1+(i-1)%5;j++){const w=await (await d.getFileHandle(j+'.svg',{create:true})).createWritable();await w.write('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="'+(400+(i%3)*90)+'"><rect width="100%" height="100%" fill="hsl('+i*37+',50%,40%)"/></svg>');await w.close();}}
    window.showDirectoryPicker=async()=>root;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  const records = () => js(`import('./src/core/store.mjs').then(({library})=>library('getAll'))`);
  const longWait = async (check) => {
    for (let i = 0; i < 60; i++) {
      if (await check().catch(() => false)) return;
      await delay(500);
    }
    throw Error('Timed out: ' + check);
  };
  await longWait(async () => {
    const r = await records();
    return r.length === 80 && r.every((b) => b.fp?.thumb);
  });
  // 书签与标签直接写入记录后重新载入；当前书设为 B30（没有书签、没有标签）。
  await js(`(async()=>{const {library}=await import('./src/core/store.mjs');const all=await library('getAll'),by=n=>all.find(b=>b.title===n);
    for(const n of ['B10','B35','B60']){const b=by(n);b.bookmarks=[{id:'m'+n,name:b.pages[0].name,f:.5,at:Date.now()}];}
    by('B35').bookmarks.push({id:'m2',name:by('B35').pages[0].name,f:.8,at:Date.now()});
    by('B10').tags=['xtag'];by('B35').tags=['xtag','other'];by('B60').tags=['xother'];
    for(const b of all)await library('put',b);localStorage.setItem('mv2:last',JSON.stringify(by('B30').id));})()`);
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='B30'`));
  const key = async (k, code, vk, extra = {}) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...extra });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  };
  const K = {
    b: ['b', 'KeyB', 66, { text: 'b' }],
    down: ['ArrowDown', 'ArrowDown', 40],
    right: ['ArrowRight', 'ArrowRight', 39],
    left: ['ArrowLeft', 'ArrowLeft', 37],
    del: ['Delete', 'Delete', 46],
    enter: ['Enter', 'Enter', 13, { text: '\r' }],
    pgdn: ['PageDown', 'PageDown', 34],
    pgup: ['PageUp', 'PageUp', 33],
    esc: ['Escape', 'Escape', 27],
  };
  const press = (k) => key(...K[k]);
  const active = () =>
    js(
      `(()=>{const c=document.activeElement?.closest('#books .book');return c&&{name:c.querySelector('.name').textContent,id:c.dataset.id,x:c.style.translate.split(' ')[0],y:parseFloat(c.style.translate.split(' ')[1]),on:c.classList.contains('active')};})()`,
    );
  const visible = (name) =>
    js(
      `(()=>{const c=[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.name').textContent==='${name}');if(!c)return false;const r=c.getBoundingClientRect(),h=books.getBoundingClientRect();return r.top>=h.top&&r.bottom<=h.bottom;})()`,
    );
  const names = () =>
    js(
      `[...document.querySelectorAll('#books .book')].map(b=>[+b.dataset.i,b.querySelector('.name').textContent]).sort((a,b)=>a[0]-b[0]).map(x=>x[1])`,
    );
  // 1. 打开书架：焦点落在当前书 B30 的卡片上并滚入视野；只挂载可见范围附近的卡片。
  await js('reader.focus()');
  await press('b');
  await wait(() => js('shelf.open'));
  const first = await active();
  assert.equal(first?.name, 'B30', 'Focus lands on the current book');
  assert.ok(first.on, 'Focused card is the selected one');
  assert.ok(await visible('B30'), 'Current book is scrolled into view');
  assert.ok(await js('books.scrollTop>0'));
  const mounted = await js(`document.querySelectorAll('#books .book').length`);
  assert.ok(mounted > 8 && mounted < 80, 'Only cards near the viewport are mounted: ' + mounted);
  assert.equal(await js(`document.querySelectorAll('#books .book.active').length`), 1);
  assert.equal(await js('layoutBtn.dataset.mode'), 'fill', 'Display mode Fill by default');
  assert.equal(
    await js(`new Set([...document.querySelectorAll('#books .book')].map(b=>b.style.height)).size`),
    1,
    'Grid cells have equal height',
  );
  // 2. 方向键按视觉位置移动；鼠标移到卡片上与键盘焦点是同一个状态。
  await press('down');
  let a = await active();
  assert.equal(a.x, first.x, 'ArrowDown stays in the column');
  assert.ok(a.y > first.y);
  await press('left');
  let b = await active();
  assert.ok(parseFloat(b.x) < parseFloat(a.x), 'ArrowLeft moves to the previous column');
  assert.equal(b.y, a.y);
  await press('right');
  assert.equal((await active()).name, a.name, 'ArrowRight moves back');
  const r = await js(
    `(()=>{const c=[...document.querySelectorAll('#books .book')].find(x=>{const r=x.getBoundingClientRect(),h=books.getBoundingClientRect(),c=r.top+r.height/2;return !x.classList.contains('active')&&c>h.top+40&&c<h.bottom-40;});const r=c.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,name:c.querySelector('.name').textContent};})()`,
  );
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
  await wait(async () => (await active())?.name === r.name);
  assert.equal(
    await js(`document.querySelectorAll('#books .book.active').length`),
    1,
    'Hover and keyboard share one selection',
  );
  await press('down');
  assert.notEqual((await active()).name, r.name, 'Keyboard continues from the hovered card');
  await shot('shelf-focus');
  // 3. 删除、移动后增量更新：其余卡片节点和已加载的封面保持不动，焦点交给相邻的书。
  await js(answerConfirm(true));
  const victim = await active();
  const witness = await wait(async () => {
    const w = await js(
      `[...document.querySelectorAll('#books .book')].filter(n=>{const r=n.getBoundingClientRect(),h=books.getBoundingClientRect();return n.querySelector('.cover img')&&!n.classList.contains('active')&&(r.top+r.bottom)/2>=h.top&&(r.top+r.bottom)/2<=h.bottom;}).slice(0,3).map(n=>n.dataset.id)`,
    );
    return w.length >= 3 && w;
  });
  await js(
    `for(const n of document.querySelectorAll('#books .book')){n.__keep=1;const img=n.querySelector('.cover img');if(img)img.__keep=1;}`,
  );
  assert.equal(witness.length, 3);
  await press('del');
  await wait(async () => (await records()).length === 79);
  await wait(async () => {
    const x = await active();
    return x && x.id !== victim.id;
  });
  for (const id of witness)
    assert.equal(
      await js(
        `(()=>{const n=document.querySelector('#books .book[data-id="${id}"]');return !!n&&n.__keep===1&&n.querySelector('.cover img').__keep===1;})()`,
      ),
      true,
      'Unaffected cards and covers are reused',
    );
  assert.equal(await js(`document.querySelector('[data-view="shelf"] .count').textContent`), '79');
  const mover = await active();
  await js(`document.querySelector('#books .book.active [aria-label="Move to library"]').click()`);
  await wait(async () => {
    const x = await active();
    return x && x.id !== mover.id;
  });
  for (const id of witness)
    assert.equal(await js(`document.querySelector('#books .book[data-id="${id}"]')?.__keep`), 1);
  assert.equal(await js(`document.querySelector('[data-view="library"] .count').textContent`), '1');
  // 3b. 显示模式（填充 → 瀑布流 → 全图显示 → 填充）：单按钮轮换并持久保存；瀑布流高度随封面比例；方向键、悬停与增量更新同样有效。
  await js('layoutBtn.click()');
  await wait(() => js(`layoutBtn.dataset.mode==='masonry'`));
  assert.equal(await js(`localStorage.getItem('mv2:shelfDisplay')`), '"masonry"');
  assert.equal(await js('layoutBtn.getAttribute("aria-label")'), 'Display: Masonry — click for Whole image');
  await delay(450);
  assert.ok(
    await js(`new Set([...document.querySelectorAll('#books .book')].map(b=>b.style.height)).size>1`),
    'Masonry heights follow the covers',
  );
  await js(`document.querySelector('#books .book.active .pick').focus()`);
  const m0 = await active();
  assert.ok(m0?.on, 'Selection survives the layout switch');
  await press('down');
  const m1 = await active();
  assert.equal(m1.x, m0.x, 'Masonry ArrowDown stays in the column');
  assert.ok(m1.y > m0.y);
  if (m1.x === '0px') {
    await press('right');
    assert.ok(parseFloat((await active()).x) > 0);
  } else {
    await press('left');
    assert.ok(parseFloat((await active()).x) < parseFloat(m1.x));
  }
  const r2 = await js(
    `(()=>{const c=[...document.querySelectorAll('#books .book')].find(x=>{const r=x.getBoundingClientRect(),h=books.getBoundingClientRect(),c=r.top+r.height/2;return !x.classList.contains('active')&&c>h.top+40&&c<h.bottom-40;});const r=c.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,name:c.querySelector('.name').textContent};})()`,
  );
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r2.x + 3, y: r2.y + 3 });
  await wait(async () => (await active())?.name === r2.name);
  await js(`for(const n of document.querySelectorAll('#books .book'))n.__keep=2`);
  const witness2 = await js(
    `[...document.querySelectorAll('#books .book')].filter(n=>!n.classList.contains('active')).slice(0,3).map(n=>n.dataset.id)`,
  );
  await js(
    `document.querySelector('#books .book.active .more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='Edit title').click()`,
  );
  await wait(() => js('renameBook.open'));
  await js(`renameInput.value='Renamed';renameForm.requestSubmit()`);
  await wait(async () => (await active())?.name === 'Renamed');
  for (const id of witness2)
    assert.equal(
      await js(`document.querySelector('#books .book[data-id="${id}"]')?.__keep`),
      2,
      'Masonry update reuses the other cards',
    );
  await js(
    `document.querySelector('#books .book.active .more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='Edit title').click()`,
  );
  await wait(() => js('renameBook.open'));
  await js(`renameInput.value='';renameForm.requestSubmit()`);
  await wait(async () => (await active())?.name === r2.name);
  await shot('shelf-masonry');
  // 全图显示：等大的格子，封面完整显示（contain）；填充：同样的格子，封面裁剪铺满（cover）。
  const cells = () =>
    js(
      `[new Set([...document.querySelectorAll('#books .book')].map(b=>b.style.height)).size,getComputedStyle(document.querySelector('#books .book .cover img')).objectFit]`,
    );
  await js('layoutBtn.click()');
  await wait(() => js(`layoutBtn.dataset.mode==='fit'&&!!document.querySelector('#books .book .cover img')`));
  await delay(450);
  assert.deepEqual(await cells(), [1, 'contain'], 'Whole image: equal cells, covers shown whole');
  await shot('shelf-fit');
  await js('layoutBtn.click()');
  await wait(() => js(`layoutBtn.dataset.mode==='fill'`));
  await delay(450);
  assert.deepEqual(await cells(), [1, 'cover'], 'Fill: equal cells, covers cropped');
  await js('layoutBtn.click()');
  await wait(() => js(`layoutBtn.dataset.mode==='masonry'`));
  // 4. 书签数显示在卡片上；“包含书签”筛选；筛选摘要与计数。
  await js(`query.value='B35';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  await wait(async () => JSON.stringify(await names()) === '["B35"]');
  assert.equal(await js(`document.querySelector('#books .book .bm-flag').textContent`), '2');
  await js(`query.value='B30';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  await wait(async () => JSON.stringify(await names()) === '["B30"]');
  assert.equal(await js(`document.querySelector('#books .book .bm-flag')`), null, 'No badge without bookmarks');
  await js(`filters.reset()`);
  await wait(async () => (await names()).length > 5);
  // 工具条：只有图标、宽度固定；有无筛选条件、角标、预设时，各元素的位置和宽度完全不变。
  const row = () =>
    js(
      `['#filters .search','#clearBtn','#filterToggle','#presetBtn','#sortBtn','#bulkBtn','#layoutBtn'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [s,r.left,r.top,r.width,r.height].join(' ');})`,
    );
  const row0 = await row();
  assert.equal(await js('clearBtn.disabled'), true);
  assert.ok(
    await js(
      `(()=>{const x=s=>document.querySelector(s).getBoundingClientRect();return x('#clearBtn').left>x('#filters .search').right&&x('#filterToggle').left>x('#clearBtn').right&&x('#presetBtn').left>x('#filterToggle').right&&x('#sortBtn').left-x('#presetBtn').right>40&&x('#layoutBtn').left>x('#sortBtn').right&&x('#bulkBtn').left>x('#layoutBtn').right;})()`,
    ),
    'Order: search, clear, filters, presets | sort, display mode, batch',
  );
  assert.ok(
    await js(
      `['clearBtn','filterToggle','presetBtn','sortBtn','bulkBtn','layoutBtn','markedToggle'].every(id=>{const b=document.getElementById(id);return !b.querySelector('span:not(.nbadge)')&&b.title&&b.getAttribute('aria-label');})`,
    ),
    'Icon-only buttons with tooltips',
  );
  assert.equal(
    await js(
      `new Set(['#views [data-view="all"] use','#shelf [data-act="files"] use','#bulkBtn use','#layoutBtn use'].map(s=>document.querySelector(s).getAttribute('href'))).size`,
    ),
    4,
    'All / add to loose images / batch / layout icons differ',
  );
  await js('filterToggle.click()');
  assert.equal(await js('filterPanel.hidden'), false);
  await wait(() =>
    js(
      `filterToggle.getAttribute('aria-expanded')+'|'+filterToggle.title+'|'+getComputedStyle(filterToggle.querySelector('.chev')).rotate==='true|Hide filters|180deg'`,
    ),
  ); // 展开时箭头朝上
  await js('markedToggle.click()');
  await wait(async () => JSON.stringify(await names()) === '["B10","B35","B60"]');
  assert.equal(await js('shelfCount.textContent'), '3 / 78');
  assert.ok(await js('query.parentNode.contains(shelfCount)'), 'Result count sits inside the search box');
  assert.equal(await js('filterBadge.textContent'), '1');
  await js(`[...tagBar.querySelectorAll('button.tag')].find(x=>x.textContent.startsWith('xtag')).click()`);
  await wait(async () => JSON.stringify(await names()) === '["B10","B35"]');
  await js('filterToggle.click()');
  assert.equal(await js('filterSummary.hidden'), false);
  assert.equal(await js('filterBadge.textContent'), '2');
  assert.deepEqual(await row(), row0, 'Filters, badge and clear button do not move or resize the toolbar');
  assert.equal(await js('clearBtn.disabled'), false);
  await shot('shelf-filtered');
  // 5. 当前导航范围：上一本 / 下一本与书架书签列表只在筛选结果中；当前书 B30 不在结果里时走到排序上最近的一本。
  await js('shelf.close()');
  await wait(() => js(`[...document.querySelectorAll('#shelfmarks .sm-book')].length===2`));
  assert.deepEqual(
    await js(`[...document.querySelectorAll('#shelfmarks .sm-book')].map(s=>s.getAttribute('aria-label'))`),
    ['B10', 'B35'],
  );
  await js('reader.focus()');
  await press('pgdn');
  await wait(() => js(`bookTitle.textContent==='B35'`));
  await press('pgdn');
  await wait(() => js(`bookTitle.textContent==='B10'`));
  await press('pgup');
  await wait(() => js(`bookTitle.textContent==='B35'`));
  // 总控栏的上一本 / 下一本标出“只在筛选结果内切换”。
  const ih = await js('innerHeight');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500, y: ih - 60 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500, y: ih - 4 });
  await wait(() => js('!controlbar.hidden'));
  assert.deepEqual(
    await js(`[...controlbar.querySelectorAll('.cb-book')].map(b=>b.classList.contains('scoped')+'|'+b.title)`),
    [
      'true|Previous book · Only switches within the shelf filter results',
      'true|Next book · Only switches within the shelf filter results',
    ],
  );
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500, y: 300 });
  // 6. 筛选条件持久保存；切换书架 / 书库时保持。
  await delay(700);
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='B35'`));
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'));
  await wait(async () => JSON.stringify(await names()) === '["B10","B35"]');
  assert.equal((await active()).name, 'B35', 'Focus on the current book after reload');
  assert.equal(await js('filterSummary.hidden'), false);
  assert.equal(await js('layoutBtn.dataset.mode'), 'masonry', 'Layout is remembered');
  await js(`document.querySelector('[data-view="library"]').click()`);
  await wait(async () => (await names()).length === 0);
  assert.equal(
    await js(`document.querySelector('#books .shelf-empty button')?.textContent`),
    'Clear filters',
    'Empty result offers to clear the filter',
  );
  await js(`document.querySelector('[data-view="shelf"]').click()`);
  await wait(async () => (await names()).length === 2);
  // 7. 搜索预设：保存、清除、应用、重命名、修改标记、退出预设、删除。按钮说明写明是「搜索条件预设」。
  assert.equal(await js(`presetBtn.title+'|'+presetBtn.getAttribute('aria-label')`), 'Search presets|Search presets');
  await js('presetBtn.click()');
  await wait(() => js(`presetPop.matches(':popover-open')`));
  assert.deepEqual(
    await js(
      `[presetPop.querySelector('.pp-empty').textContent,presetPop.querySelector('.pp-top').textContent,presetPop.querySelector('.pp-add').title,presetPop.querySelector('.pp-blank').title,presetPop.querySelector('.pp-blank').disabled,presetPop.querySelector('.pp-leave').disabled,presetBtn.querySelector('use').getAttribute('href')]`,
    ),
    [
      'No search presets yet. Set a search or filters, then save them here.',
      '',
      'Save the current search as a preset',
      'Clear the search and all filters and leave the search preset',
      false,
      true,
      '#i-list-search',
    ],
    'Icon-only head row; blank is available while filtering; no star icon',
  );
  await js(`presetPop.querySelector('.pp-add').click()`);
  await wait(() => js(`!!presetPop.querySelector('.pp-name input')`));
  await js(
    `(()=>{const f=presetPop.querySelector('.pp-name');f.querySelector('input').value='Marked';f.requestSubmit();})()`,
  );
  await wait(() => js(`presetBtn.title==='Search preset: Marked'`));
  assert.equal(JSON.parse(await js(`localStorage.getItem('mv2:shelfPresets')`))[0].name, 'Marked');
  assert.ok(await js(`presetBtn.classList.contains('on')`));
  assert.deepEqual(await row(), row0, 'An applied preset does not resize the toolbar');
  await shot('shelf-presets');
  await press('esc');
  await wait(() => js(`!presetPop.matches(':popover-open')`));
  assert.equal(await js('shelf.open'), true, 'Esc closes only the popover');
  await js(`clearBtn.click()`);
  await wait(async () => (await names()).length > 5);
  assert.equal(await js('presetBtn.title'), 'Search presets');
  assert.equal(await js('clearBtn.disabled'), true, 'Clear is disabled without filters');
  await js('presetBtn.click()');
  await js(`presetPop.querySelector('.pp-apply').click()`);
  await wait(async () => JSON.stringify(await names()) === '["B10","B35"]');
  assert.equal(await js('presetBtn.title'), 'Search preset: Marked');
  await js('presetBtn.click()');
  await js(`presetPop.querySelector('.pp-row [aria-label="Rename"]').click()`);
  await js(
    `(()=>{const f=presetPop.querySelector('.pp-name');f.querySelector('input').value='Favourites';f.requestSubmit();})()`,
  );
  await wait(() => js(`presetBtn.title==='Search preset: Favourites'`));
  // 退出预设：「保存为预设」右侧同一行；离开后条件不变（列表仍是筛选结果）、按钮不再高亮、菜单保持打开且没有打勾项、按钮置灰；
  // 再点选回到该预设。
  const leave = `presetPop.querySelector('.pp-top .pp-leave')`;
  assert.deepEqual(
    await js(`[${leave}.disabled,${leave}.textContent,${leave}.title,${leave}.getAttribute('aria-label')]`),
    [
      false,
      '',
      'Leave the search preset; the current search and filters stay',
      'Exit preset · Leave the search preset; the current search and filters stay',
    ],
  );
  const kept = JSON.stringify(await names());
  await js(`${leave}.click()`);
  assert.deepEqual(
    await js(
      `[presetBtn.title,presetBtn.classList.contains('on'),presetPop.matches(':popover-open'),presetPop.querySelectorAll('.pp-row.on').length,${leave}.disabled]`,
    ),
    ['Search presets', false, true, 0, true],
  );
  await delay(300);
  await shot('shelf-presets-left');
  assert.equal(JSON.stringify(await names()), kept, 'Leaving a search preset keeps the filters');
  await wait(
    () =>
      js(
        `(()=>{const f=JSON.parse(localStorage.getItem('mv2:shelfFilter'));return f.preset===null&&f.marked===true;})()`,
      ),
    'filters stored without the preset',
  );
  assert.deepEqual(await row(), row0, 'Leaving a preset does not resize the toolbar');
  await js(`presetPop.querySelector('.pp-apply').click()`);
  await wait(() => js(`presetBtn.title==='Search preset: Favourites'`));
  await js("presetPop.matches(':popover-open')&&presetPop.hidePopover()");
  await js('filterToggle.click();markedToggle.click()');
  await wait(async () => (await names()).length === 2 && (await js(`presetBtn.classList.contains('modified')`)));
  // 已修改：菜单里标出，可用当前条件更新（之后不再是已修改）。
  await js('presetBtn.click()');
  assert.ok((await js(`presetPop.querySelector('.pp-row.on small').textContent`)).startsWith('modified · '));
  await js(`presetPop.querySelector('.pp-row.on [aria-label="Update with the current search"]').click()`);
  assert.equal(
    await js(`presetBtn.classList.contains('modified')+'|'+presetBtn.title`),
    'false|Search preset: Favourites',
  );
  assert.equal(JSON.parse(await js(`localStorage.getItem('mv2:shelfPresets')`))[0].f.marked, false);
  // 空白预设：清空搜索与全部筛选条件并脱离当前预设，不确认，菜单保持打开；之后没有条件也没有当前预设，按钮置灰。
  const blank = `presetPop.querySelector('.pp-top .pp-blank')`;
  assert.equal(await js(`${blank}.disabled`), false);
  await js(`${blank}.click()`);
  await wait(async () => (await names()).length > 5, 'blank preset clears the filters');
  assert.deepEqual(
    await js(
      `[presetBtn.title,presetBtn.classList.contains('on'),presetPop.matches(':popover-open'),presetPop.querySelectorAll('.pp-row.on').length,${blank}.disabled,query.value,clearBtn.disabled]`,
    ),
    ['Search presets', false, true, 0, true, '', true],
  );
  assert.equal(
    await js(`presetPop.querySelector('.pp-row .pp-apply use').getAttribute('href')`),
    '#i-list-search',
    'Unselected presets use the search preset icon',
  );
  assert.equal(JSON.parse(await js(`localStorage.getItem('mv2:shelfPresets')`)).length, 1, 'The preset itself is kept');
  await shot('shelf-presets-blank');
  await js('presetPop.hidePopover()');
  await js('presetBtn.click()');
  await js(`presetPop.querySelector('.pp-row [aria-label="Delete preset"]').click()`);
  assert.equal(await js(`localStorage.getItem('mv2:shelfPresets')`), '[]');
  assert.equal(await js('presetBtn.title'), 'Search presets');
  await js('presetPop.hidePopover()');
  await js('filters.reset()');
  await wait(async () => (await names()).length > 5);
  // 7b. 「整理顺序」菜单：与预设同样的弹出层；各项点一次整理一次（没有打勾的当前项），方向键 + Enter 选择，Esc 只关闭菜单。
  assert.equal(await js('sortBtn.title'), 'Arrange books');
  await js('sortBtn.focus()');
  await press('enter');
  await wait(() => js(`sortPop.matches(':popover-open')`));
  await wait(() => js(`sortPop.contains(document.activeElement)`));
  assert.equal(
    await js(`document.activeElement.dataset.sort+'|'+sortPop.querySelectorAll('[aria-checked]').length`),
    'addedNew|0',
    'Focus lands on the first item; nothing is checked',
  );
  assert.deepEqual(await js(`[...sortPop.querySelectorAll('.sort-item')].map(b=>b.textContent)`), [
    'Date added · descending',
    'Date added · ascending',
    'Folder time · descending',
    'Folder time · ascending',
    'Name · ascending',
    'Name · descending',
  ]);
  await shot('shelf-sort-menu');
  await press('down');
  await press('enter');
  await wait(() => js(`!sortPop.matches(':popover-open')&&/ books arranged$/.test(notice.textContent)`));
  assert.equal(await js(`localStorage.getItem('mv2:shelfSort')`), null, 'Arranging stores no sort setting');
  assert.equal(await js('document.activeElement.id'), 'sortBtn');
  await press('enter');
  await wait(() => js(`sortPop.matches(':popover-open')`));
  await press('esc');
  await wait(() => js(`!sortPop.matches(':popover-open')`));
  assert.equal(await js('shelf.open'), true);
  await js(`notice.textContent='';sortBtn.click();sortPop.querySelector('[data-sort="nameAsc"]').click()`);
  await wait(() => js(`/ books arranged$/.test(notice.textContent)`));
  // 8. 标签联想：输入即列出匹配的已有标签，↓ + Enter 选用；输入为空时最近用过的排在最前。
  await js(`query.value='B20';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  await wait(async () => JSON.stringify(await names()) === '["B20"]');
  await js(`document.querySelector('#books .book [aria-label="Tags"]').click()`);
  await wait(() => js('tagEditor.open'));
  await js(`tagInput.value='XT';tagInput.dispatchEvent(new Event('input'))`);
  assert.equal(await js(`tagSuggest.querySelector('.sug .tag').textContent`), 'xtag');
  await js('tagInput.focus()');
  await press('down');
  assert.equal(await js(`tagSuggest.querySelector('[aria-selected=true] .tag').textContent`), 'xtag');
  await press('enter');
  await wait(async () => JSON.stringify((await records()).find((b) => b.title === 'B20').tags) === '["xtag"]');
  await js('tagEditor.close()');
  await js(`query.value='B21';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  await wait(async () => JSON.stringify(await names()) === '["B21"]');
  await js(`document.querySelector('#books .book [aria-label="Tags"]').click()`);
  await wait(() => js('tagEditor.open'));
  assert.deepEqual(
    await js(
      `[...tagSuggest.querySelectorAll('.sug')].slice(0,1).map(s=>[s.querySelector('.tag').textContent,s.querySelector('small').textContent])`,
    ),
    [['xtag', 'Recent']],
  );
  // 关闭后立刻（同一任务内）重新打开：异步派发的 close 事件晚于重新打开到达，编辑器仍要正常联想。
  await js(
    `(async()=>{const closed=new Promise(r=>tagEditor.addEventListener('close',r,{once:true}));tagEditor.close();document.querySelector('#books .book [aria-label="Tags"]').click();await closed;})()`,
  );
  assert.equal(await js('tagEditor.open'), true);
  await js(`tagInput.value='oth';tagInput.dispatchEvent(new Event('input'))`);
  assert.equal(
    await js(`tagSuggest.querySelector('.sug .tag').textContent`),
    'other',
    'Reopened editor still suggests after the late close event',
  );
  await js(`tagInput.value='';tagInput.dispatchEvent(new Event('input'))`);
  // 联想是输入行下方的一栏（在对话框里，不是浮层）：左右与输入行（输入框 + 「添加」）对齐、与输入框之间留出间距、
  // 完整落在对话框内；标签一行排多个。输入不同内容时输入框不动、对话框顶部不动，只随联想向下撑高。
  const geo = () =>
    js(`(()=>{const r=e=>e.getBoundingClientRect(),i=r(tagInput),a=r(tagForm.querySelector('button[type=submit]')),s=r(tagSuggest),d=r(tagEditor);
      return {pos:getComputedStyle(tagSuggest).position,side:!tagSuggest.hidden&&tagSuggest.children[0].offsetTop===tagSuggest.children[1].offsetTop,
        left:Math.abs(s.left-i.left)<1,right:Math.abs(s.right-a.right)<1,gap:s.top-i.bottom,inside:s.top>=d.top&&s.bottom<=d.bottom-8,
        input:[i.left,i.top,i.width,i.height].join(' '),dlg:[d.left,d.top,d.width].join(' '),h:d.height};})()`);
  await delay(300);
  const g0 = await geo();
  assert.deepEqual(
    [g0.pos, g0.side, g0.left, g0.right, g0.inside],
    ['static', true, true, true, true],
    'Suggestions sit below the input row, aligned with it, inside the dialog',
  );
  assert.ok(g0.gap >= 8 && g0.gap <= 14, 'Gap below the input: ' + g0.gap);
  for (const v of ['x', 'XT', 'zzzz', '']) {
    await js(`tagInput.value='${v}';tagInput.dispatchEvent(new Event('input'))`);
    await delay(200);
    const g = await geo();
    assert.equal(g.input, g0.input, 'Input stays put while typing ' + v);
    assert.equal(g.dlg, g0.dlg, 'Dialog top stays put while typing ' + v);
    if (v === 'zzzz') assert.ok(g.h < g0.h, 'The dialog shrinks without suggestions');
  }
  // 矮窗口：对话框不超出视口，联想面板在对话框里自己滚动。
  await cdp('Emulation.setDeviceMetricsOverride', { width: 800, height: 260, deviceScaleFactor: 1, mobile: false });
  await delay(300);
  assert.ok(
    await js(
      `(()=>{const d=tagEditor.getBoundingClientRect(),s=tagSuggest.getBoundingClientRect();return d.bottom<=innerHeight&&s.bottom<=d.bottom&&tagSuggest.clientHeight>20&&getComputedStyle(tagSuggest).overflowY==='auto';})()`,
    ),
    'Short window: the dialog fits and the suggestions scroll inside it',
  );
  await shot('tag-suggest-short');
  await cdp('Emulation.clearDeviceMetricsOverride');
  await delay(200);
  assert.equal(await js('tagSuggest.hidden'), false);
  await js('tagInput.focus()');
  await press('down');
  await press('right');
  assert.equal(
    await js(`tagSuggest.querySelector('[aria-selected=true] .tag').textContent`),
    'other',
    '→ moves to the next suggestion',
  );
  await shot('tag-suggest');
  await press('esc');
  assert.equal(
    await js('tagSuggest.hidden+"|"+tagEditor.open+"|"+tagInput.getAttribute("aria-expanded")'),
    'true|true|false',
    'First Esc closes the suggestions only',
  );
  await press('esc');
  await wait(() => js('!tagEditor.open'));
  await js('filters.reset()');
  // 搜索框：Esc 先清空关键词，再回到列表；再按 Esc 关闭书架。
  await js(`query.focus();query.value='zzz';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  await wait(async () => (await names()).length === 0);
  await press('esc');
  await wait(async () => (await names()).length > 5);
  assert.equal(await js('query.value+"|"+shelf.open'), '|true');
  await press('esc');
  assert.ok(await active(), 'Second Esc returns to the list');
  assert.equal(await js('shelf.open'), true);
  // 9. 存储占用达到 85% 时在书架页提示。
  assert.equal(await js('storageWarn.hidden'), false);
  assert.ok((await js('storageWarn.textContent')).includes('90%'));
  // 10. 布局：筛选面板展开时书籍列表仍占大部分高度；约 500px 宽时工具条不溢出。
  await js('filterToggle.click()');
  assert.ok(await js('books.clientHeight>innerHeight*.55'), 'List keeps most of the height');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 500, height: 800, deviceScaleFactor: 1, mobile: false });
  await delay(300);
  assert.ok(
    await js('filters.scrollWidth<=filters.clientWidth+1&&shelf.scrollWidth<=shelf.clientWidth+1'),
    'No horizontal overflow at 500px',
  );
  assert.ok(
    await js('books.clientHeight>innerHeight*.45'),
    'List keeps enough height at 500px: ' + (await js('books.clientHeight')),
  );
  assert.ok(
    await js(
      `[...filters.querySelectorAll('button,input,select')].filter(e=>e.offsetParent).every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=-1;})`,
    ),
    'Controls stay inside the window',
  );
  await shot('shelf-narrow');
  // 再点已激活的列表页签：关闭书架，回到阅读界面。
  await js(`document.querySelector('[data-view="shelf"][aria-selected="true"]').click()`);
  await wait(() => js('!shelf.open'));
  // 11. 旧数据或损坏的偏好值不报错、不白屏。
  await cdp('Emulation.clearDeviceMetricsOverride');
  await js(
    `localStorage.setItem('mv2:shelfFilter','{"q":5,"tags":"x","min":"-3","max":"abc","preset":"nope"}');localStorage.setItem('mv2:shelfPresets','{"a":1}');localStorage.setItem('mv2:shelfDisplay','"weird"');localStorage.setItem('mv2:recentTags','7');`,
  );
  await js(
    `import('./src/core/store.mjs').then(async({library})=>{const all=await library('getAll');all[0].tags='bad';all[0].bookmarks=null;await library('put',all[0]);})`,
  );
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='B35'`));
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'));
  await wait(async () => (await names()).length > 5);
  assert.equal(await js('layoutBtn.dataset.mode+"|"+query.value+"|"+filterBadge.textContent'), 'fill||');
  assert.deepEqual(errors, []);
  console.log(
    'PASS: focus on current book, virtualized list in the three display modes (fill, masonry, whole image; persistence), arrow keys, hover = focus, incremental delete / move, bookmark count, has-bookmarks filter, navigation scope, filter persistence across views and reloads, search presets (exit preset), tag suggestions (panel below the input row), storage warning, compact layout, legacy / corrupt preferences',
  );
} finally {
  if (ws?.readyState === 1) {
    ws.send(JSON.stringify({ id: ++id, method: 'Browser.close' }));
    ws.close();
  }
  server.close();
  for (let i = 0; i < 30 && chrome.exitCode === null; i++) await delay(100);
  if (chrome.exitCode === null) chrome.kill();
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
}
