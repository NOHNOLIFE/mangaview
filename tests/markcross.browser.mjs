// 书架书签栏的跨书折叠、全屏书架书签里整本被折叠的书、折叠与排序（端到端，独立临时配置 + OPFS 里现场生成的测试图，不读用户的书库或浏览器配置）：
// 开着图片折叠模式时，各书的书签首尾相接当作一条长列表：任何一段连续被折叠的书签合成一个折叠块——只在一本书里的留在该书的分组里，
// 跨了书的独立成组、不属于任何一本书（整本都在其中的书没有自己的分组），提示「已折叠 N 个书签（M 本书）」，点击跳到这一段的第一个书签、当前标记落在其中时高亮；
// 全屏书架书签里整本被折叠的书不再各占组头 + 横条：连续的若干本合成一组（组头「已折叠 · N 本书」），每本一格（普通格子大小）带书名（最多两行），点击 / Enter 跳到它的第一个书签；
// 图片折叠模式开着时排序对话框里文件名正序以外的选项不可用（原因同一句，不切换），整本被折叠的说明在原因是排序时多一句；折叠模式下文件有更新时折叠随页表重算。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'markcross', media: true, lang: 'en-US', size: '1000,800' },
  async ({ js, wait, delay, key, shot }) => {
    await js(`localStorage.setItem('mv2:focusMode','false');`);
    await js('location.reload()');
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('A',{create:true});
    for(let i=0;i<6;i++)await mvMedia.write(dir,String(i).padStart(2,'0')+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="hsl('+i*37+',50%,40%)"/></svg>'],{type:'image/svg+xml'}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(
      () => js(`bookTitle.textContent==='A'&&!!document.querySelector('#reader [data-name="01.svg"] img')`),
      'the book',
    );
    // 五本书（B…E 是 A 的副本，书名不同），图片折叠模式下只有 A 的区段（第 4、5 页）与 C 的区段（第 3、4 页）里的页不被折叠：
    // A：a0 a1 [s s/end] a5　B：b0 b1（整本）　C：c0 [t t/end]　D：d0（整本）　E：e0 e1（整本）。
    // 阅读顺序（按书名）A B C D E：a5、B 整本、c0 连成跨三本书的一段；D、E 连成跨两本书的一段。
    const pageOf = (i) => String(i).padStart(2, '0') + '.svg';
    const marks = {
      A: [
        ['a0', 0],
        ['a1', 1],
        ['s', 3, 4],
        ['a5', 5],
      ],
      B: [
        ['b0', 1],
        ['b1', 2],
      ],
      C: [
        ['c0', 0],
        ['t', 2, 3],
      ],
      D: [['d0', 1]],
      E: [
        ['e0', 2],
        ['e1', 4],
      ],
    };
    await js(`import('./src/core/store.mjs').then(async({library})=>{const a=(await library('getAll')).find(b=>b.title==='A'),marks=${JSON.stringify(marks)};
    const recs=[];
    for(const [title,list] of Object.entries(marks)){const b=title==='A'?a:{...structuredClone(a),id:'bk'+title,title,name:null,added:title.charCodeAt(0),sources:a.sources.map(s=>({...s,title}))};
      b.bookmarks=list.map(([id,i,e],k)=>({id,page:'0'+i+'.svg',f:.5,created:k+1,...(e?{end:{page:'0'+e+'.svg',f:.5,created:k+1}}:{})}));recs.push(library('put',b));}
    await Promise.all(recs);localStorage.setItem('mv2:last',JSON.stringify(a.id));localStorage.setItem('mv2:shelfmarks','true');localStorage.setItem('mv2:shelfView','"all"');})`);
    await js('location.reload()');
    await wait(
      () => js(`bookTitle.textContent==='A'&&document.querySelectorAll('#shelfmarks .sm-book').length===5`),
      'the dock with five books',
    );
    const hint = 'Image fold mode only works with “Filename · ascending”. Exit image fold mode first';
    const text = () => js(`document.getElementById('notice').textContent`);
    const said = async (msg) => {
      await wait(async () => (await text()) === msg, 'notice ' + msg);
      await js('notice.textContent=""');
    };
    // 书架书签栏：各组（按位置）与组里各项（按位置：先行后列）。
    const groups = () =>
      js(`[...document.querySelectorAll('#shelfmarks .sm-book')].map(g=>[g,g.getBoundingClientRect().top]).sort((p,q)=>p[1]-q[1]).map(([g])=>
        g.getAttribute('aria-label')+': '+[...g.querySelectorAll(':scope>.bm-item,:scope>.bm-fold')].map(e=>{const r=e.getBoundingClientRect();return [e,Math.round((r.top+r.bottom)/40),r.left+r.right];})
        .sort((p,q)=>p[1]-q[1]||p[2]-q[2]).map(a=>a[0]).map(e=>e.classList.contains('bm-fold')?'fold:'+e.dataset.fold:e.dataset.id+('end' in e.dataset?'/end':'')).join())`);

    // ==== 1. 书架书签栏：跨书的折叠块 ====
    assert.deepEqual(
      await groups(),
      ['A: a0,a1,s,s/end,a5', 'B: b0,b1', 'C: c0,t,t/end', 'D: d0', 'E: e0,e1'],
      'Without folding every book has its own group',
    );
    await js('mvCtx.transport.setSectionsImage(true)');
    const crossA = '4 bookmarks folded (3 books)',
      crossD = '3 bookmarks folded (2 books)';
    await wait(
      async () =>
        (await groups()).join('|') ===
        ['A: fold:2,s,s/end', crossA + ': fold:4', 'C: t,t/end', crossD + ': fold:3'].join('|'),
      'cross-book fold blocks: ' + (await groups()).join(' | '),
    );
    const measure = () =>
      js(`(()=>{const f=document.querySelector('#shelfmarks .sm-folds .bm-fold'),g=f.closest('.sm-book'),r=f.getBoundingClientRect(),
      books=[...f.querySelectorAll('.fold-cell')];
      return {label:f.getAttribute('aria-label'),title:f.title,h:r.height,w:r.width,gw:g.getBoundingClientRect().width,cells:books.length,book:f.dataset.book,id:f.dataset.id,
        own:g.dataset.book??null,groups:document.querySelectorAll('#shelfmarks .sm-book').length,cur:g.classList.contains('current')};})()`);
    let tile;
    await wait(async () => Math.abs((tile = await measure()).w - tile.gw) < 1, 'the band spans the group');
    assert.equal(tile.label, crossA);
    assert.equal(tile.title, crossA);
    assert.ok(
      Math.abs(tile.h - 64) < 1 && Math.abs(tile.w - tile.gw) < 1,
      'A short band spanning the group: ' + JSON.stringify(tile),
    );
    assert.equal(tile.cells, 3, 'Thumbnails come from the first pages of different books');
    assert.equal(tile.id, 'a5', 'It stands for its first bookmark');
    assert.equal(tile.own, null, 'It belongs to no book');
    assert.equal(tile.groups, 4);
    assert.equal(tile.cur, false);
    await shot('markcross-dock');
    // 点击：跳到这一段的第一个书签（跨书时切书）；当前标记落在其中时高亮这个折叠块。
    await js(`document.querySelectorAll('#shelfmarks .sm-folds .bm-fold')[1].click()`);
    await wait(() => js(`bookTitle.textContent==='D'`), 'jumped to the first bookmark of the run');
    await wait(
      () =>
        js(
          `[...document.querySelectorAll('#shelfmarks .bm-fold.active')].map(e=>e.getAttribute('aria-label')).join()==='${crossD}'`,
        ),
      'the cross-book fold block is the current mark',
    );
    assert.equal(await js('document.querySelectorAll("#shelfmarks .active").length'), 1, 'Only one current mark');
    assert.equal(await js('foldNote.hidden'), false, 'D is folded as a whole: the note shows');
    await js('mvCtx.transport.setSectionsImage(false)');
    await wait(async () => (await groups()).length === 5, 'back to a group per book');
    assert.equal(await js('document.querySelectorAll("#shelfmarks .bm-fold,#shelfmarks .sm-folds").length'), 0);

    // ==== 2. 全屏书架书签：整本被折叠的书合成一组，每本一格 ====
    await js('mvCtx.transport.setSectionsImage(true)');
    await wait(() => js(`!!document.querySelector('#shelfmarks .sm-folds')`), 'folded');
    await js('mvCtx.overview.shelfmarks.open()');
    await wait(() => js(`!!document.querySelector('#shelfOverview .ov-foldbook')`), 'folded books in full screen');
    await delay(200);
    const secs = () =>
      js(`[...document.querySelectorAll('#shelfOverview .ov-sec')].map(s=>[s,s.getBoundingClientRect().top]).sort((p,q)=>p[1]-q[1]).map(([s])=>
        s.querySelector('.ov-sec-head strong').textContent+': '+[...s.querySelectorAll('.ov-item')].map(e=>e.classList.contains('ov-foldbook')?'book:'+e.querySelector('.ov-foldname').textContent:e.classList.contains('ov-fold')?'band:'+e.dataset.fold:e.dataset.id+('end' in e.dataset?'/end':'')).join())`);
    assert.deepEqual(await secs(), [
      'A: band:2,s,s/end,band:1',
      'Folded · 1 book: book:B',
      'C: band:1,t,t/end',
      'Folded · 2 books: book:D,book:E',
    ]);
    const cells =
      await js(`(()=>{const q=s=>[...document.querySelectorAll('#shelfOverview '+s)].map(e=>[e.offsetWidth,e.offsetHeight]),
      b=document.querySelector('#shelfOverview .ov-foldbook');
      return {books:q('.ov-foldbook'),marks:q('.ov-mark'),label:b.getAttribute('aria-label'),count:b.querySelector('.fold-count').textContent,cells:b.querySelectorAll('.fold-cell').length,
        caption:!!b.querySelector('.fold-caption'),hook:b.dataset.id};})()`);
    assert.equal(cells.books.length, 3);
    for (const [w, h] of cells.books)
      assert.ok(
        Math.abs(w - cells.marks[0][0]) < 1.5 && Math.abs(h - cells.marks[0][1]) < 1.5,
        'A normal cell: ' + JSON.stringify([cells.books, cells.marks]),
      );
    assert.equal(cells.label, 'B · 2 bookmarks folded');
    assert.equal(cells.count, '×2');
    assert.equal(cells.caption, false);
    assert.ok(cells.cells >= 1 && cells.cells <= 3);
    await shot('markcross-overview');
    // 键盘：打开时选中当前书（D）那一格，向右选中 E，Enter 跳到它的第一个书签。
    const sel = () => js(`document.querySelector('#shelfOverview .ov-item.sel')?.textContent`);
    await wait(async () => (await sel())?.includes('D'), 'D selected: ' + (await sel()));
    await key('ArrowRight');
    await wait(async () => (await sel())?.includes('E'), 'E selected');
    await key('Enter');
    await wait(
      () => js(`bookTitle.textContent==='E'&&!document.querySelector('#shelfOverview').open`),
      'Enter jumps to E',
    );
    // 点击 D 那一格。
    await js('mvCtx.overview.shelfmarks.open()');
    await wait(() => js(`!!document.querySelector('#shelfOverview .ov-foldbook')`), 'full screen again');
    await js(
      `[...document.querySelectorAll('#shelfOverview .ov-foldbook')].find(e=>e.textContent.includes('D')).click()`,
    );
    await wait(
      () => js(`bookTitle.textContent==='D'&&!document.querySelector('#shelfOverview').open`),
      'click jumps to D',
    );
    // 搜索：只剩 B 时它仍是「已折叠 · 1 本书」一组；关掉折叠即逐个显示。
    await js('mvCtx.transport.setSectionsImage(false)');
    await js('mvCtx.overview.shelfmarks.open()');
    await wait(() => js(`!!document.querySelector('#shelfOverview .ov-mark')`), 'plain marks');
    assert.equal(
      await js(`document.querySelectorAll('#shelfOverview .ov-foldbook,#shelfOverview .ov-fold').length`),
      0,
    );
    await js('mvCtx.overview.shelfmarks.close()');
    await wait(() => js('!document.querySelector("#shelfOverview").open'), 'closed');

    // ==== 3. 折叠与排序 ====
    await js(`document.querySelector('#shelfmarks .bm-item[data-id="s"]').click()`);
    await wait(() => js(`bookTitle.textContent==='A'`), 'back to A');
    const open = async (scope) => {
      await js(`document.querySelector('#bar [data-act="sort"]').click()`);
      await wait(() => js('sortOptions.open'), 'the sort dialog');
      await js(`sortOptions.querySelector('[data-scope="${scope}"]').click()`);
    };
    const modes = () =>
      js(
        `Object.fromEntries([...sortOptions.querySelectorAll('[data-mode]')].filter(b=>!b.hidden).map(b=>[b.dataset.mode,[b.getAttribute('aria-disabled'),b.title,getComputedStyle(b).opacity,b.disabled]]))`,
      );
    const free = [null, '', '1', false],
      locked = ['true', hint, '0.45', false];
    // 图片折叠模式关着 / 只开影音折叠模式：不限制。
    await open('folder');
    assert.deepEqual(Object.values(await modes()), Array(6).fill(free), 'No limit without image fold mode');
    await js('sortOptions.close()');
    await js('mvCtx.transport.setSectionsMedia(true)');
    await open('folder');
    assert.deepEqual(Object.values(await modes()), Array(6).fill(free), 'Media fold mode does not limit the order');
    await js('sortOptions.close()');
    await js('mvCtx.transport.setSectionsMedia(false)');
    // 图片折叠模式开着：本书范围，默认排序是文件名正序，「跟随默认排序」与文件名正序可用，其余不可用。
    await js('mvCtx.transport.setSectionsImage(true)');
    await open('folder');
    assert.deepEqual(await modes(), {
      default: free,
      nameAsc: free,
      nameDesc: locked,
      timeAsc: locked,
      timeDesc: locked,
      shuffle: locked,
    });
    assert.equal(
      await js(`sortOptions.querySelector('.sort-note').textContent`),
      hint,
      'The note under the list says it too',
    );
    await shot('markcross-sort');
    await js(`sortOptions.querySelector('[data-mode="timeDesc"]').click()`);
    await said(hint);
    assert.equal(await js('sortOptions.open'), true, 'The dialog stays open');
    assert.equal(await js('mvCtx.current.sort ?? null'), null, 'Nothing switched');
    // 默认排序范围：同样。
    await js(`sortOptions.querySelector('[data-scope="global"]').click()`);
    assert.deepEqual(await modes(), {
      nameAsc: free,
      nameDesc: locked,
      timeAsc: locked,
      timeDesc: locked,
      shuffle: locked,
    });
    await js(`sortOptions.querySelector('[data-mode="shuffle"]').click()`);
    await said(hint);
    assert.equal(await js('sortOptions.open'), true);
    await js(`sortOptions.querySelector('[data-mode="nameAsc"]').click()`);
    await wait(() => js('!sortOptions.open'), 'name ascending is allowed');
    // 默认排序不是文件名正序时「跟随默认排序」也算：先关掉图片折叠模式把默认排序改成文件名反序。
    await js('mvCtx.transport.setSectionsImage(false)');
    await open('global');
    await js(`sortOptions.querySelector('[data-mode="nameDesc"]').click()`);
    await wait(
      () => js(`import('./src/core/prefs.mjs').then(p=>p.get('defaultSort').mode==='nameDesc')`),
      'default order name descending',
    );
    await wait(() => js(`mvCtx.current.pages[0].name==='05.svg'`), 'book A follows the default order');
    await js('mvCtx.transport.setSectionsImage(true)');
    // 书是别的排序时打开图片折叠模式：沿用现状，图片区段暂不生效（图片全部折叠），整本被折叠的说明里多一句原因。
    await wait(() => js('foldNote.hidden===false'), 'everything folded: the note');
    assert.equal(
      await js(`foldNote.querySelector('.fold-note-hint').textContent`),
      'Image section bookmarks and image fold mode only work with “Filename · ascending”',
    );
    assert.equal(await js(`foldNote.querySelector('.fold-note-hint').hidden`), false);
    await shot('markcross-note');
    await open('folder');
    assert.deepEqual(await modes(), {
      default: locked,
      nameAsc: free,
      nameDesc: locked,
      timeAsc: locked,
      timeDesc: locked,
      shuffle: locked,
    });
    await js(`sortOptions.querySelector('[data-mode="default"]').click()`);
    await said(hint);
    await js(`sortOptions.querySelector('[data-mode="nameAsc"]').click()`);
    await wait(() => js('!sortOptions.open&&foldNote.hidden'), 'this book back to name ascending: sections live again');
    assert.equal(await js(`mvCtx.current.pages[0].name`), '00.svg');
    // 退出图片折叠模式后可以再切别的排序（默认排序改回文件名正序）。
    await js('mvCtx.transport.setSectionsImage(false)');
    await open('global');
    await js(`sortOptions.querySelector('[data-mode="nameAsc"]').click()`);
    await wait(
      () => js(`import('./src/core/prefs.mjs').then(p=>p.get('defaultSort').mode==='nameAsc')`),
      'default order name ascending',
    );

    // ==== 4. 折叠模式下文件有更新：页表按文件名正序重排、折叠随之重算 ====
    await js('mvCtx.transport.setSectionsImage(true)');
    await js(`window.marked=0;mvCtx.on('marks',()=>window.marked++)`);
    const hidden = () =>
      js(`mvCtx.current.pages.map((p,i)=>p.name.replace('.svg','')+':'+(mvCtx.fold.hidden(i)?1:0)).join()`);
    assert.equal(await hidden(), '00:1,01:1,02:1,03:0,04:0,05:1');
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('A');
      for(const n of ['03a.svg','zz.svg'])await mvMedia.write(dir,n,new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="#456"/></svg>'],{type:'image/svg+xml'}));})()`);
    await js(`document.querySelector('#bar [data-act="refresh"]').click()`);
    await wait(() => js('mvCtx.current.pages.length===8'), 'the new files');
    await wait(
      async () => (await hidden()) === '00:1,01:1,02:1,03:0,03a:0,04:0,05:1,zz:1',
      'folds recomputed: ' + (await hidden()),
    );
    assert.ok((await js('window.marked')) >= 1, "'marks' was dispatched after the page table was re-sorted");
    return 'cross-book fold blocks in the shelf bookmark dock (one block for a run over several books, single-book runs stay in their group, tooltip with the book count, thumbnails from several books, click jumps and highlights), folded books grouped per run in the full-screen shelf bookmarks (normal-size cells with the book name, keyboard and click jump), image fold mode locks the sort options (both scopes and follow-default, one reason on hover and click, note under the list, media fold mode free), the reason line in the all-folded note, folds recomputed after files change';
  },
);
