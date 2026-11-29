// 书签列表里的折叠块与图片区段的排序规则（端到端，独立临时配置 + OPFS 里现场生成的测试图，不读用户的书库或浏览器配置）：
// 开着图片区段时，所在页被折叠的书签在书架书签栏、书签面板、全屏书架书签里合成一个折叠块（独占一行的矮横条，全屏带「已折叠」字样），
// 点击跳到这一串的第一个书签，F 逐个跳时跳过被折叠的书签，关掉区段即恢复逐个显示；
// 不是文件名正序时图片区段暂不生效：「添加区段书签」变暗但可悬停 / 点击（提示原因），长按 Shift+F 只提示，排序对话框标出限制，切换排序与打开书时提醒。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'markfolds', media: true, lang: 'en-US', size: '1000,800' },
  async ({ js, wait, delay, key, cdp, shot }) => {
    await js(`localStorage.setItem('mv2:focusMode','false');`);
    await cdp('Page.reload');
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Folds',{create:true});
    for(let i=0;i<10;i++)await mvMedia.write(dir,String(i).padStart(2,'0')+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="hsl('+i*37+',50%,40%)"/></svg>'],{type:'image/svg+xml'}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(
      () => js(`bookTitle.textContent==='Folds'&&!!document.querySelector('#reader [data-name="01.svg"] img')`),
      'the book',
    );
    // 区段 s：00.svg 到 01.svg；d 在区段内；a、b、c 在区段外（图片区段开着时被折叠）。
    await js(`import('./src/core/store.mjs').then(async({library})=>{const b=(await library('getAll')).find(b=>b.title==='Folds');
    b.bookmarks=[{id:'s',name:'00.svg',f:.2,at:1,end:{name:'01.svg',f:.8,at:2}},{id:'d',name:'01.svg',f:.5,at:3},
      {id:'a',name:'04.svg',f:.5,at:4},{id:'b',name:'05.svg',f:.5,at:5},{id:'c',name:'08.svg',f:.5,at:6}];
    await library('put',b);localStorage.setItem('mv2:last',JSON.stringify(b.id));localStorage.setItem('mv2:shelfmarks','true');})`);
    await cdp('Page.reload');
    await wait(
      () => js(`bookTitle.textContent==='Folds'&&document.querySelectorAll('#shelfmarks .bm-item').length===6`),
      'the dock',
    );
    const text = () => js(`document.getElementById('notice').textContent`);
    const said = async (msg) => {
      await wait(async () => (await text()) === msg, 'notice ' + msg);
      await js('notice.textContent=""');
    };
    const layoutOf = (root) =>
      js(`[...document.querySelectorAll('${root} :is(.bm-item,.bm-fold)')].map(e=>{const r=e.getBoundingClientRect();return [e,Math.round((r.top+r.bottom)/40),r.left+r.right];}).sort((p,q)=>p[1]-q[1]||p[2]-q[2]).map(a=>a[0])
        .map(e=>e.classList.contains('bm-fold')?'fold:'+e.dataset.fold+':'+e.dataset.id:e.dataset.id+('end' in e.dataset?'/end':''))`);

    // ==== 1. 打开图片区段：折叠块 ====
    await js('mvCtx.transport.setSectionsImage(true)');
    await wait(() => js(`!!document.querySelector('#shelfmarks .bm-fold')`), 'a fold tile in the dock');
    assert.deepEqual(
      await layoutOf('#shelfmarks'),
      ['s', 'd', 's/end', 'fold:3:a'],
      'Dock: the folded run is one tile',
    );
    const tile =
      await js(`(()=>{const f=document.querySelector('#shelfmarks .bm-fold'),g=f.closest('.sm-book').getBoundingClientRect(),r=f.getBoundingClientRect(),
      i=document.querySelector('#shelfmarks .bm-item').getBoundingClientRect();return {label:f.getAttribute('aria-label'),title:f.title,h:r.height,w:r.width,gw:g.width,ih:i.height};})()`);
    assert.equal(tile.label, '3 bookmarks folded');
    assert.equal(tile.title, '3 bookmarks folded');
    assert.ok(Math.abs(tile.h - 64) < 1 && tile.h < tile.ih, 'A short band: ' + JSON.stringify(tile));
    assert.ok(Math.abs(tile.w - tile.gw) < 1, 'The band spans the group: ' + JSON.stringify(tile));
    await js(`document.querySelector('#shelfmarks .bm-fold').scrollIntoView({block:'center'})`);
    await delay(200);
    await shot('markfolds-dock');
    // F：只在没被折叠的书签之间跳。
    await js('mvCtx.view.jump({i:0,f:0})');
    await delay(200);
    await key('f');
    await wait(async () => /^Bookmark \d \/ 2$/.test(await text()), 'F skips folded bookmarks');
    // 书签面板：同样合成折叠块。
    const r = await js('(r=>({x:r.left+r.width/2,y:r.top+r.height/2}))(reader.getBoundingClientRect())');
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'right', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'right', clickCount: 1 });
    await wait(() => js('!document.querySelector(".bm-panel").hidden'), 'the panel');
    await delay(200);
    assert.deepEqual(await layoutOf('.bm-panel'), ['s', 'd', 's/end', 'fold:3:a'], 'Panel: the folded run is one tile');
    await shot('markfolds-panel');
    // 点击折叠块：跳到这一串的第一个书签（落在折叠行上），面板关闭。
    const before = await js('mvCtx.view.top');
    await js(`document.querySelector('.bm-panel .bm-fold').click()`);
    await wait(() => js('document.querySelector(".bm-panel").hidden'), 'panel closed');
    await wait(async () => (await js('mvCtx.view.top')) !== before, 'jumped to the fold row');
    // 全屏书架书签：带「已折叠」字样的折叠块。
    await js('mvCtx.overview.shelfmarks.open()');
    await wait(() => js(`!!document.querySelector('#shelfOverview .ov-fold')`), 'fold tile in full screen');
    const ov = await js(`(()=>{const f=document.querySelector('#shelfOverview .ov-fold'),s=f.closest('.ov-sec');
      return {n:document.querySelectorAll('#shelfOverview .ov-mark').length,label:f.getAttribute('aria-label'),h:f.offsetHeight,full:Math.abs(f.offsetWidth-s.clientWidth)<1,text:f.textContent,sel:f.classList.contains('sel')};})()`);
    assert.equal(ov.n, 3, 'Three bookmarks outside the fold');
    assert.equal(ov.label, '3 bookmarks folded');
    assert.ok(Math.abs(ov.h - 92) < 1 && ov.full, 'Full-width band: ' + JSON.stringify(ov));
    assert.ok(/Folded/.test(ov.text), 'Full screen shows the caption: ' + ov.text);
    assert.equal(ov.sel, true, 'Opens on the fold tile holding the nearest bookmark');
    await shot('markfolds-overview');
    await js('mvCtx.overview.shelfmarks.close()');
    await wait(() => js('!document.querySelector("#shelfOverview").open'), 'closed');
    // 关掉图片区段：恢复逐个显示。
    await js('mvCtx.transport.setSectionsImage(false)');
    await wait(async () => (await layoutOf('#shelfmarks')).join() === 's,d,s/end,a,b,c', 'no folds without the rule');

    // ==== 2. 图片区段只在文件名正序下生效 ====
    const sortBy = async (mode) => {
      await js(`document.querySelector('#bar [data-act="sort"]').click()`);
      await wait(() => js('sortOptions.open'));
      await js(
        `sortScope.value='folder';sortScope.dispatchEvent(new Event('change'));sortOptions.querySelector('[data-mode="${mode}"]').click()`,
      );
    };
    // 排序对话框：文件名正序以外的选项带限制图标，底部一行说明。
    await js(`document.querySelector('#bar [data-act="sort"]').click()`);
    await wait(() => js('sortOptions.open'));
    assert.deepEqual(
      await js(
        `['nameAsc','nameDesc','timeAsc','timeDesc','shuffle'].map(m=>{const l=sortOptions.querySelector('[data-mode="'+m+'"] .sort-limit');return !!l&&!l.hidden&&l.title;})`,
      ),
      [false, ...Array(4).fill('Image section bookmarks and image fold mode are unavailable in this order')],
    );
    assert.equal(
      await js(`sortOptions.querySelector('[data-mode="default"] .sort-limit').hidden`),
      true,
      'Follow default (name ascending) has no limit icon',
    );
    assert.match(await js(`sortOptions.querySelector('.sort-note').textContent`), /only work when sorted by/);
    await shot('markfolds-sort');
    await js('sortOptions.close()');
    const hint =
      'Sorted by “Filename · descending”: image section bookmarks and image fold mode only work when sorted by “Filename · ascending”';
    await sortBy('nameDesc');
    await said('Sorted by “Filename · descending”: image section bookmarks and image fold mode are unavailable');
    await wait(() => js(`!document.querySelector('#shelfmarks .bm-item.sec-start')`), 'the image section is inactive');
    assert.equal(await js('mvCtx.marks.sectionable(mvCtx.current)'), false);
    assert.equal(await js('mvCtx.marks.sectionHint(mvCtx.current)'), hint);
    assert.equal(
      await js(
        `import('./src/core/store.mjs').then(async({library})=>(await library('getAll')).find(b=>b.title==='Folds').bookmarks[0].end.name)`,
      ),
      '01.svg',
      'The section bookmark is kept',
    );
    // 书签面板的「添加区段书签」：变暗但不是 disabled，提示写原因，点击提示同一句、不弹「选择起点」。
    await js('reader.focus()');
    await js('mvCtx.view.jump({i:5,f:0.5})');
    await delay(200);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'right', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'right', clickCount: 1 });
    await wait(() => js('!document.querySelector(".bm-panel").hidden'), 'the panel');
    await wait(() => js(`getComputedStyle(document.querySelector('.bm-panel .bm-sec')).opacity==='0.45'`), 'dimmed');
    await shot('markfolds-panel-nosec');
    assert.deepEqual(
      await js(
        `(b=>[b.disabled,b.getAttribute('aria-disabled'),b.title,getComputedStyle(b).opacity])(document.querySelector('.bm-panel .bm-sec'))`,
      ),
      [false, 'true', hint, '0.45'],
    );
    await js(`document.querySelector('.bm-panel .bm-sec').click()`);
    await said(hint);
    assert.equal(await js(`!!document.querySelector('.start-pick')?.open`), false, 'No start picker');
    await key('Escape');
    // 文件栏的「添加区段书签」（当前文件是图片）：同样变暗而不是 disabled，提示写原因，点击只提示同一句。
    await js('reader.focus()');
    await key('t');
    const fbSec = `filebar.querySelector('[data-slot="section"]')`;
    await wait(() => js(`!controlbar.hidden&&${fbSec}.getAttribute('aria-disabled')==='true'`), 'file bar: dimmed');
    assert.deepEqual(await js(`(b=>[b.disabled,b.title,b.querySelector('use').getAttribute('href')])(${fbSec})`), [
      false,
      hint,
      '#i-bm-section',
    ]);
    await js(`${fbSec}.click()`);
    await said(hint);
    assert.equal(await js(`!!document.querySelector('.start-pick')?.open`), false, 'No start picker from the file bar');
    await js('reader.focus()');
    await key('t');
    await wait(() => js('controlbar.hidden'), 'control bar hidden');
    // 长按 Shift+F：只提示原因，不添加，松开也不跳转。
    const marksBefore = await js(
      `import('./src/core/store.mjs').then(async({library})=>JSON.stringify((await library('getAll')).find(b=>b.title==='Folds').bookmarks))`,
    );
    const p = { key: 'F', code: 'KeyF', modifiers: 8 };
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...p, text: 'F' });
    await said(hint);
    await delay(600);
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
    await delay(200);
    assert.equal(await js(`!!document.querySelector('.start-pick')?.open`), false);
    assert.equal(
      await js(
        `import('./src/core/store.mjs').then(async({library})=>JSON.stringify((await library('getAll')).find(b=>b.title==='Folds').bookmarks))`,
      ),
      marksBefore,
    );
    assert.equal(await text(), '', 'Releasing does not jump');
    // 打开这本书（非文件名正序、有图片区段书签）：提醒一次。
    await cdp('Page.reload');
    await wait(() => js(`bookTitle.textContent==='Folds'`), 'reloaded');
    await said('Sorted by “Filename · descending”: image section bookmarks and image fold mode are unavailable');
    // 切回文件名正序：不提醒，区段恢复。
    await sortBy('nameAsc');
    await wait(() => js(`!!document.querySelector('#shelfmarks .bm-item.sec-start')`), 'the section is back');
    await delay(200);
    assert.ok(!/unavailable/.test(await text()), 'No reminder when going back to name order');
    assert.equal(await js('mvCtx.marks.sectionHint(mvCtx.current)'), '');
    return 'fold tiles in the shelf bookmark dock, bookmark panel and full-screen shelf bookmarks (short full-width band, caption in full screen, click jumps), F skips folded bookmarks, image sections only in name order (inactive otherwise, dimmed add-section button with the reason on hover and click, hold Shift+F only explains, limit icons and note in the sort dialog, reminders on switching sort and opening the book)';
  },
);
