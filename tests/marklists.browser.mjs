// 书签很多时的三个列表（端到端，独立临时配置 + OPFS 里现场生成的测试图，不读用户的书库或浏览器配置）：
// 书签面板（一本书 2000 个书签）、书架书签栏与全屏书架书签（另有 200 本书各 10 个书签）都只为可见范围建格子：
// 节点数、读缩略图（ctx.getThumb）有上限，列表总高与真实一致、滚到末尾看得到最后一项，定位落在最近书签上，切书只改高亮，
// 全屏书架书签的搜索结果正确、键盘到末尾；面板关闭后释放格子。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'marklists', media: true, lang: 'en-US', size: '1000,800' },
  async ({ js, wait, delay, key, cdp, click }) => {
    await js(`localStorage.setItem('mv2:focusMode','false');`);
    await cdp('Page.reload');
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Big',{create:true});
    for(let i=0;i<20;i++)await mvMedia.write(dir,String(i).padStart(2,'0')+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="hsl('+i*37+',50%,40%)"/></svg>'],{type:'image/svg+xml'}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(
      () => js(`bookTitle.textContent==='Big'&&!!document.querySelector('#reader [data-name="01.svg"] img')`),
      'the book',
    );
    // 本书 2000 个书签（每页 100 个，m<页>_<序号>，页内位置 (序号 + 0.5) / 100）；另 200 本书（B000…B199）各 10 个。
    await js(`import('./src/core/store.ts').then(async({storage})=>{const b=(await storage().books.getAll()).find(b=>b.title==='Big');
    b.bookmarks=[];for(let p=0;p<20;p++)for(let j=0;j<100;j++)b.bookmarks.push({id:'m'+p+'_'+j,page:b.pages[p].name,f:(j+0.5)/100,created:p*100+j});
    const recs=[storage().books.put(b)];
    for(let i=0;i<200;i++){const id='bk'+i,title='B'+String(i).padStart(3,'0');
      recs.push(storage().books.put({...structuredClone(b),id,title,name:null,added:i,sources:b.sources.map(s=>({...s,title})),
        bookmarks:Array.from({length:10},(_,k)=>({id:id+'m'+k,page:b.pages[k*2].name,f:0.5,created:k}))}));}
    await Promise.all(recs);localStorage.setItem('mv2:last',JSON.stringify(b.id));localStorage.setItem('mv2:shelfView','"all"');})`);
    await cdp('Page.reload');
    await wait(() => js(`bookTitle.textContent==='Big'&&!!document.querySelector('#reader .page img')`), 'reload');
    await js(`window.thumbCalls=0;{const g=mvCtx.getThumb;mvCtx.getThumb=k=>(window.thumbCalls++,g(k));}
    window.frames2=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(r,0))));
    window.inside=(el,box)=>{const r=el.getBoundingClientRect(),b=box.getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.bottom+1;};`);
    // 阅读位置：第 10 页中间，最近书签是 m9_49。
    await js('mvCtx.view.jump({i:9,f:0.5})');
    await delay(300);

    // ==== 1. 书签面板：2000 个书签只建可见附近的格子，滚到末尾看得到最后一项，关闭即释放 ====
    const r = await js('(r=>({x:r.left+r.width/2,y:r.top+r.height/2}))(reader.getBoundingClientRect())');
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'right', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'right', clickCount: 1 });
    await wait(() => js('!document.querySelector(".bm-panel").hidden'), 'the panel');
    await js('frames2()');
    const panel =
      await js(`(()=>{const g=document.querySelector('.bm-panel .bm-grid'),items=g.querySelectorAll('.bm-item'),a=g.querySelector('.bm-item.is-cur'),
    c=g.querySelector('.bm-cells');
    return {n:items.length,count:document.querySelector('.bm-head .count').textContent,active:a?.dataset.id,actives:g.querySelectorAll('.bm-item.is-cur').length,
      h:c.offsetHeight,rowH:parseFloat(getComputedStyle(items[0].querySelector('.bm-thumb')).height),gap:parseFloat(getComputedStyle(items[4]).top)-parseFloat(getComputedStyle(items[0]).top)-parseFloat(getComputedStyle(items[0].querySelector('.bm-thumb')).height),calls:thumbCalls,nodes:document.querySelector('.bm-panel').getElementsByTagName('*').length};})()`);
    assert.equal(panel.count, '2000');
    assert.ok(panel.n > 8 && panel.n < 200, 'Only nearby items are built: ' + panel.n);
    assert.ok(panel.nodes < 2000, 'Panel nodes are bounded: ' + panel.nodes);
    assert.ok(panel.calls < 200, 'Thumbnails read only for built items: ' + panel.calls);
    assert.equal(panel.actives, 1);
    assert.equal(panel.active, 'm9_49', 'The nearest bookmark is marked');
    assert.ok(
      Math.abs(panel.h - (667 * panel.rowH + 666 * panel.gap)) < 2,
      'List height as for all 667 rows (3 columns): ' + JSON.stringify(panel),
    );
    await js(`(g=>g.scrollTop=g.scrollHeight)(document.querySelector('.bm-panel .bm-grid'))`);
    await js('frames2()');
    assert.deepEqual(
      await js(
        `(()=>{const g=document.querySelector('.bm-panel .bm-grid'),l=[...g.querySelectorAll('.bm-item')].at(-1);return [l.dataset.id,inside(l,g),g.querySelectorAll('.bm-item').length<200];})()`,
      ),
      ['m19_99', true, true],
      'The last bookmark shows at the end',
    );
    await key('Escape');
    await wait(() => js('document.querySelector(".bm-panel").hidden'), 'panel closed');
    await wait(() => js(`document.querySelectorAll('.bm-panel .bm-item').length===0`), 'closing releases the items');

    // ==== 2. 书架书签栏：4000 个书签，节点与读缩略图有上限，定位到最近书签，切书只改高亮，滚到末尾看得到最后一组 ====
    await js('thumbCalls=0');
    await js(`document.querySelector('#bar [data-act="shelfmarks"]').click()`);
    await wait(() => js(`!!document.querySelector('#shelfmarks .bm-item.is-cur')`), 'the dock');
    await js('frames2()');
    const list = `document.querySelector('#shelfmarks .sm-list')`;
    const dock =
      await js(`(()=>{const l=${list},a=l.querySelector('.bm-item.is-cur');return {n:l.querySelectorAll('.bm-item').length,groups:l.querySelectorAll('.sm-book').length,
    count:document.querySelector('#shelfmarks .sm-head .count').textContent,active:a.dataset.id,current:a.closest('.sm-book').classList.contains('current'),
    seen:inside(a,l),calls:thumbCalls,nodes:document.getElementById('shelfmarks').getElementsByTagName('*').length};})()`);
    assert.equal(dock.count, '4000');
    assert.ok(dock.n < 300 && dock.groups < 60, 'Only nearby groups and items are built: ' + JSON.stringify(dock));
    assert.ok(dock.nodes < 3000, 'Dock nodes are bounded: ' + dock.nodes);
    assert.ok(dock.calls < 300, 'Thumbnails read only for built items: ' + dock.calls);
    assert.deepEqual([dock.active, dock.current, dock.seen], ['m9_49', true, true], 'Located on the nearest bookmark');
    // 阅读滚动：高亮跟随，不重建也不滚动列表（新的当前标记本来就完整可见时）。格子高（不窄于 106px），先让前一格完整可见。
    await js(
      `(()=>{const l=${list},p=l.querySelector('.bm-item.is-cur').previousElementSibling;l.scrollTop+=Math.floor(p.getBoundingClientRect().top-l.getBoundingClientRect().top)-4;})()`,
    );
    await js('frames2()');
    await js(
      `window.keepNode=document.querySelector('#shelfmarks .bm-item.is-cur').previousElementSibling;window.top0=${list}.scrollTop`,
    );
    await js('mvCtx.view.jump({i:9,f:0.49})');
    await wait(
      () => js(`document.querySelector('#shelfmarks .bm-item.is-cur')?.dataset.id==='m9_48'`),
      'the mark follows reading',
    );
    assert.equal(await js(`keepNode.isConnected&&${list}.scrollTop===top0`), true, 'Items kept, list not scrolled');
    // 切书：高亮移到新书，已建的格子保留，节点数不变量级。
    await js(`document.querySelector('#controlbar [data-act="next"]').click()`);
    await wait(() => js(`bookTitle.textContent!=='Big'`), 'next book');
    await js('frames2()');
    const moved =
      await js(`(()=>{const l=${list},a=l.querySelector('.bm-item.is-cur');return {title:bookTitle.textContent,group:a?.closest('.sm-book').getAttribute('aria-label'),
    current:l.querySelector('.sm-book.current')?.getAttribute('aria-label'),n:l.querySelectorAll('.bm-item').length,
    seen:a?inside(a,l):(r=>r.top<l.getBoundingClientRect().bottom&&r.bottom>l.getBoundingClientRect().top)(l.querySelector('.sm-book.current').getBoundingClientRect())};})()`);
    assert.equal(moved.current, moved.title, 'The current group follows');
    assert.ok(moved.n < 300, 'Still bounded after switching: ' + moved.n);
    // 这本书的阅读位置在它第一个书签之前、它又排在列表最前：没有最近书签，列表定位到这本书的一组。
    assert.ok(moved.seen, 'The marked bookmark (or the current group) is in view: ' + JSON.stringify(moved));
    await js(`document.querySelector('#controlbar [data-act="prev"]').click()`);
    await wait(() => js(`bookTitle.textContent==='Big'`), 'back to Big');
    // 就地改名时滚走：正在编辑的格子不回收，输入框留着焦点。
    await js(`document.querySelector('#shelfmarks .bm-item.is-cur .bm-ren').click()`);
    await wait(() => js(`document.activeElement?.classList.contains('bm-edit')`), 'the rename box');
    await js(`${list}.scrollTop=1e9`);
    await js('frames2()');
    assert.equal(
      await js(`document.activeElement?.classList.contains('bm-edit')&&document.activeElement.isConnected`),
      true,
      'The edited item stays',
    );
    await key('Escape');
    await wait(() => js(`!document.querySelector('.bm-edit')`), 'rename cancelled');
    // 滚到末尾：阅读列表里最后一本有书签的书，它的最后一项可见。
    await js(`${list}.scrollTop=1e9`);
    await js('frames2()');
    const last =
      await js(`(()=>{const l=${list},g=[...l.querySelectorAll('.sm-book')].at(-1),i=[...g.querySelectorAll('.bm-item')].at(-1),
    want=mvCtx.readingList().filter(b=>b.bookmarks.length).at(-1);return [g.getAttribute('aria-label')===mvCtx.title(want),i.dataset.id===want.bookmarks.at(-1).id,inside(i,l),
    Math.abs(l.scrollTop+l.clientHeight-l.scrollHeight)<2];})()`);
    assert.deepEqual(last, [true, true, true, true], 'The last group shows at the end');
    // 添加书签（B000 的第 2 页没有书签）：列表照常更新（计数加一），节点数不变量级。
    await js(`document.querySelector('#controlbar [data-act="next"]').click()`);
    await wait(() => js(`bookTitle.textContent==='B000'&&!!document.querySelector('#reader .page img')`), 'B000');
    await delay(300);
    await js('mvCtx.view.jump({i:1,f:0.5})');
    await delay(200);
    await js(`reader.focus()`);
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'f',
      code: 'KeyF',
      windowsVirtualKeyCode: 70,
      text: 'f',
    });
    await delay(700);
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 });
    await wait(() => js(`document.querySelector('#shelfmarks .sm-head .count').textContent==='4001'`), 'added');
    assert.ok((await js(`${list}.querySelectorAll('.bm-item').length`)) < 300);
    await js(`document.querySelector('#controlbar [data-act="prev"]').click()`);
    await wait(() => js(`bookTitle.textContent==='Big'`), 'back to Big');
    await js('mvCtx.view.jump({i:9,f:0.5})');
    await delay(300);

    // ==== 3. 全屏书架书签：节点有上限，打开时选中最近书签，End 到最后一项，搜索结果正确 ====
    await js('thumbCalls=0');
    await js('reader.focus()');
    await key('c');
    await wait(
      () => js('shelfOverview.open&&!!document.querySelector("#shelfOverview .ov-mark.sel")'),
      'full-screen bookmarks',
    );
    await js('frames2()');
    const sc = `document.querySelector('#shelfOverview .ov-scroll')`;
    const ov =
      await js(`({n:shelfOverview.querySelectorAll('.ov-mark').length,secs:shelfOverview.querySelectorAll('.ov-sec').length,pos:shelfOverview.querySelector('.ov-pos').textContent,
    seen:inside(shelfOverview.querySelector('.ov-mark.sel'),${sc}),calls:thumbCalls,nodes:shelfOverview.getElementsByTagName('*').length})`);
    assert.ok(ov.n < 300 && ov.secs < 60, 'Only nearby items are built: ' + JSON.stringify(ov));
    assert.ok(ov.nodes < 3000, 'Nodes are bounded: ' + ov.nodes);
    assert.ok(ov.calls < 300, 'Thumbnails read only for built items: ' + ov.calls);
    assert.match(ov.pos, /^Bookmark \d+ \/ 4001 · Big$/);
    assert.ok(ov.seen, 'The selection is in view');
    await key('End');
    await js('frames2()');
    const end =
      await js(`(()=>{const n=shelfOverview.querySelector('.ov-mark.sel'),want=mvCtx.readingList().filter(b=>b.bookmarks.length).at(-1);
    return [n.dataset.id===want.bookmarks.at(-1).id,inside(n,${sc}),shelfOverview.querySelector('.ov-pos').textContent===('Bookmark 4001 / 4001 · '+mvCtx.title(want))];})()`);
    assert.deepEqual(end, [true, true, true], 'End selects and shows the last item');
    await key('Home');
    await js('frames2()');
    assert.equal(await js(`shelfOverview.querySelector('.ov-mark.sel')?.dataset.k`), '0');
    // 搜索：只剩 B123 的 10 个书签。
    await key('/');
    await cdp('Input.insertText', { text: 'b123' });
    await wait(
      () => js(`shelfOverview.querySelector('.ov-pos').textContent==='Bookmark 1 / 10 · B123'`),
      'search results',
    );
    await js('frames2()');
    assert.deepEqual(
      await js(
        `[...shelfOverview.querySelectorAll('.ov-sec')].map(s=>s.querySelector('strong').textContent+'/'+s.querySelector('.ov-sec-head span').textContent+'/'+s.querySelectorAll('.ov-mark').length)`,
      ),
      ['B123/10/10'],
    );
    await key('Escape');
    await wait(() => js(`shelfOverview.querySelector('.ov-pos').textContent.endsWith('· Big')`), 'search cleared');
    assert.ok((await js(`shelfOverview.querySelectorAll('.ov-mark').length`)) < 300);
    await js('mvCtx.overview.shelfmarks.close()');
    await wait(() => js('!shelfOverview.open'), 'closed');
    await wait(() => js(`shelfOverview.querySelectorAll('.ov-mark').length===0`), 'closing releases the items');
    return 'thousands of bookmarks: the panel, shelf bookmark dock and full-screen shelf bookmarks build only nearby items (nodes and thumbnail reads bounded), show the last item at the end, locate on the nearest bookmark, follow reading and book switches (a near change only moves the highlight), and search correctly';
  },
);
