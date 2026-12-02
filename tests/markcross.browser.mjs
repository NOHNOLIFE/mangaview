// 书架书签栏、全屏书架书签里的跨书折叠（端到端，独立临时配置 + OPFS 里现场生成的测试图和音频，不读用户的书库或浏览器配置）：
// 图片模式下（音频被折叠），各书的书签首尾相接当作一条长列表：任何一段连续被折叠的书签合成一个折叠块（一格，与普通书签格子同样大小）——只在一本书里的留在该书的分组里，
// 跨了书的独立成组、没有书名小标题、不属于任何一本书（整本都在其中的书没有自己的分组），提示「已折叠 N 个书签（M 本书）」，点击跳到这一段的第一个书签、当前标记落在其中时高亮；
// 书架书签栏与全屏书架书签同一套规则。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'markcross', media: true, lang: 'en-US', size: '1000,800' },
  async ({ js, wait, delay, key, shot }) => {
    await js(`localStorage.setItem('mv2:focusMode','false');`);
    await js('location.reload()');
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    // A：00 图 | 01 02 音频 | 03 图 | 04 音频（B…E 是 A 的副本，书名不同）。
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('A',{create:true});
    for(const i of [0,3])await mvMedia.write(dir,String(i).padStart(2,'0')+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="hsl('+i*37+',50%,40%)"/></svg>'],{type:'image/svg+xml'}));
    for(const i of [1,2,4])await mvMedia.write(dir,String(i).padStart(2,'0')+'.wav',mvMedia.wav({seconds:3,freq:300+i*50}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(
      () => js(`bookTitle.textContent==='A'&&!!document.querySelector('#reader [data-name="00.svg"] img')`),
      'the book',
    );
    // 阅读顺序（按书名）A B C D E；图片模式下音频被折叠：
    // A：a0 [a1 a2] s [a5…　B：[b0 b1　C：c0] t　D：[d0　E：e0 e1]
    // 即 a1 a2 是只在 A 里的折叠块；a5 b0 b1 c0 连成跨三本书的一段；d0 e0 e1 连成跨两本书的一段。
    const marks = {
      A: [
        ['a0', '00.svg'],
        ['a1', '01.wav'],
        ['a2', '02.wav'],
        ['s', '03.svg'],
        ['a5', '04.wav'],
      ],
      B: [
        ['b0', '01.wav'],
        ['b1', '02.wav'],
      ],
      C: [
        ['c0', '01.wav'],
        ['t', '03.svg'],
      ],
      D: [['d0', '01.wav']],
      E: [
        ['e0', '02.wav'],
        ['e1', '04.wav'],
      ],
    };
    await js(`import('./src/core/store.ts').then(async({storage})=>{const a=(await storage().books.getAll()).find(b=>b.title==='A'),marks=${JSON.stringify(marks)};
    const recs=[];
    for(const [title,list] of Object.entries(marks)){const b=title==='A'?a:{...structuredClone(a),id:'bk'+title,title,name:null,added:title.charCodeAt(0),sources:a.sources.map(s=>({...s,title}))};
      b.bookmarks=list.map(([id,page],k)=>({id,page,...(page.endsWith('.wav')?{t:1}:{f:.5}),created:k+1}));recs.push(storage().books.put(b));}
    await Promise.all(recs);localStorage.setItem('mv2:last',JSON.stringify(a.id));localStorage.setItem('mv2:shelfmarks','true');localStorage.setItem('mv2:shelfView','"all"');})`);
    await js('location.reload()');
    await wait(
      () => js(`bookTitle.textContent==='A'&&document.querySelectorAll('#shelfmarks .sm-book').length===5`),
      'the dock with five books',
    );
    // 书架书签栏：各组（按位置）与组里各项（按位置：先行后列）。
    const groups = () =>
      js(`[...document.querySelectorAll('#shelfmarks .sm-book')].map(g=>[g,g.getBoundingClientRect().top]).sort((p,q)=>p[1]-q[1]).map(([g])=>
        g.getAttribute('aria-label')+': '+[...g.querySelectorAll(':scope>.bm-item,:scope>.bm-fold')].map(e=>{const r=e.getBoundingClientRect();return [e,Math.round(r.top/20),r.left];})
        .sort((p,q)=>p[1]-q[1]||p[2]-q[2]).map(a=>a[0]).map(e=>e.classList.contains('bm-fold')?'fold:'+e.dataset.fold:e.dataset.id).join())`);

    // ==== 1. 书架书签栏：跨书的折叠块 ====
    assert.deepEqual(
      await groups(),
      ['A: a0,a1,a2,s,a5', 'B: b0,b1', 'C: c0,t', 'D: d0', 'E: e0,e1'],
      'Without folding every book has its own group',
    );
    await js("mvCtx.transport.setMode('comic')");
    const crossA = '4 bookmarks folded (3 books)',
      crossD = '3 bookmarks folded (2 books)';
    await wait(
      async () =>
        (await groups()).join('|') === ['A: a0,fold:2,s', crossA + ': fold:4', 'C: t', crossD + ': fold:3'].join('|'),
      'cross-book fold blocks: ' + (await groups()).join(' | '),
    );
    const measure = () =>
      js(`(()=>{const f=document.querySelector('#shelfmarks .sm-folds .bm-fold'),g=f.closest('.sm-book'),
      cells=[...f.querySelectorAll('.fold-cell')],it=document.querySelector('#shelfmarks .bm-item');
      return {label:f.getAttribute('aria-label'),title:f.title,size:f.offsetWidth+'x'+f.offsetHeight,item:it.offsetWidth+'x'+it.offsetHeight,cells:cells.length,id:f.dataset.id,
        own:g.dataset.book??null,groups:document.querySelectorAll('#shelfmarks .sm-book').length,cur:g.classList.contains('current'),head:!!g.querySelector('.sm-head,.sm-title')};})()`);
    const tile = await measure();
    assert.equal(tile.label, crossA);
    assert.equal(tile.title, crossA);
    assert.equal(tile.size, tile.item, 'One cell of the same size as a bookmark: ' + JSON.stringify(tile));
    assert.equal(tile.cells, 3, 'Thumbnails come from pages of different books');
    assert.equal(tile.id, 'a5', 'It stands for its first bookmark');
    assert.equal(tile.own, null, 'It belongs to no book');
    assert.equal(tile.groups, 4);
    assert.equal(tile.cur, false);
    assert.equal(tile.head, false, 'No book heading');
    await shot('markcross-dock');
    // 点击：跳到这一段的第一个书签（跨书时切书）；当前标记落在其中时高亮这个折叠块。
    await js(`document.querySelectorAll('#shelfmarks .sm-folds .bm-fold')[1].click()`);
    await wait(() => js(`bookTitle.textContent==='D'`), 'jumped to the first bookmark of the run');
    await wait(
      () =>
        js(
          `[...document.querySelectorAll('#shelfmarks .bm-fold.is-cur')].map(e=>e.getAttribute('aria-label')).join()==='${crossD}'`,
        ),
      'the cross-book fold block is the current mark',
    );
    assert.equal(await js('document.querySelectorAll("#shelfmarks .is-cur").length'), 1, 'Only one current mark');
    // 影音模式：图片被折叠，书架书签栏同样有折叠块（单书里的留在该书的分组里）。
    await js("mvCtx.transport.setMode('media')");
    await wait(
      async () =>
        (await groups()).join('|') ===
        ['A: fold:1,a1,a2,fold:1,a5', 'B: b0,b1', 'C: c0,fold:1', 'D: d0', 'E: e0,e1'].join('|'),
      'media mode folds: ' + (await groups()).join(' | '),
    );
    await js("mvCtx.transport.setMode('mixed')");
    await wait(
      async () =>
        (await groups()).length === 5 &&
        !(await js('document.querySelector("#shelfmarks .bm-fold,#shelfmarks .sm-folds")')),
      'back to a group per book',
    );
    assert.equal(await js('document.querySelectorAll("#shelfmarks .bm-fold,#shelfmarks .sm-folds").length'), 0);

    // ==== 2. 全屏书架书签：同一套规则，跨书的折叠块独立成组、没有书名小标题 ====
    await js("mvCtx.transport.setMode('comic')");
    await wait(() => js(`!!document.querySelector('#shelfmarks .sm-folds')`), 'folded');
    await js('mvCtx.overview.shelfmarks.open()');
    await wait(() => js(`!!document.querySelector('#shelfOverview .ov-fold')`), 'folds in full screen');
    await delay(200);
    const secs = () =>
      js(`[...document.querySelectorAll('#shelfOverview .ov-sec')].map(s=>[s,s.getBoundingClientRect().top]).sort((p,q)=>p[1]-q[1]).map(([s])=>
        (s.querySelector('.ov-sec-head')&&getComputedStyle(s.querySelector('.ov-sec-head')).display!=='none'?s.querySelector('.ov-sec-head strong').textContent:'(no head)')+': '+
        [...s.querySelectorAll('.ov-item')].map(e=>e.classList.contains('ov-fold')?'fold:'+e.dataset.fold:e.dataset.id).join())`);
    assert.deepEqual(await secs(), ['A: a0,fold:2,s', '(no head): fold:4', 'C: t', '(no head): fold:3']);
    const cells =
      await js(`(()=>{const q=s=>[...document.querySelectorAll('#shelfOverview '+s)].map(e=>e.offsetWidth+'x'+e.offsetHeight);
      const b=document.querySelector('#shelfOverview .ov-sec.ov-folds .ov-fold');
      return {sizes:[...new Set([...q('.ov-fold'),...q('.ov-mark')])],label:b.getAttribute('aria-label'),count:b.querySelector('.fold-count').textContent,caption:!!b.querySelector('.fold-caption'),
        labels:[...document.querySelectorAll('#shelfOverview .ov-fold')].map(e=>e.getAttribute('aria-label'))};})()`);
    assert.equal(cells.sizes.length, 1, 'Fold cells are as large as bookmark cells: ' + cells.sizes);
    assert.equal(cells.label, crossA);
    assert.equal(cells.count, '×4');
    assert.equal(cells.caption, false);
    assert.deepEqual(cells.labels, ['2 bookmarks folded', crossA, crossD]);
    await shot('markcross-overview');
    // 点击跨书的折叠块：跳到它的第一个书签（D 的），关闭全屏。
    await js(
      `[...document.querySelectorAll('#shelfOverview .ov-fold')].find(e=>e.getAttribute('aria-label')==='${crossD}').click()`,
    );
    await wait(
      () => js(`bookTitle.textContent==='D'&&!document.querySelector('#shelfOverview').open`),
      'click jumps to D',
    );
    // 单书里的折叠块：跳到那一串的第一个书签（A 的 a1）。
    await js('mvCtx.overview.shelfmarks.open()');
    await wait(() => js(`!!document.querySelector('#shelfOverview .ov-fold')`), 'full screen again');
    await js(`document.querySelector('#shelfOverview .ov-fold[data-fold="2"]').click()`);
    await wait(
      () => js(`bookTitle.textContent==='A'&&!document.querySelector('#shelfOverview').open`),
      'click jumps to A',
    );
    // 回到混合模式：逐个显示。
    await js("mvCtx.transport.setMode('mixed')");
    await js('mvCtx.overview.shelfmarks.open()');
    await wait(() => js(`!!document.querySelector('#shelfOverview .ov-mark')`), 'plain marks');
    assert.equal(await js(`document.querySelectorAll('#shelfOverview .ov-fold').length`), 0);
    assert.equal(await js(`document.querySelectorAll('#shelfOverview .ov-mark').length`), 12);
    await js('mvCtx.overview.shelfmarks.close()');
    await wait(() => js('!document.querySelector("#shelfOverview").open'), 'closed');
    return 'cross-book fold blocks in the shelf bookmark dock and the full-screen shelf bookmarks (one cell of bookmark size, one block for a run over several books without a book heading, single-book runs stay in their group, tooltip with the book count, thumbnails from several books, click jumps and highlights)';
  },
);
