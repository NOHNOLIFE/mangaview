// 虚拟书的标识（ui/virtmark.mjs，样式 ui/virtmark.css）：书架卡片的角标、阅读区首尾保险区的封面、书详情框、顶部工具栏书名前、
// 书架书签栏与全屏书架书签的分组、播放器播放列表（书名小标题与项左侧的细线）；普通的书都没有。另有：批量删除原书时虚拟书里的引用页一并移除。
// 独立临时配置 + OPFS 里现场生成的测试图与极短音频，不读取任何真实数据。
import assert from 'node:assert/strict';
import { browserTest, answerConfirm } from './harness.mjs';

const VIRT = 'rgb(176, 140, 255)'; // --virt（#b08cff）

await browserTest(
  { name: 'virtmark', media: true, autoplay: true, lang: 'en-US' },
  async ({ js, wait, delay, cdp, move, shot, settled }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    await js(answerConfirm(true));
    // 三本普通的书：Src A（三张图 + 一段音频）、Src B（两张图 + 一段音频）、Plain（两张图）。
    await js(`(async()=>{
      const root=await navigator.storage.getDirectory();
      const svg=(c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});
      const make=async(name,n,wav)=>{const d=await root.getDirectoryHandle(name,{create:true});
        for(let i=0;i<n;i++) await mvMedia.write(d,'p'+i+'.svg',svg('hsl('+(i*60+(wav?0:150))+',50%,38%)'));
        if(wav) await mvMedia.write(d,wav+'.wav',mvMedia.wav({seconds:2}));};
      await make('Src A',3,'a');await make('Src B',2,'b');await make('Plain',2,null);
    })()`);
    const add = async (name, button) => {
      await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('${name}');window.showDirectoryPicker=async()=>dir;
        document.querySelector('${button}').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
      await wait(() => js(`bookTitle.textContent==='${name}'`), 'the book ' + name);
    };
    await add('Src A', '#empty [data-act="folder"]');
    await add('Src B', '#bar [data-act="folder"]');
    await add('Plain', '#bar [data-act="folder"]');
    // 在页面里执行 code（可用 books、select、emit、ctx、byTitle）。
    const vm = (code) =>
      js(`(async()=>{const {books}=await import('./src/core/books.mjs');const {select}=await import('./src/reader/session.mjs');const {emit}=await import('./src/core/events.mjs');const ctx=window.mvCtx;
        const byTitle=(s)=>[...books.values()].find(b=>b.title===s);${code}})()`);
    const open = async (title) => {
      await vm(`select(byTitle(${JSON.stringify(title)}));return 1`);
      await wait(
        () => js(`bookTitle.textContent===${JSON.stringify(title)}&&mvCtx.current?.pages.length>0`),
        'open ' + title,
      );
    };
    // 两本虚拟书：Mix（来自三本书，书签在来自 Src A 的页和来自 Plain 的页上）、Solo（只有 Src A 的一页）；Plain 上也有一个书签。
    await vm(`const A=byTitle('Src A'),B=byTitle('Src B'),P=byTitle('Plain');
      const pg=(b,n)=>b.pages.find(p=>p.name===n);
      const mix=ctx.virtual.create({title:'Mix',items:[{book:A,page:pg(A,'p0.svg')},{book:B,page:pg(B,'p0.svg')},{book:A,page:pg(A,'a.wav')},{book:P,page:pg(P,'p0.svg')}]});
      const solo=ctx.virtual.create({title:'Solo',items:[{book:A,page:pg(A,'p1.svg')}]});
      const bm=(id,p)=>({id,page:p.name,y:0.2,t:null,created:Date.now()});
      mix.bookmarks=[bm('m1',mix.pages[0]),bm('m2',mix.pages[3])];P.bookmarks=[bm('c1',P.pages[1])];
      await ctx.persist(mix);await ctx.persist(P);emit('marks',mix);emit('marks',P);return 1`);
    const idOf = (title) => vm(`return byTitle(${JSON.stringify(title)}).id`);
    const mixId = await idOf('Mix'),
      plainId = await idOf('Plain');

    // ---- 书架卡片：虚拟书的封面左上角有实底角标（--virt），「正在阅读」让到它右边；普通的书没有。
    await open('Mix');
    await js('barTitle.click()');
    await wait(() => js('shelf.open'), 'the shelf');
    const card = (title) =>
      `[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.name').textContent===${JSON.stringify(title)})`;
    const TITLES = ['Mix', 'Solo', 'Src A', 'Src B', 'Plain'];
    await wait(
      () =>
        js(
          `${JSON.stringify(TITLES)}.every(t=>[...document.querySelectorAll('#books .book .name')].some(n=>n.textContent===t))`,
        ),
      'the cards',
    );
    const corners = [];
    for (const title of TITLES) {
      const v = await js(
        `(()=>{const v=${card(title)}.querySelector('.virt-corner');return v?v.querySelector('use').getAttribute('href'):null})()`,
      );
      corners.push([title, v]);
    }
    assert.deepEqual(
      corners,
      [
        ['Mix', '#i-book-virtual'],
        ['Solo', '#i-book-virtual'],
        ['Src A', null],
        ['Src B', null],
        ['Plain', null],
      ],
      'Only virtual books carry the badge',
    );
    await settled();
    const look =
      await js(`(()=>{const c=${card('Mix')},v=c.querySelector('.virt-corner'),p=c.querySelector('.pick').getBoundingClientRect(),r=v.getBoundingClientRect(),b=c.querySelector('.badge')?.getBoundingClientRect();
      return {dx:Math.round(r.left-p.left),dy:Math.round(r.top-p.top),w:Math.round(r.width),h:Math.round(r.height),bg:getComputedStyle(v).backgroundColor,reading:b?Math.round(b.left-r.right):null,sameRow:b?Math.abs(b.top-r.top)<10:null,label:v.getAttribute('aria-label')};})()`);
    assert.deepEqual(
      [look.dx, look.dy, look.w, look.h, look.bg, look.label],
      [8, 8, 22, 22, VIRT, 'Virtual book'],
      'The badge is a solid --virt circle in the top-left corner of the cover',
    );
    assert.ok(
      look.reading >= 0 && look.sameRow,
      'The "Reading" tag moves to the right of the badge: ' + JSON.stringify(look),
    );
    await shot('virtmark-shelf');
    // 书详情框（接口直接弹）：虚拟书多一行「虚拟书 · 来自 N 本书」，普通的书没有。
    const peek = (title) =>
      js(
        `(async()=>{const {books}=await import('./src/core/books.mjs');const b=[...books.values()].find(x=>x.title===${JSON.stringify(title)});mvCtx.bookPeek.show(document.querySelector('#books .book'),{book:b});
          const v=document.querySelector('.bp .bp-virt');return [v.hidden,v.textContent,getComputedStyle(v).color];})()`,
      );
    assert.deepEqual(
      await peek('Mix'),
      [false, 'Virtual book · from 3 book(s)', VIRT],
      'The detail card names the virtual book',
    );
    await shot('virtmark-peek');
    assert.equal((await peek('Src A'))[0], true, 'No such line for an ordinary book');
    await js('mvCtx.bookPeek.hide()');
    await js('shelf.close()');

    // ---- 顶部工具栏：虚拟书的书名前有标识，普通的书没有。
    await js('tab.click()');
    await wait(() => js('!bar.hidden&&!bar.getAnimations().length'), 'the toolbar');
    const bar = () =>
      js(`(()=>{const m=document.querySelector('#barTitle .bar-virt'),n=bookTitle.getBoundingClientRect(),r=m.getBoundingClientRect();
        return {hidden:m.hidden,shown:r.width>0,before:r.right<=n.left,color:getComputedStyle(m).color,size:Math.round(r.width)+'x'+Math.round(r.height)};})()`);
    assert.deepEqual(
      await bar(),
      { hidden: false, shown: true, before: true, color: VIRT, size: '20x20' },
      'A virtual book shows the mark before its name',
    );
    await shot('virtmark-toolbar');
    await open('Plain');
    const plainBar = await bar();
    assert.deepEqual([plainBar.hidden, plainBar.shown], [true, false], 'An ordinary book does not');
    await js(`import('./src/reader/toolbar.mjs').then((m)=>m.showBar(false))`);
    await wait(() => js('bar.hidden'), 'the toolbar closes');

    // ---- 阅读区首尾的保险区：邻书里的虚拟书封面左下角带角标；当前书是虚拟书时它的封面也带。
    await wait(() => js('!!reader.querySelector(".edge-zone.top .zone-book")'), 'the top zone');
    const zone = () =>
      js(`(()=>{const z=reader.querySelector('.edge-zone.top');return [...z.querySelectorAll('.zone-book')].map(b=>{const v=b.querySelector('.virt-corner'),c=b.querySelector('.zone-cover').getBoundingClientRect(),r=v?.getBoundingClientRect();
        return [mvCtx.title(mvCtx.books.get(b.dataset.book)),b.classList.contains('cur'),!!v,v?[Math.round(r.left-c.left),Math.round(c.bottom-r.bottom)]:null];});})()`);
    const z1 = await zone();
    assert.deepEqual(
      z1
        .filter((x) => x[2])
        .map((x) => x[0])
        .sort(),
      ['Mix', 'Solo'],
      'Virtual neighbours carry the badge: ' + JSON.stringify(z1),
    );
    assert.deepEqual(z1.find((x) => x[0] === 'Mix')[3], [7, 7], 'Bottom-left of the cover (inside its 1px border)');
    assert.equal(z1.find((x) => x[1])[2], false, 'The current ordinary book has none');
    await open('Mix');
    await wait(() => js('!!reader.querySelector(".edge-zone.top .zone-book.cur")'), 'the top zone again');
    assert.equal((await zone()).find((x) => x[1])[2], true, 'The current virtual book has it');
    await shot('virtmark-zone');

    // ---- 书架书签栏与全屏书架书签：虚拟书的分组带标识。
    await open('Plain');
    await js(`document.querySelector('#bar [data-act="shelfmarks"]').click()`);
    await wait(
      () =>
        js(
          `document.querySelectorAll('#shelfmarks .sm-book[data-book="${mixId}"] .bm-item').length>0&&document.querySelectorAll('#shelfmarks .sm-book[data-book="${plainId}"] .bm-item').length>0`,
        ),
      'the shelf bookmarks bar',
    );
    await settled();
    const dock =
      await js(`[...document.querySelectorAll('#shelfmarks .sm-book')].map(s=>{const v=s.querySelector(':scope>.virt-corner'),r=v?.getBoundingClientRect(),g=s.getBoundingClientRect();
      return [mvCtx.title(mvCtx.books.get(s.dataset.book)),!!v,v?[Math.round(r.left-g.left),Math.round(r.top-g.top),getComputedStyle(v).backgroundColor]:null];})`);
    assert.deepEqual(
      dock.map((x) => x.slice(0, 2)).sort(),
      [
        ['Mix', true],
        ['Plain', false],
      ],
      'The bookmark bar groups: only the virtual book has the badge',
    );
    assert.deepEqual(dock.find((x) => x[0] === 'Mix')[2], [5, 5, VIRT]);
    await shot('virtmark-dock');
    await js('mvCtx.overview.shelfmarks.open()');
    await wait(
      () => js('shelfOverview.open&&shelfOverview.querySelectorAll(".ov-sec").length>=2'),
      'the full-screen bookmarks',
    );
    await settled();
    const ov = await js(
      `[...shelfOverview.querySelectorAll('.ov-sec')].map(s=>{const m=s.querySelector('.ov-sec-head>.virt-mark'),n=s.querySelector('.ov-sec-head strong');return [n.textContent,!m.hidden,!m.hidden&&m.getBoundingClientRect().right<=n.getBoundingClientRect().left,getComputedStyle(m).color];})`,
    );
    assert.deepEqual(
      ov.map((x) => x.slice(0, 3)).sort(),
      [
        ['Mix', true, true],
        ['Plain', false, false],
      ],
      'The full-screen groups: the mark sits before the virtual book name',
    );
    assert.equal(ov.find((x) => x[0] === 'Mix')[3], VIRT);
    await shot('virtmark-overview');
    await js('mvCtx.overview.shelfmarks.close(true)');
    await wait(() => js('!shelfOverview.open'), 'closed');
    await js(`document.querySelector('#bar [data-act="shelfmarks"]').click()`);

    // ---- 播放器面板的播放列表：虚拟书的书名小标题前有标识、书名是 --virt 色，它的项的类型图标同色；行的左侧不画线。
    await js(
      `window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:480px;height:540px;z-index:50';document.body.append(box);window.view=mvCtx.deck.mount(box);const b=[...mvCtx.books.values()].find(x=>x.title==='Src A');mvCtx.media.queue.play({book:b,page:b.pages.find(p=>p.name==='a.wav')});`,
    );
    await vm(`return mvCtx.media.queue.addBook(byTitle('Mix'))`);
    const deck = (code) => js(`(()=>{const W=window,D=box;${code}})()`);
    await wait(() => deck('return D.querySelectorAll(".deck-group").length===2'), 'both book headings');
    await settled();
    const list =
      await deck(`const heads=[...D.querySelectorAll('.deck-group')].map(g=>{const m=g.querySelector('.deck-virt');return [g.textContent,W.getComputedStyle(m).display!=='none',W.getComputedStyle(m).color,W.getComputedStyle(g.children[1]).color];});
      const items=[...D.querySelectorAll('.deck-item')].map(r=>[r.item.book.title,r.classList.contains('virt'),r.classList.contains('current'),W.getComputedStyle(r.querySelector('.deck-mk>.i')).color,W.getComputedStyle(r).boxShadow]);return {heads,items};`);
    assert.deepEqual(
      list.heads.map((x) => x.slice(0, 2)),
      [
        ['Src A', false],
        ['Mix', true],
      ],
      'Only the virtual book heading has the mark',
    );
    assert.equal(list.heads[1][2], VIRT, 'in the --virt colour');
    assert.deepEqual(
      list.heads.map((x) => x[3] === VIRT),
      [false, true],
      'and so is its name',
    );
    assert.deepEqual(
      list.items.map((x) => [x[0], x[1], x[2], x[3] === VIRT, x[4].includes(VIRT)]).sort(),
      [
        ['Mix', true, false, true, false],
        ['Src A', false, true, false, false],
      ],
      'Items of the virtual book have the --virt type icon and no line; the current track has its own outline',
    );
    await js('view.destroy();box.remove()');

    // ---- 批量删除原书：多选 Src A、Src B 删除，确认框数出受影响的虚拟书，确认后虚拟书里来自它们的页（连同书签）一并移除。
    await open('Plain');
    await js('barTitle.click()');
    await wait(() => js('shelf.open'), 'the shelf again');
    await wait(() => js('document.querySelectorAll("#books .book").length===5'), 'five cards');
    const rclick = async (title) => {
      const [x, y] = await js(
        `(()=>{const c=${card(title)};c.scrollIntoView({block:'nearest'});const r=c.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
      );
      await move(x, y);
      for (const type of ['mousePressed', 'mouseReleased'])
        await cdp('Input.dispatchMouseEvent', { type, button: 'right', buttons: 2, clickCount: 1, x, y });
      await delay(30);
    };
    await rclick('Src A');
    await rclick('Src B');
    await wait(() => js('document.querySelectorAll("#books .book.picked").length===2'), 'two picked');
    const del = `[...bulkActions.querySelectorAll('button')].find(b=>b.textContent==='Delete selected books (2)')`;
    const menu = async () => {
      await js('bulkBtn.click()');
      await wait(() => js(`bulkPop.matches(':popover-open')`), 'the batch menu');
    };
    const pages = (title) =>
      vm(
        `const v=byTitle(${JSON.stringify(title)});return {refs:v.pages.map(p=>p.ref.page),marks:(v.bookmarks||[]).map(b=>b.id),parked:(v.parked||[]).length,expired:ctx.expired(v)}`,
      );
    const stored = (title) =>
      js(
        `import('./src/core/store.mjs').then(async({library})=>{const v=(await library('getAll')).find(b=>b.title===${JSON.stringify(title)});return v?{n:v.pages.length,marks:(v.bookmarks||[]).map(b=>b.id)}:null})`,
      );
    // 取消：什么都不变。
    await js('window.asked=[];window.answer=false');
    await menu();
    await js(`${del}.click()`);
    await wait(() => js('window.asked.length===1'), 'asked');
    const asked = await js('window.asked[0]');
    assert.match(asked, /^Delete the records, tags, bookmarks and reading positions of these 2 books\?/);
    assert.match(
      asked,
      /Content taken from these books in 2 virtual books will be removed from them too\./,
      'The box counts the virtual books that draw from the selected books: ' + asked,
    );
    await delay(150);
    assert.deepEqual((await pages('Mix')).refs, ['p0.svg', 'p0.svg', 'a.wav', 'p0.svg'], 'Cancel removes nothing');
    // 确认：两本原书的记录删除，Mix 只剩来自 Plain 的页与它的书签，Solo 没有内容了（空的虚拟书，不算过期）。
    await js('window.answer=true');
    await menu();
    await js(`${del}.click()`);
    await wait(() => vm(`return !byTitle('Src A')&&!byTitle('Src B')`), 'the originals are gone');
    assert.deepEqual(
      [await pages('Mix'), await pages('Solo')],
      [
        { refs: ['p0.svg'], marks: ['m2'], parked: 0, expired: false },
        { refs: [], marks: [], parked: 0, expired: false },
      ],
      'Pages from the deleted books (and the bookmarks on them) leave every virtual book that referred to them',
    );
    await wait(async () => (await stored('Mix'))?.n === 1, 'the removal is saved');
    assert.deepEqual(
      [await stored('Mix'), await stored('Solo'), await stored('Src A')],
      [{ n: 1, marks: ['m2'] }, { n: 0, marks: [] }, null],
      'and the saved records agree',
    );
    return 'the virtual book badge on shelf cards, safety-zone covers, the detail card, the toolbar name, the shelf bookmark groups and the play list; batch-deleting originals removes the referring pages';
  },
);
