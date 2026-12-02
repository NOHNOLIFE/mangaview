// 虚拟书底座端到端测试：打开与滚动、缩略图、媒体、书签、删除原书的确认与移除、引用失效与恢复、排序对话框的限制、隐藏的入口、空虚拟书的提示、多窗口。
// 独立临时配置 + OPFS 里生成的测试图与音频，不读取用户的任何数据。
import assert from 'node:assert/strict';
import { openBrowser, answerConfirm } from './harness.mjs';

const t = await openBrowser({ name: 'virtual', lang: 'en-US', media: true, autoplay: true });
const { js, wait, delay, port, origin } = t;
try {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  await js(answerConfirm(true));
  // OPFS 里生成两个文件夹（Src A：6 张图 + 一段音频；Src B：4 张图）。
  await js(`(async()=>{
    const root=await navigator.storage.getDirectory();
    const svg=(c)=>'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="'+c+'"/></svg>';
    for(const [name,n,wav] of [['Src A',6,true],['Src B',4,false]]){
      const dir=await root.getDirectoryHandle(name,{create:true});
      for(let i=0;i<n;i++) await mvMedia.write(dir,'p'+i+'.svg',new Blob([svg('hsl('+(i*53+(wav?0:120))+',55%,38%)')]));
      if(wav) await mvMedia.write(dir,'p9.wav',mvMedia.wav({seconds:3}));
    }
  })()`);
  const add = async (name) => {
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('${name}');window.showDirectoryPicker=async()=>dir;
      document.querySelector('${name === 'Src A' ? '#empty' : '#bar'} [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`bookTitle.textContent==='${name}'`));
  };
  await add('Src A');
  await add('Src B');
  // 在页面里执行 code（可用 books、select、ctx、byTitle）。
  const vm = (code) =>
    js(`(async()=>{const {books}=await import('./src/core/books.ts');const {select}=await import('./src/reader/session.ts');const ctx=window.mvCtx;
      const byTitle=(s)=>[...books.values()].find(b=>b.title===s);${code}})()`);
  const refs = (title) => vm(`return byTitle(${JSON.stringify(title)}).pages.map(p=>p.ref?.page)`);

  // ---- 创建：作为普通的书出现，只有手动顺序、没有源。
  const made = await vm(`const A=byTitle('Src A'),B=byTitle('Src B');
    const a=(n)=>A.pages.find(p=>p.name===n),b=(n)=>B.pages.find(p=>p.name===n);
    const v=ctx.virtual.create({title:'Mix',items:[{book:A,page:a('p1.svg')},{book:B,page:b('p0.svg')},{book:A,page:a('p3.svg')},{book:A,page:a('p9.wav')}]});
    select(v);
    return {is:ctx.virtual.is(v),n:v.pages.length,sources:v.sources.length,ordered:v.ordered,sort:v.sort,lost:ctx.virtual.lost(v)}`);
  assert.deepEqual(
    [made.is, made.n, made.sources, made.ordered, made.sort, made.lost],
    [true, 4, 0, 'manual', null, 0],
    'A virtual book is an ordinary book with manual order',
  );
  assert.deepEqual(
    await refs('Mix'),
    ['p1.svg', 'p0.svg', 'p3.svg', 'p9.wav'],
    'Pages keep the order they were added in',
  );
  await wait(() => js('bookTitle.textContent==="Mix"'));
  // 打开、排版：页按引用的原页取图，图能加载，能滚动。
  await wait(
    () =>
      js(
        `document.querySelectorAll('#reader .page img').length>=2&&[...document.querySelectorAll('#reader .page img')].every(i=>i.naturalHeight===1120)`,
      ),
    'virtual pages show the original images',
  );
  assert.equal(await js('reader.scrollHeight>reader.clientHeight'), true, 'It scrolls like any book');
  await js('reader.scrollTop=reader.scrollHeight');
  await wait(
    () => js(`(document.querySelector('#reader .page audio')?.readyState??0)>=1`),
    'the audio page loads the original file',
  );
  await js('reader.scrollTop=0');
  // 缩略图的键与原页相同（同一张图只做一份小图）。
  assert.equal(
    await vm(
      `const {pageKey}=await import('./src/reader/thumbs.ts');const A=byTitle('Src A'),v=byTitle('Mix');return pageKey(v,v.pages[0])===pageKey(A,A.pages.find(p=>p.name==='p1.svg'))`,
    ),
    true,
    'A virtual page shares the original page thumbnail key',
  );

  // ---- 移除页：书签随页，其余保留。
  await vm(
    `const v=byTitle('Mix');v.bookmarks=[{id:'bm1',page:v.pages[0].name,y:0.2,t:null,created:Date.now()},{id:'bm2',page:v.pages[2].name,y:0.4,t:null,created:Date.now()}];ctx.virtual.remove(v,[v.pages[2].name]);return 1`,
  );
  assert.deepEqual(await refs('Mix'), ['p1.svg', 'p0.svg', 'p9.wav']);
  assert.deepEqual(
    await vm(`return byTitle('Mix').bookmarks.map(b=>b.id)`),
    ['bm1'],
    'Bookmarks on a removed page go with it',
  );

  // ---- 移动：音频页移到最前，页序随之变化并保存。
  assert.deepEqual(
    await vm(`const v=byTitle('Mix');ctx.virtual.move(v,[v.pages[2].name],'start');return v.pages.map(p=>p.ref.page)`),
    ['p9.wav', 'p1.svg', 'p0.svg'],
  );
  await wait(
    async () =>
      (await js(
        `import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).find(b=>b.title==='Mix').pages.map(p=>p.ref.page).join())`,
      )) === 'p9.wav,p1.svg,p0.svg',
    'The order is saved',
  );

  // ---- 删除原书（Src B）：确认框说明虚拟书里来自这本书的内容会一并移除；确认后引用页移除。
  await js(
    `window.asked=[];window.mvDel=import('./src/core/books.ts').then(({books})=>mvCtx.actions.remove([...books.values()].find(b=>b.title==='Src B')))`,
  );
  await wait(() => js('window.asked.length>0'));
  const asked = await js('window.asked[0]');
  assert.match(asked, /1 virtual books?/i, 'The confirm box counts the affected virtual books: ' + asked);
  assert.match(asked, /removed/i);
  await wait(() => vm(`return !byTitle('Src B')`));
  assert.deepEqual(await refs('Mix'), ['p9.wav', 'p1.svg'], 'Pages from the deleted book leave the virtual book');

  // ---- 引用失效与恢复：原书过期后页移到 parked（记录保留），恢复后回到原位。
  const gone = await vm(`const A=byTitle('Src A'),v=byTitle('Mix');
    for(const s of A.sources)s.missing=true;ctx.virtual.settle();
    return {pages:v.pages.length,parked:(v.parked||[]).length,lost:ctx.virtual.lost(v),expired:ctx.expired(v)}`);
  assert.deepEqual(
    gone,
    { pages: 0, parked: 2, lost: 2, expired: true },
    'All references lost: the book is expired and keeps its records',
  );
  await js('mvCtx.actions.shelf()');
  await wait(() => js('shelf.open'));
  await wait(() => js('!document.querySelector("#views [data-view=expired]").hidden'), 'the expired tab appears');
  await js('document.querySelector("#views [data-view=expired]").click()');
  await wait(() =>
    js(
      `[...document.querySelectorAll('#books .book')].some(b=>b.querySelector('.pick').getAttribute('aria-label')==='Mix')`,
    ),
  );
  assert.equal(
    await js(
      `(()=>{const card=[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.pick').getAttribute('aria-label')==='Mix');return card.querySelector('use[href="#i-link"]')?'restore':'none'})()`,
    ),
    'none',
    'An expired virtual book has no restore button',
  );
  await js('shelf.close()');
  const back = await vm(`const A=byTitle('Src A'),v=byTitle('Mix');
    for(const s of A.sources)delete s.missing;ctx.virtual.settle();
    return {pages:v.pages.map(p=>p.ref.page),parked:(v.parked||[]).length,lost:ctx.virtual.lost(v)}`);
  assert.deepEqual(
    back,
    { pages: ['p9.wav', 'p1.svg'], parked: 0, lost: 0 },
    'References come back in their place when the original does',
  );

  // ---- 排序对话框：虚拟书的「本书」范围里全部选项不可用（aria-disabled + 变暗），点击给出原因，不切换。
  await vm(`select(byTitle('Mix'));return 1`);
  await wait(() => js('bookTitle.textContent==="Mix"'));
  await js('document.querySelector("#bar [data-act=sort]").click()');
  await wait(() => js('sortOptions.open'));
  const opts = await js(
    `[...sortOptions.querySelectorAll('[data-mode]')].map(b=>[b.getAttribute('aria-disabled'),b.title,getComputedStyle(b).opacity<1,b.getAttribute('aria-pressed')])`,
  );
  assert.ok(opts.length >= 6);
  for (const [dis, title, dim, pressed] of opts) {
    assert.equal(dis, 'true', 'Every option is aria-disabled');
    assert.equal(title, 'Virtual books keep a manual order. Arrange it in the full-screen thumbnails');
    assert.equal(dim, true, 'and dimmed');
    assert.equal(pressed, 'false', 'None is shown as chosen');
  }
  await js('sortOptions.querySelector("[data-mode=nameDesc]").click()');
  await wait(() => js('document.getElementById("notice").textContent.startsWith("Virtual books keep a manual order")'));
  assert.equal(await js('sortOptions.open'), true, 'The dialog stays open');
  assert.equal(await vm(`return byTitle('Mix').sort`), null, 'The book keeps no sort');
  await js('sortOptions.querySelector("[data-scope=global]").click()');
  assert.equal(
    await js('sortOptions.querySelector("[data-mode=nameDesc]").getAttribute("aria-disabled")'),
    null,
    'The default scope stays usable',
  );
  await js('sortOptions.close()');

  // ---- 工具栏的刷新按钮在虚拟书上隐藏，在普通的书上显示。
  assert.equal(
    await js('document.querySelector("#bar [data-act=refresh]").hidden'),
    true,
    'Refresh is hidden for a virtual book',
  );
  await vm(`select(byTitle('Src A'));return 1`);
  await wait(() => js('bookTitle.textContent==="Src A"'));
  await wait(
    () => js('document.querySelector("#bar [data-act=refresh]").hidden===false'),
    'Refresh shows for an ordinary book',
  );

  // ---- 空虚拟书：空状态 + 「标记范围」的用法提示；它不算过期。
  await vm(`const e=ctx.virtual.create({title:'Empty'});select(e);return 1`);
  await wait(() => js('bookTitle.textContent==="Empty"'));
  await wait(() => js('!document.getElementById("virtualEmpty").hidden'), 'the empty hint shows');
  assert.match(await js('document.getElementById("virtualEmpty").textContent'), /Mark a range/);
  assert.equal(await vm(`return ctx.expired(byTitle('Empty'))`), false, 'An empty virtual book is not expired');
  await vm(`const e=byTitle('Empty'),A=byTitle('Src A');ctx.virtual.append(e,[{book:A,page:A.pages[0]}]);return 1`);
  await wait(() => js('document.getElementById("virtualEmpty").hidden'), 'the hint goes away once it has a page');

  // ---- 多窗口：另一个窗口里的虚拟书随这个窗口的改动更新。
  await delay(300);
  const target = await (await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  const pending = new Map();
  let id = 0;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) pending.get(m.id)?.(m);
  };
  const send = (method, params = {}) =>
    new Promise((r) => (pending.set(++id, r), ws.send(JSON.stringify({ id, method, params }))));
  const js2 = async (expression) =>
    (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: "Object.defineProperty(navigator,'languages',{value:['en-US']});",
  });
  await send('Page.navigate', { url: origin });
  await wait(
    () =>
      js2(
        'document.readyState==="complete"&&!!document.querySelector("#bookTitle")&&document.querySelector("#bookTitle").textContent!=="MangaView"',
      ),
    'the second window boots',
  );
  const count = () =>
    js2(`import('./src/core/books.ts').then(({books})=>[...books.values()].find(b=>b.title==='Empty')?.pages.length)`);
  assert.equal(await count(), 1);
  await vm(`const e=byTitle('Empty'),A=byTitle('Src A');ctx.virtual.append(e,[{book:A,page:A.pages[2]}]);return 1`);
  await wait(async () => (await count()) === 2, 'the other window sees the new page');
  ws.close();

  t.pass(
    'virtual book: create / open / scroll / audio / thumbnail key, move and remove, deleting the original (confirm + removal), lost references and recovery, sort dialog limits, refresh hidden, empty hint, multi-window',
  );
} finally {
  await t.close();
}
