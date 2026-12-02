// 书签列表里的折叠块（端到端，独立临时配置 + OPFS 里现场生成的测试图和音频，不读用户的书库或浏览器配置）：
// 滚动模式（图片模式 / 影音模式）把一部分页折叠起来后，所在页被折叠的书签在书架书签栏、书签面板、全屏书架书签里合成一个折叠块——
// 一格，与普通书签格子同样大小（不是横条），点击跳到这一串的第一个书签；F 逐个跳时跳过被折叠的书签，回到混合模式即恢复逐个显示。
// 影音模式下书架书签栏也有折叠块（图片书签被折叠）。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'markfolds', media: true, lang: 'en-US', size: '1000,800' },
  async ({ js, wait, delay, key, cdp, shot }) => {
    await js(`localStorage.setItem('mv2:focusMode','false');`);
    await cdp('Page.reload');
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    // 00 01 图 | 02 03 音频 | 04 图 | 05 音频 | 06 图
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Folds',{create:true});
    for(const i of [0,1,4,6])await mvMedia.write(dir,String(i).padStart(2,'0')+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="hsl('+i*37+',50%,40%)"/></svg>'],{type:'image/svg+xml'}));
    for(const i of [2,3,5])await mvMedia.write(dir,String(i).padStart(2,'0')+'.wav',mvMedia.wav({seconds:3,freq:300+i*50}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(
      () => js(`bookTitle.textContent==='Folds'&&!!document.querySelector('#reader [data-name="01.svg"] img')`),
      'the book',
    );
    // 图片书签 a d f（00、04、06），音频书签 b c e（02、03、05）。
    await js(`import('./src/core/store.ts').then(async({storage})=>{const b=(await storage().books.getAll()).find(b=>b.title==='Folds');
    b.bookmarks=[{id:'a',page:'00.svg',f:.5,created:1},{id:'b',page:'02.wav',t:1,created:2},{id:'c',page:'03.wav',t:1,created:3},
      {id:'d',page:'04.svg',f:.5,created:4},{id:'e',page:'05.wav',t:1,created:5},{id:'f',page:'06.svg',f:.5,created:6}];
    await storage().books.put(b);localStorage.setItem('mv2:last',JSON.stringify(b.id));localStorage.setItem('mv2:shelfmarks','true');})`);
    await cdp('Page.reload');
    await wait(
      () => js(`bookTitle.textContent==='Folds'&&document.querySelectorAll('#shelfmarks .bm-item').length===6`),
      'the dock',
    );
    const text = () => js(`document.getElementById('notice').textContent`);
    const layoutOf = (root) =>
      js(`[...document.querySelectorAll('${root} :is(.bm-item,.bm-fold)')].map(e=>{const r=e.getBoundingClientRect();return [e,Math.round(r.top/20),r.left+r.right];}).sort((p,q)=>p[1]-q[1]||p[2]-q[2]).map(a=>a[0])
        .map(e=>e.classList.contains('bm-fold')?'fold:'+e.dataset.fold+':'+e.dataset.id:e.dataset.id)`);
    // 折叠块与普通书签格子同样大小：一格。
    const sizes = (root) =>
      js(`(()=>{const q=s=>[...document.querySelectorAll('${root} '+s)].map(e=>e.offsetWidth+'x'+e.offsetHeight); // 当前书签略缩小（transform），量布局尺寸
        return {fold:q('.bm-fold'),item:q('.bm-item')};})()`);

    // ==== 1. 混合模式：不折叠 ====
    assert.deepEqual(await layoutOf('#shelfmarks'), ['a', 'b', 'c', 'd', 'e', 'f']);
    assert.equal(await js(`document.querySelectorAll('#shelfmarks .bm-fold').length`), 0);

    // ==== 2. 图片模式：音频被折叠，它们的书签合成折叠块 ====
    await js(`mvCtx.transport.setMode('comic')`);
    await wait(() => js(`!!document.querySelector('#shelfmarks .bm-fold')`), 'a fold tile in the dock');
    assert.deepEqual(
      await layoutOf('#shelfmarks'),
      ['a', 'fold:2:b', 'd', 'fold:1:e', 'f'],
      'Dock: each folded run is one tile',
    );
    const dock = await sizes('#shelfmarks');
    assert.equal(
      new Set([...dock.fold, ...dock.item]).size,
      1,
      'A fold tile is a cell of the same size: ' + JSON.stringify(dock),
    );
    const tile = await js(
      `(f=>({label:f.getAttribute('aria-label'),title:f.querySelector('.fold-tile').title,cells:f.querySelectorAll('.fold-cell').length,count:f.querySelector('.fold-count').textContent,band:!!f.closest('.bm-band')}))(document.querySelector('#shelfmarks .bm-fold'))`,
    );
    assert.deepEqual(tile, {
      label: '2 bookmarks folded',
      title: '2 bookmarks folded',
      cells: 2,
      count: '×2',
      band: false,
    });
    await shot('markfolds-dock');
    // F：只在没被折叠的书签之间跳。
    await js('mvCtx.view.jump({i:0,f:0})');
    await delay(300);
    await key('f');
    await wait(async () => /^Bookmark \d \/ 3$/.test(await text()), 'F skips folded bookmarks: ' + (await text()));
    // 书签面板：同样合成折叠块，一格。
    const r = await js('(r=>({x:r.left+r.width/2,y:r.top+r.height/2}))(reader.getBoundingClientRect())');
    const menu = async () => {
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'right', clickCount: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'right', clickCount: 1 });
      await wait(() => js('!document.querySelector(".bm-panel").hidden'), 'the panel');
      await delay(250);
    };
    await menu();
    assert.deepEqual(
      await layoutOf('.bm-panel'),
      ['a', 'fold:2:b', 'd', 'fold:1:e', 'f'],
      'Panel: the folded run is one tile',
    );
    const pan = await sizes('.bm-panel');
    assert.equal(new Set([...pan.fold, ...pan.item]).size, 1, 'Same size in the panel: ' + JSON.stringify(pan));
    assert.equal(
      await js(`document.querySelector('.bm-head .count').textContent`),
      '6',
      'The count is of bookmarks, not tiles',
    );
    await shot('markfolds-panel');
    // 点击折叠块：跳到这一串的第一个书签（落在折叠行上），面板关闭。
    const before = await js('mvCtx.view.top');
    await js(`document.querySelector('.bm-panel .bm-fold').click()`);
    await wait(() => js('document.querySelector(".bm-panel").hidden'), 'panel closed');
    await wait(async () => (await js('mvCtx.view.top')) !== before, 'jumped to the fold row');
    // 全屏书架书签：折叠块同样一格，无「已折叠」字样的横条。
    await js('mvCtx.overview.shelfmarks.open()');
    await wait(() => js(`!!document.querySelector('#shelfOverview .ov-fold')`), 'fold tile in full screen');
    const ov =
      await js(`(()=>{const q=s=>[...document.querySelectorAll('#shelfOverview '+s)].map(e=>e.offsetWidth+'x'+e.offsetHeight);
      const f=document.querySelector('#shelfOverview .ov-fold');return {folds:document.querySelectorAll('#shelfOverview .ov-fold').length,marks:document.querySelectorAll('#shelfOverview .ov-mark').length,
      sizes:[...new Set([...q('.ov-fold'),...q('.ov-mark')])],label:f.getAttribute('aria-label'),caption:!!f.querySelector('.fold-caption')};})()`);
    assert.equal(ov.folds, 2);
    assert.equal(ov.marks, 3, 'Three bookmarks outside the folds');
    assert.equal(ov.label, '2 bookmarks folded');
    assert.equal(ov.sizes.length, 1, 'Fold tiles are cells of the same size as bookmarks: ' + ov.sizes);
    assert.equal(ov.caption, false);
    await shot('markfolds-overview');
    await js('mvCtx.overview.shelfmarks.close()');
    await wait(() => js('!document.querySelector("#shelfOverview").open'), 'closed');

    // ==== 3. 影音模式：图片被折叠，书架书签栏同样有折叠块（图片书签各自成块，隔着的媒体书签不并入） ====
    await js(`mvCtx.transport.setMode('media')`);
    await wait(
      () => js(`document.querySelectorAll('#shelfmarks .bm-fold').length===3`),
      'fold tiles in the dock in media mode',
    );
    assert.deepEqual(
      await layoutOf('#shelfmarks'),
      ['fold:1:a', 'b', 'c', 'fold:1:d', 'e', 'fold:1:f'],
      'Dock in media mode: image bookmarks are folded',
    );
    const media = await sizes('#shelfmarks');
    assert.equal(new Set([...media.fold, ...media.item]).size, 1, 'Same size: ' + JSON.stringify(media));
    await shot('markfolds-dock-media');
    await js('reader.focus()');
    await menu();
    assert.deepEqual(
      await layoutOf('.bm-panel'),
      ['fold:1:a', 'b', 'c', 'fold:1:d', 'e', 'fold:1:f'],
      'Panel in media mode',
    );
    await js('document.querySelector(".bm-panel .bm-top .bm-add")?.blur?.();');
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await wait(() => js('document.querySelector(".bm-panel").hidden'), 'panel closed');

    // ==== 4. 回到混合模式：恢复逐个显示 ====
    await js(`mvCtx.transport.setMode('mixed')`);
    await wait(async () => (await layoutOf('#shelfmarks')).join() === 'a,b,c,d,e,f', 'no folds in mixed mode');
    // ==== 5. 现状待查：影音模式下重新打开时，书架书签栏一开始就有折叠块（不是等到下一次模式变化）；书架书签栏收起期间换了模式，再展开时也有 ====
    await js(`mvCtx.transport.setMode('media')`);
    await wait(() => js(`document.querySelectorAll('#shelfmarks .bm-fold').length===3`), 'folds before reload');
    await cdp('Page.reload');
    await wait(
      () =>
        js(
          `bookTitle.textContent==='Folds'&&mvCtx.transport.mode==='media'&&document.querySelectorAll('#shelfmarks .bm-item').length===3`,
        ),
      'the dock after reload in media mode',
    );
    assert.equal(
      await js(`document.querySelectorAll('#shelfmarks .bm-fold').length`),
      3,
      'Folds present right after a reload in media mode',
    );
    await js(`mvCtx.transport.setMode('mixed')`);
    await wait(
      () =>
        js(
          `document.querySelectorAll('#shelfmarks .bm-fold').length===0&&document.querySelectorAll('#shelfmarks .bm-item').length===6`,
        ),
      'mixed again',
    );
    await js(`localStorage.setItem('mv2:shelfmarks','false')`);
    await cdp('Page.reload');
    await wait(() => js(`bookTitle.textContent==='Folds'`), 'reloaded with the dock off');
    await js(`mvCtx.transport.setMode('media')`);
    await delay(300);
    await js(`localStorage.setItem('mv2:shelfmarks','true')`);
    await cdp('Page.reload');
    await wait(
      () => js(`bookTitle.textContent==='Folds'&&document.querySelectorAll('#shelfmarks .bm-item').length===3`),
      'the dock opened in media mode',
    );
    assert.equal(await js(`document.querySelectorAll('#shelfmarks .bm-fold').length`), 3);
    return 'fold tiles (one cell, same size as a bookmark) in the shelf bookmark dock, bookmark panel and full-screen shelf bookmarks in image mode and media mode (the dock also folds in media mode), click jumps, F skips folded bookmarks, mixed mode shows them one by one';
  },
);
