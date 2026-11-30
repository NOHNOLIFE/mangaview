// 画中画播放列表的整理（端到端，独立临时配置 + OPFS 里现场生成的音频，不读用户的书库或浏览器配置）：面板装进主文档里的普通容器。
// 整理书籍顺序（书名正序 / 反序、文件夹时间、书架顺序；同一本书归并成一段；只有一本书时禁用）、整理文件顺序（文件名正序 / 反序、修改时间、书内顺序，只在每本书的位置之间），
// 行上与书名小标题上的置顶 / 置底（段内 / 整段，已在一端的置灰；行元素复用、滚动位置不变），都不改当前曲目与播放状态，当前收藏标「已修改」；
// 收藏菜单的「空白列表」（不确认：清空列表、停止并取消当前曲目、脱离当前收藏）；「全部隐藏」时右组在列表底部一行，功能栏与列表不争指针。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'deckarrange', media: true, autoplay: true, lang: 'en-US', size: '1000,800' },
  async ({ js, wait, delay, move, shot }) => {
    await js(`localStorage.setItem('mv2:autoplay','false');localStorage.setItem('mv2:deckPin',JSON.stringify('bar'))`);
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    // 三本书：Zed（z1 z2 z10）、Alpha（a1 a2）、Mid（m1），都是 30 秒的音频；按 Zed、Alpha、Mid 的先后添加。
    const addBook = (name, files, button) =>
      js(`(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle('${name}',{create:true});
      for(const f of ${JSON.stringify(files)})await mvMedia.write(d,f,mvMedia.wav({seconds:30}));
      window.showDirectoryPicker=async()=>d;document.querySelector('${button}').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await addBook('Zed', ['z2.wav', 'z10.wav', 'z1.wav'], '#empty [data-act="folder"]');
    await wait(() => js(`bookTitle.textContent==='Zed'`), 'Zed');
    await addBook('Alpha', ['a1.wav', 'a2.wav'], '#bar [data-act="folder"]');
    await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha');
    await addBook('Mid', ['m1.wav'], '#bar [data-act="folder"]');
    await wait(() => js(`bookTitle.textContent==='Mid'`), 'Mid');
    await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
      window.bookOf=t=>[...mvCtx.books.values()].find(b=>b.title===t);
      window.Q=()=>mvCtx.media.queue;window.names=()=>Q().items().map(x=>x.page.name).join(' ');
      window.track=()=>Q().track()?.page.name??null;
      window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:480px;height:480px;z-index:50';
      document.body.append(box);window.view=mvCtx.deck.mount(box);
      window.bq=s=>box.querySelector(s);window.rowOf=n=>[...box.querySelectorAll('.deck-item')].find(r=>r.item.page.name===n);
      window.headOf=t=>[...box.querySelectorAll('.deck-group')].find(g=>g.textContent===t);
      window.state=()=>[track(),Q().playing()];`);
    await js('view.ready.then(frame).then(frame)');
    // 只有 Zed：整理书籍顺序禁用，整理文件顺序可用；两个按钮在过滤右边、收藏列表左边。
    await js(`(()=>{const b=bookOf('Zed');Q().play({book:b,page:b.pages.find(p=>p.name==='z1.wav')});})()`);
    await wait(() => js(`track()==='z1.wav'&&Q().playing()&&names()==='z1.wav z2.wav z10.wav'`), 'Zed plays');
    await wait(() => js(`!!rowOf('z10.wav')`), 'rows');
    assert.deepEqual(
      await js(
        `[[...bq('.deck-tools-end').querySelectorAll('[data-id]')].map(b=>b.dataset.id),bq('[data-id="sortBooks"]').disabled,bq('[data-id="sortFiles"]').disabled,bq('[data-id="sortBooks"]').getAttribute('aria-label'),bq('[data-id="sortFiles"]').getAttribute('aria-label')]`,
      ),
      [['filter', 'sortBooks', 'sortFiles', 'fav'], true, false, 'Arrange the books', 'Arrange the files'],
      'Two arrange buttons right of the filter; books need two books',
    );
    for (const t of ['Alpha', 'Mid']) await js(`Q().addBook(bookOf('${t}'))`);
    await wait(
      () => js(`names()==='z1.wav z2.wav z10.wav a1.wav a2.wav m1.wav'&&!bq('[data-id="sortBooks"]').disabled`),
      'three books',
    );
    const playing = await js('state()');
    assert.deepEqual(playing, ['z1.wav', true]);

    // ---- 整理书籍顺序：悬停弹出二级按钮（文字），点一次排一次并收起；当前曲目与播放不变。
    const center = (sel) => js(`(r=>[r.left+r.width/2,r.top+r.height/2])(${sel}.getBoundingClientRect())`);
    let [x, y] = await center(`bq('[data-id="sortBooks"]')`);
    await move(x, y);
    await wait(() => js(`!!box.querySelector('.deck-sort:popover-open')`), 'the books pop on hover');
    assert.deepEqual(
      await js(
        `(()=>{const p=box.querySelector('.deck-sort:popover-open'),r=p.getBoundingClientRect(),b=bq('[data-id="sortBooks"]').getBoundingClientRect();return [[...p.children].map(c=>c.textContent),r.bottom<=b.top,r.left>=0&&r.right<=innerWidth];})()`,
      ),
      [
        [
          'Title · ascending',
          'Title · descending',
          'Folder time · ascending',
          'Folder time · descending',
          'Shelf order',
        ],
        true,
        true,
      ],
      'Five choices above the button',
    );
    // 与书架、阅读区的排序同一组件：图标 + 短描述（↑A-Z / ↓A-Z、顺时针 / 逆时针的弯箭头）。
    assert.deepEqual(
      await js(
        `[...box.querySelector('.deck-sort:popover-open').children].map(c=>c.classList.contains('sort-item')&&c.querySelector('svg.i use').getAttribute('href'))`,
      ),
      ['#i-sort-name-asc', '#i-sort-name-desc', '#i-sort-time-asc', '#i-sort-time-desc', '#i-library'],
    );
    await shot('deckarrange-books-pop');
    const pick = (what, kind) =>
      js(
        `[...box.querySelectorAll('.deck-sort')][${what === 'books' ? 0 : 1}].querySelector('[data-sort="${kind}"]').click()`,
      );
    await pick('books', 'nameAsc');
    await wait(() => js(`names()==='a1.wav a2.wav m1.wav z1.wav z2.wav z10.wav'`), 'title ascending');
    assert.deepEqual(
      await js(
        `[state(),!!box.querySelector('.deck-sort:popover-open'),[...box.querySelectorAll('.deck-group')].sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top).map(g=>g.textContent)]`,
      ),
      [playing, false, ['Alpha', 'Mid', 'Zed']],
      'Arranged once; the track plays on; the pop closes',
    );
    await pick('books', 'nameDesc');
    await wait(() => js(`names()==='z1.wav z2.wav z10.wav m1.wav a1.wav a2.wav'`), 'title descending');
    await pick('books', 'shelf');
    const shelf = await js(`mvCtx.orderBooks([bookOf('Zed'),bookOf('Alpha'),bookOf('Mid')]).map(b=>b.title).join()`);
    await wait(
      () => js(`[...new Set(Q().items().map(x=>x.book.title))].join()===${JSON.stringify(shelf)}`),
      'shelf order ' + shelf,
    );
    assert.deepEqual(await js('state()'), playing);

    // ---- 整理文件顺序：每本书只在它原来占的位置之间重排。书内顺序是页序（这里把 Zed 的页序倒过来，与文件名不同）。
    await js(`Q().arrangeBooks('nameAsc')`);
    await wait(() => js(`names()==='a1.wav a2.wav m1.wav z1.wav z2.wav z10.wav'`), 'title ascending again');
    await pick('files', 'nameDesc');
    await wait(() => js(`names()==='a2.wav a1.wav m1.wav z10.wav z2.wav z1.wav'`), 'file names descending');
    await pick('files', 'nameAsc');
    await wait(() => js(`names()==='a1.wav a2.wav m1.wav z1.wav z2.wav z10.wav'`), 'file names ascending');
    await js(`(()=>{const b=bookOf('Zed');b.pages=[...b.pages].reverse();})()`);
    await pick('files', 'pages');
    await wait(() => js(`names()==='a1.wav a2.wav m1.wav z10.wav z2.wav z1.wav'`), 'order in the book');
    assert.deepEqual(await js('state()'), playing, 'The track plays on');
    // 按时间：文件按修改时间（未知的先读，只读元数据），书按文件夹时间（没有的先读，记在书上）；正序从旧到新。
    await js(`(()=>{const z=bookOf('Zed'),t={'z1.wav':3e12,'z2.wav':1e12,'z10.wav':2e12};for(const p of z.pages)p.lastModified=t[p.name];
      delete bookOf('Alpha').pages.find(p=>p.name==='a2.wav').lastModified;})()`);
    await pick('files', 'timeAsc');
    await wait(() => js(`names()==='a1.wav a2.wav m1.wav z2.wav z10.wav z1.wav'`), 'modified ascending');
    assert.equal(
      await js(`Number.isFinite(bookOf('Alpha').pages.find(p=>p.name==='a2.wav').lastModified)`),
      true,
      'Missing time read',
    );
    await pick('files', 'timeDesc');
    await wait(
      () => js(`names().split(' ').filter(n=>n[0]==='z').join(' ')==='z1.wav z10.wav z2.wav'`),
      'modified descending',
    );
    await js(`bookOf('Zed').folderTime=1;bookOf('Alpha').folderTime=4e12;delete bookOf('Mid').folderTime`);
    await pick('books', 'timeAsc');
    await wait(
      () => js(`[...new Set(Q().items().map(x=>x.book.title))].join()==='Zed,Mid,Alpha'`),
      'folder time ascending',
    );
    assert.equal(await js(`Number.isFinite(bookOf('Mid').folderTime)`), true, 'Missing folder time read');
    await pick('books', 'timeDesc');
    await wait(
      () => js(`[...new Set(Q().items().map(x=>x.book.title))].join()==='Alpha,Mid,Zed'`),
      'folder time descending',
    );
    assert.deepEqual(await js('state()'), playing, 'The track plays on');
    await js(`Q().arrangeBooks('nameAsc').then(()=>Q().arrangeFiles('pages'))`);
    await wait(() => js(`names()==='a1.wav a2.wav m1.wav z10.wav z2.wav z1.wav'`), 'back to the order in the book');

    // ---- 置顶 / 置底：行上的按钮（悬停时显示，叠在行右端），只在本书这一段之内；已在一端的置灰。行元素复用，滚动位置不变。
    await js(`rowOf('z2.wav').dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}))`);
    assert.deepEqual(
      await js(
        `(()=>{const r=rowOf('z2.wav'),a=r.querySelector('.deck-acts');return [[...a.children].map(b=>b.dataset.id+':'+b.getAttribute('aria-label')),getComputedStyle(a).visibility,['z10.wav','z2.wav','z1.wav'].map(n=>{const q=rowOf(n);return [q.querySelector('[data-id="top"]').disabled,q.querySelector('[data-id="bottom"]').disabled];})];})()`,
      ),
      [
        ['top:Move to top', 'bottom:Move to bottom', 'locate:Locate', 'remove:Remove from the list'],
        'visible',
        [
          [true, false],
          [false, false],
          [false, true],
        ],
      ],
      'Top and bottom on the row, greyed at the ends of the book',
    );
    await js(
      `window.keep=rowOf('a1.wav');window.keepZ=rowOf('z1.wav');bq('.deck-list').scrollTop=8;window.top0=bq('.deck-list').scrollTop`,
    );
    await js(`rowOf('z1.wav').querySelector('[data-id="top"]').click()`);
    await wait(() => js(`names()==='a1.wav a2.wav m1.wav z1.wav z10.wav z2.wav'`), 'z1 to the top of Zed');
    await js(`rowOf('a1.wav').querySelector('[data-id="bottom"]').click()`);
    await wait(() => js(`names()==='a2.wav a1.wav m1.wav z1.wav z10.wav z2.wav'`), 'a1 to the bottom of Alpha');
    await js('frame()');
    assert.deepEqual(
      await js(`[rowOf('a1.wav')===keep,rowOf('z1.wav')===keepZ,bq('.deck-list').scrollTop===top0,state()]`),
      [true, true, true, playing],
      'Rows are reused, the list does not scroll, the track plays on',
    );
    // 书名小标题：整本书置顶 / 置底（整段移到列表两端），在列表两端的置灰。
    assert.deepEqual(
      await js(
        `['Alpha','Mid','Zed'].map(t=>{const g=headOf(t);return [g.querySelector('[data-id="top"]').getAttribute('aria-label'),g.querySelector('[data-id="top"]').disabled,g.querySelector('[data-id="bottom"]').disabled];})`,
      ),
      [
        ['Move the book to the top', true, false],
        ['Move the book to the top', false, false],
        ['Move the book to the top', false, true],
      ],
    );
    await js(`headOf('Mid').dispatchEvent(new PointerEvent('pointerover',{bubbles:true}))`);
    await move(8 + 470, 8 + 100);
    await wait(() => js(`getComputedStyle(bq('.deck-side')).visibility==='visible'`), 'the list floats out');
    const [hx, hy] = await center(`headOf('Mid')`);
    await move(hx, hy);
    await wait(
      () => js(`getComputedStyle(headOf('Mid').querySelector('.deck-acts')).visibility==='visible'`),
      'head buttons on hover',
    );
    await shot('deckarrange-head');
    await js(`headOf('Mid').querySelector('[data-id="bottom"]').click()`);
    await wait(() => js(`names()==='a2.wav a1.wav z1.wav z10.wav z2.wav m1.wav'`), 'Mid to the bottom');
    await js(`headOf('Zed').querySelector('[data-id="top"]').click()`);
    await wait(() => js(`names()==='z1.wav z10.wav z2.wav a2.wav a1.wav m1.wav'`), 'Zed to the top');
    assert.deepEqual(await js('state()'), playing);

    // ---- 归并：载入一个交错的收藏列表，整理书籍顺序后同一本书连成一段；之后标「已修改」。
    await js(
      `mvCtx.put('playlists',[{id:'mix',name:'Mix',runs:[{book:bookOf('Zed').id,pages:['z2.wav']},{book:bookOf('Alpha').id,pages:['a1.wav']},{book:bookOf('Zed').id,pages:['z1.wav']}]}]);dispatchEvent(new StorageEvent('storage',{key:'mv2:playlists',newValue:localStorage.getItem('mv2:playlists'),storageArea:localStorage}));Q().favorites.load('mix')`,
    );
    await wait(() => js(`names()==='z2.wav a1.wav z1.wav'&&track()==='z2.wav'`), 'the mixed list');
    assert.equal(await js(`Q().favorites.current().modified`), false);
    await js(`Q().arrangeBooks('nameDesc')`);
    await wait(() => js(`names()==='z2.wav z1.wav a1.wav'`), 'one run per book');
    assert.deepEqual(
      await js(
        `[Q().favorites.current().modified,bq('.deck-tools-end [data-id="fav"]').classList.contains('modified'),track()]`,
      ),
      [true, true, 'z2.wav'],
      'Arranging marks the saved list modified',
    );

    // ---- 空白列表（收藏菜单头部的中间一个）：不确认；清空列表、停止并取消当前曲目、脱离当前收藏；之后置灰。
    await js(`window.asked=0;window.confirm=()=>{asked++;return true;}`);
    await js(`bq('.deck-tools-end [data-id="fav"]').click()`);
    await wait(() => js(`!!box.querySelector('.deck-menu:popover-open')`), 'the menu');
    assert.deepEqual(await js(`[bq('.pp-blank').getAttribute('aria-label'),bq('.pp-blank').disabled]`), [
      'Blank list (empty the play list)',
      false,
    ]);
    await js(`bq('.pp-blank').click()`);
    await wait(() => js(`names()===''&&track()===null`), 'blank');
    assert.deepEqual(
      await js(
        `[asked,!!document.querySelector('dialog[open]'),Q().favorites.current(),Q().favorites.list().length,bq('.pp-blank').disabled,!!box.querySelector('.deck-menu:popover-open'),bq('[data-id="sortBooks"]').disabled,bq('[data-id="sortFiles"]').disabled,box.querySelectorAll('.deck-item').length]`,
      ),
      [0, false, null, 1, true, true, true, true, 0],
      'No confirmation; the list is empty and nothing plays; the saved list stays',
    );
    await js(`box.querySelector('.deck-menu').hidePopover()`);

    // ---- 「全部隐藏」：右组搬到列表这一栏的底部一行；按钮行只剩中组（仍居中）。
    await js(
      `(()=>{const b=bookOf('Zed');Q().play({book:b,page:b.pages.find(p=>p.name==='z1.wav')});Q().addBook(bookOf('Alpha'));})()`,
    );
    await wait(() => js(`track()==='z1.wav'&&Q().items().length===5`), 'a list again');
    for (let i = 0; i < 3 && (await js(`bq('.deck-pin').dataset.value`)) !== 'none'; i++)
      await js(`bq('.deck-pin').click()`);
    assert.deepEqual(
      await js(
        `[bq('.deck-pin').dataset.value,!!bq('.deck-side-foot > .deck-tools-end'),!!bq('.deck-tools [data-id="filter"]'),bq('.deck').classList.contains('end-in-side')]`,
      ),
      ['none', true, false, true],
      'The right group sits at the bottom of the list',
    );
    const geo = () =>
      js(`(async()=>{await frame();await frame();const st=s=>getComputedStyle(bq(s)),R=s=>(r=>[r.left-8,r.top-8,r.width,r.height].map(Math.round))(bq(s).getBoundingClientRect());
        return {side:R('.deck-side'),foot:R('.deck-side-foot'),fav:R('.deck-side-foot [data-id="fav"]'),sideOn:st('.deck-side').visibility==='visible',dockOn:st('.deck-bar').visibility==='visible'};})()`);
    // 从右缘上部浮出列表，底部一行在面板底部、与列表同宽，收藏列表在最右。
    await move(8 + 470, 8 + 150);
    await wait(async () => (await geo()).sideOn, 'the list floats out');
    let g = await geo();
    assert.deepEqual(
      [g.side[1], g.side[3], g.foot[1] + g.foot[3], g.foot[0], g.foot[2], 480 - (g.fav[0] + g.fav[2])],
      [0, 480, 480, g.side[0] + 1, g.side[2] - 1, 8],
      'The bottom row of the floating list ' + JSON.stringify(g),
    );
    await shot('deckarrange-none-list');
    // 沿列表移到底部一行（功能栏的高度范围内）：列表不收起，功能栏不浮出；悬停过滤弹出二级按钮，指针在弹出层上时列表也不收起。
    [x, y] = await center(`bq('.deck-side-foot [data-id="sortFiles"]')`);
    await move(x, 8 + 300);
    await move(x, y);
    await delay(500);
    g = await geo();
    assert.deepEqual([g.sideOn, g.dockOn], [true, false], 'Over the bottom row of the list: the controls stay away');
    await wait(() => js(`!!box.querySelector('.deck-sort:popover-open')`), 'the files pop from the bottom row');
    const pr = await js(
      `(r=>[r.left+r.width/2,r.top+r.height/2,r.bottom])(box.querySelector('.deck-sort:popover-open').getBoundingClientRect())`,
    );
    assert.ok(pr[2] <= y, 'Above the button');
    await move(pr[0], pr[1]);
    await delay(700);
    g = await geo();
    assert.deepEqual(
      [g.sideOn, await js(`!!box.querySelector('.deck-sort:popover-open')`)],
      [true, true],
      'The list stays while its pop is open',
    );
    await shot('deckarrange-none-pop');
    await move(8 + 100, 8 + 150);
    await wait(
      async () => !(await geo()).sideOn && !(await js(`!!box.querySelector('.deck-sort:popover-open')`)),
      'both fold away',
    );
    // 从下部进入功能栏：列表不浮出，功能栏最右的「固定」点得到。
    await move(8 + 100, 8 + 470);
    await wait(async () => (await geo()).dockOn, 'the controls float up');
    const [px, py] = await center(`bq('.deck-pin')`);
    await move(px - 40, py);
    await move(px, py);
    await delay(500);
    assert.deepEqual(
      [
        (await geo()).sideOn,
        await js(`document.elementFromPoint(${px},${py})?.closest('.deck-pin')===bq('.deck-pin')`),
      ],
      [false, true],
      'The pin at the right end of the controls is reachable',
    );
    // 切回「底部固定」：右组回到按钮行右端。
    await js(`bq('.deck-pin').click()`);
    assert.deepEqual(
      await js(
        `[bq('.deck-pin').dataset.value,!!bq('.deck-tools > .deck-tools-end [data-id="filter"]'),getComputedStyle(bq('.deck-side-foot')).display,bq('.deck').classList.contains('end-in-side')]`,
      ),
      ['bar', true, 'none', false],
      'Back in the button row',
    );
    await js('view.destroy();box.remove()');
    return 'picture-in-picture list: arrange the books (title ascending / descending, folder time read first, shelf order; one run per book; disabled for one book) and the files (within each book: names, modified time read first, order in the book) from hover pops with icons, top / bottom on rows (within the book) and on book headings (the whole run), greyed at the ends, rows reused and no scroll jump, the track plays on, a saved list turns modified; blank list without confirming; with all hidden the right group sits at the bottom of the list and the controls and the list do not fight for the pointer';
  },
);
