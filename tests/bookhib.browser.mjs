// 随书存档（shelf/bookhib.ts、core/bookhib.ts）：书的「更多」菜单里可勾选的「随书存档」、批量菜单里对选中的书一次开 / 关，
// 写到书根的 hibako.hib / 包旁的 <包名>.hib（zip 容器，core/hib.ts），改动后按时机重写（别的窗口切到后台时经通道转告、立刻写），只有派生数据变了不写；
// 写 .hib 不算内容变了（刷新照旧「已是最新」，文件夹时间、页表不变）；压缩包书没有包所在文件夹的句柄时请用户选一次（核对其中有这个包），
// 选错了不开启；以一个根文件夹为根的合并作品写在根上；虚拟书不提供；关掉后不再写、文件留着；写不了（没有写权限）记为待写，
// 「补写随书存档…」申请后立刻写；上次没写成的在下次启动约 10 秒后补写；启用新文件包用的 enableBookHib 直接写。
// 浏览器的选择框换成返回 OPFS 里测试自己建的目录；只用测试生成的临时数据（OPFS），不碰真实目录。
import assert from 'node:assert/strict';
import { browserTest, answerConfirm } from './harness.mjs';
import { makeZip } from './packfix.mjs';

const svg = (h, color) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="' +
  h +
  '"><rect width="100%" height="100%" fill="' +
  color +
  '"/></svg>';
const b64 = (buf) => Buffer.from(buf).toString('base64');

const HELPERS = `(()=>{
  window.dirOf=async(path,create=false)=>{let d=await navigator.storage.getDirectory();for(const part of path.split('/').filter(Boolean))d=await d.getDirectoryHandle(part,{create});return d;};
  window.put=async(path,data)=>{const parts=path.split('/'),name=parts.pop(),d=await dirOf(parts.join('/'),true);
    const w=await (await d.getFileHandle(name,{create:true})).createWritable();await w.write(data);await w.close();};
  window.put64=(path,s)=>{const bin=atob(s),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);return put(path,u8);};
  window.has=async path=>{const parts=path.split('/'),name=parts.pop();try{await (await dirOf(parts.join('/'))).getFileHandle(name);return true;}catch{return false;}};
  window.byTitle=t=>[...mvCtx.books.values()].find(b=>b.title===t);
  window.notes=[];new MutationObserver(()=>notes.push(notice.textContent)).observe(notice,{childList:true,characterData:true,subtree:true});
  window.hibAt=async path=>{const {openHib}=await import('./src/core/hib.ts'),{openZip}=await import('./src/pack/zip.ts');
    const parts=path.split('/'),name=parts.pop();let f;try{f=await (await (await dirOf(parts.join('/'))).getFileHandle(name)).getFile();}catch{return null;}
    const box=await openHib(openZip,f);return box&&box.hib;};
  window.pick=async(path,how)=>{const d=await dirOf(path);window.showDirectoryPicker=async()=>d;document.querySelector('#shelf [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});(how==='one'?addOne:addMany).click();return 1;};
  // 书的「更多」菜单：打开后返回各项 [文字, role, aria-checked]。
  window.cardOf=id=>[...document.querySelectorAll('#books .book')].find(c=>c.dataset.id===id);
  window.menuOf=async id=>{if(cardMenu.matches(':popover-open'))cardMenu.hidePopover();__hover(cardOf(id)).querySelector('.actions .more').click();
    await new Promise(r=>{const w=()=>cardMenu.matches(':popover-open')?r():setTimeout(w,10);w();});
    return [...cardMenu.querySelectorAll('[role^=menuitem]')].map(x=>[x.textContent,x.getAttribute('role'),x.getAttribute('aria-checked')]);};
  window.menuClick=text=>[...cardMenu.querySelectorAll('[role^=menuitem]')].find(x=>x.textContent===text).click();
  // 别的窗口切到后台（经通道 'mv-bookhib' 转告持锁的窗口立刻写；本窗口的 pagehide 会让阅读区改写当前书的位置，这里不用它）。
  window.flushAll=()=>{const c=new BroadcastChannel('mv-bookhib');c.postMessage({type:'flush'});c.close();};
  window.pendingOf=()=>JSON.parse(localStorage.getItem('mv-hibPending')||'null');
  return 1;})()`;

await browserTest({ name: 'bookhib' }, async ({ js, wait, reopen, cdp, origin }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  await js(HELPERS);
  await js(answerConfirm(true));
  await js('barTitle.click()');
  await wait(() => js('shelf.open'), 'the shelf');
  const count = () => js('mvCtx.books.size');

  // ---- 书：Folio（单文件夹）、Duo（以 Duo 为根的合并作品）、Work（压缩包）、Mix（虚拟书）----
  await js(
    `(async()=>{
    await put('lib/Folio/1.svg',svg(420,'#a33'));await put('lib/Folio/2.svg',svg(900,'#33a'));
    await put('lib/Duo/Vol 1/1.svg',svg(430,'#3a3'));await put('lib/Duo/Vol 2/1.svg',svg(450,'#aa3'));
    await dirOf('wrong',true);await put('wrong/Other.zip','x');
  })()`.replace(/svg\((\d+),'(#\w+)'\)/g, (_, h, c) => JSON.stringify(svg(+h, c))),
  );
  const zip = makeZip([
    { name: 'p1.svg', data: svg(460, '#a3a'), method: 'store' },
    { name: 'p2.svg', data: svg(470, '#333'), method: 'store' },
  ]);
  await js(`put64('pk/Work.zip',${JSON.stringify(b64(zip))})`);
  await js(`pick('lib/Folio','many')`);
  await wait(async () => (await count()) === 1, 'Folio');
  await js(`pick('lib/Duo','one')`);
  await wait(async () => (await count()) === 2, 'Duo');
  await js(`pick('pk','many')`);
  await wait(async () => (await count()) === 3, 'Work');
  const ids = await js(`(async()=>{
    const F=byTitle('Folio'),D=byTitle('Duo'),W=byTitle('Work');
    const M=mvCtx.virtual.create({title:'Mix',items:[{book:F,page:F.pages[0]}]});
    F.bookmarks=[{id:'bf1',page:'2.svg',f:.4,created:1}];D.bookmarks=[{id:'bd1',page:'Vol 2/1.svg',f:.5,created:2}];
    W.bookmarks=[{id:'bw1',page:'p2.svg',f:.6,created:3}];
    for(const b of [F,D,W,M])await mvCtx.persist(b);
    mvCtx.redrawShelf();return {F:F.id,D:D.id,W:W.id,M:M.id};})()`);
  await wait(() => js(`!!cardOf('${ids.M}')`), 'the cards');

  // ---- 1. 菜单：可勾选的「随书存档」；虚拟书没有 ----
  let items = await js(`menuOf('${ids.F}')`);
  assert.deepEqual(
    items.find((x) => x[0] === '随书存档'),
    ['随书存档', 'menuitemcheckbox', 'false'],
  );
  assert.equal(items.at(-1)[0], '删除记录', 'Delete stays last');
  assert.ok(!(await js(`menuOf('${ids.M}')`)).some((x) => x[0] === '随书存档'), 'Virtual books have no switch');
  await js(`menuOf('${ids.F}')`);
  await js(`menuClick('随书存档')`);
  await wait(() => js(`hibAt('lib/Folio/hibako.hib').then(h=>!!h)`), 'hibako.hib of Folio');
  let hib = await js(`hibAt('lib/Folio/hibako.hib')`);
  assert.equal(hib.id, ids.F);
  assert.deepEqual(hib.book.bookmarks, [{ id: 'bf1', file: '2.svg', f: 0.4, created: 1 }]);
  assert.equal(await js(`mvCtx.books.get('${ids.F}').hibSync`), true);
  assert.ok((await js('notes')).some((n) => n.startsWith('已开启随书存档')));
  items = await js(`menuOf('${ids.F}')`);
  assert.equal(items.find((x) => x[0] === '随书存档')[2], 'true', 'Checked now');
  await js('cardMenu.hidePopover()');

  // ---- 2. 改动：书签（soon）、阅读位置（late）切到后台时写；只有派生数据变了不写 ----
  const saved = async (path) => (await js(`hibAt('${path}')`))?.saved;
  let was = await saved('lib/Folio/hibako.hib');
  await js(`(async()=>{const F=mvCtx.books.get('${ids.F}');F.bookmarks.push({id:'bf2',page:'1.svg',f:.1,created:4});await mvCtx.persist(F);
    mvCtx.put('pos:'+F.id,{name:'2.svg',f:.25});})()`);
  await new Promise((r) => setTimeout(r, 300));
  await js('flushAll()');
  await wait(async () => (await saved('lib/Folio/hibako.hib')) !== was, 'rewritten after the change');
  hib = await js(`hibAt('lib/Folio/hibako.hib')`);
  assert.deepEqual(
    hib.book.bookmarks.map((m) => m.id),
    ['bf1', 'bf2'],
  );
  assert.deepEqual(hib.pos, { file: '2.svg', f: 0.25 });
  was = hib.saved;
  await js(
    `(async()=>{const F=mvCtx.books.get('${ids.F}');F.pages[0].w=301;F.pages[0].h=421;await mvCtx.persist(F);})()`,
  );
  await new Promise((r) => setTimeout(r, 500));
  await js('flushAll()');
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await saved('lib/Folio/hibako.hib'), was, 'Derived data alone does not rewrite');

  // ---- 3. 写 .hib 不算内容变了 ----
  const before = await js(
    `(()=>{const F=mvCtx.books.get('${ids.F}');return {t:F.folderTime??null,pages:F.pages.map(p=>p.name)};})()`,
  );
  await js(`notes.length=0;import('./src/shelf/refresh.ts').then(m=>m.refreshAll(true))`);
  await wait(() => js(`notes.includes('内容已是最新')`), 'refresh finds nothing new');
  assert.deepEqual(
    await js(
      `(()=>{const F=mvCtx.books.get('${ids.F}');return {t:F.folderTime??null,pages:F.pages.map(p=>p.name)};})()`,
    ),
    before,
  );

  // ---- 4. 压缩包：没有包所在文件夹时请用户选，选错了不开启，选对了写在包旁 ----
  await js(`(async()=>{const d=await dirOf('wrong');window.showDirectoryPicker=async()=>d;})()`);
  await js(`notes.length=0;menuOf('${ids.W}').then(()=>menuClick('随书存档'))`);
  await wait(() => js(`notes.includes('所选文件夹里没有「Work.zip」')`), 'the wrong folder is refused');
  assert.equal(await js(`mvCtx.books.get('${ids.W}').hibSync`), undefined);
  assert.ok(
    (await js('asked')).some((q) => q.includes('Work.zip')),
    'The user is told which folder to choose',
  );
  await js(`(async()=>{const d=await dirOf('pk');window.showDirectoryPicker=async()=>d;})()`);
  await js(`menuOf('${ids.W}').then(()=>menuClick('随书存档'))`);
  await wait(() => js(`hibAt('pk/Work.zip.hib').then(h=>!!h)`), 'Work.zip.hib next to the pack');
  hib = await js(`hibAt('pk/Work.zip.hib')`);
  assert.equal(hib.id, ids.W);
  assert.equal(
    hib.pack,
    await js(`mvCtx.books.get('${ids.W}').sources[0].locator.fingerprint.split(':').slice(0,2).join(':')`),
  );
  assert.deepEqual(hib.book.bookmarks[0].file, 'p2.svg');
  assert.equal(
    await js(
      `import('./src/core/store.ts').then(async({storage})=>(await storage().books.get('${ids.W}')).sources[0].parent?.name)`,
    ),
    'pk',
    'The parent folder is stored with the book',
  );

  // ---- 5. 以根文件夹为根的合并作品：写在根上，路径相对根 ----
  await js(`menuOf('${ids.D}').then(()=>menuClick('随书存档'))`);
  await wait(() => js(`hibAt('lib/Duo/hibako.hib').then(h=>!!h)`), 'hibako.hib of Duo');
  hib = await js(`hibAt('lib/Duo/hibako.hib')`);
  assert.deepEqual(hib.book.bookmarks[0].file, 'Vol 2/1.svg');

  // ---- 6. 写不了：记为待写，菜单里有「补写随书存档…」，申请后立刻写 ----
  // 像浏览器重启后：查询为 prompt，申请过一次之后才是 granted。
  await js(
    `(()=>{const f=mvCtx.host.files;window.realAccess??=f.writeAccess;window.allowed=false;f.writeAccess=async(d,ask)=>ask?(allowed=true,realAccess(d,ask)):allowed?realAccess(d,false):'prompt';})()`,
  );
  was = await saved('lib/Duo/hibako.hib');
  await js(`(async()=>{const D=mvCtx.books.get('${ids.D}');D.tags=['x'];await mvCtx.persist(D);})()`);
  await new Promise((r) => setTimeout(r, 300));
  await js('flushAll()');
  await wait(async () => (await js('pendingOf()'))?.f?.includes(ids.D), 'Duo waits');
  assert.equal(await saved('lib/Duo/hibako.hib'), was, 'Not written without permission');
  items = await js(`menuOf('${ids.D}')`);
  assert.ok(items.some((x) => x[0] === '补写随书存档…'));
  await js(`notes.length=0;menuClick('补写随书存档…')`);
  await wait(() => js(`notes.includes('已写入随书存档')`), 'written on request');
  assert.deepEqual((await js(`hibAt('lib/Duo/hibako.hib')`)).book.tags, ['x']);
  assert.ok(!(await js('pendingOf()'))?.u?.includes(ids.D), 'Duo is not pending any more');

  // ---- 7. 关掉：不再写，文件留着 ----
  await js(`menuOf('${ids.F}').then(()=>menuClick('随书存档'))`);
  await wait(() => js(`mvCtx.books.get('${ids.F}').hibSync===undefined`), 'turned off');
  was = await saved('lib/Folio/hibako.hib');
  await js(`(async()=>{const F=mvCtx.books.get('${ids.F}');F.tags=['y'];await mvCtx.persist(F);})()`);
  await new Promise((r) => setTimeout(r, 300));
  await js('flushAll()');
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await saved('lib/Folio/hibako.hib'), was, 'Not written once off; the file stays');

  // ---- 8. 批量：选中的书一次开 / 关 ----
  const bulkItem = () =>
    js(`(async()=>{bulkBtn.click();await new Promise(r=>{const w=()=>bulkPop.matches(':popover-open')?r():setTimeout(w,10);w();});
      const b=[...bulkActions.querySelectorAll('button')].find(x=>x.textContent.startsWith('随书存档'));return b&&[b.textContent,b.getAttribute('aria-pressed')];})()`);
  const pickCard = (id) =>
    js(`cardOf('${id}').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
  assert.equal(await bulkItem(), undefined, 'Only for selected books');
  await js('bulkPop.hidePopover()');
  await pickCard(ids.F);
  await pickCard(ids.W);
  await pickCard(ids.M);
  assert.deepEqual(await bulkItem(), ['随书存档 2', 'false'], 'The virtual book is left out');
  await js(`[...bulkActions.querySelectorAll('button')].find(x=>x.textContent.startsWith('随书存档')).click()`);
  await wait(() => js(`mvCtx.books.get('${ids.F}').hibSync===true`), 'Folio on again');
  await wait(async () => (await saved('lib/Folio/hibako.hib')) !== was, 'written when turned on');
  assert.deepEqual(await bulkItem(), ['随书存档 2', 'true']);
  await js(`[...bulkActions.querySelectorAll('button')].find(x=>x.textContent.startsWith('随书存档')).click()`);
  await wait(() => js(`!mvCtx.books.get('${ids.F}').hibSync&&!mvCtx.books.get('${ids.W}').hibSync`), 'both off');

  // ---- 9. 启用新文件包之后：enableBookHib 直接写（不问） ----
  await js(`(async()=>{await (await dirOf('lib/Folio')).removeEntry('hibako.hib');
    await (await import('./src/shelf/bookhib.ts')).enableBookHib([mvCtx.books.get('${ids.F}'),mvCtx.books.get('${ids.M}')]);})()`);
  assert.equal(await js(`has('lib/Folio/hibako.hib')`), true);
  assert.equal(await js(`mvCtx.books.get('${ids.M}').hibSync`), undefined, 'Not for a virtual book');

  // ---- 10. 上次没写成的：下次启动约 10 秒后补写 ----
  await js(
    `(()=>{const f=mvCtx.host.files;window.allowed=false;f.writeAccess=async(d,ask)=>ask?(allowed=true,realAccess(d,ask)):allowed?realAccess(d,false):'prompt';})()`,
  );
  await js(`(async()=>{const D=mvCtx.books.get('${ids.D}');D.tags=['z'];await mvCtx.persist(D);})()`);
  await new Promise((r) => setTimeout(r, 300));
  await js('flushAll()');
  await wait(async () => (await js('pendingOf()'))?.f?.includes(ids.D), 'Duo waits again');
  await reopen();
  await cdp('Page.navigate', { url: origin });
  await wait(() => js('!!window.mvCtx?.started'), 'the app again');
  await js(HELPERS);
  await wait(
    async () => (await js(`hibAt('lib/Duo/hibako.hib')`))?.book.tags?.[0] === 'z',
    'written after the restart',
    20000,
  );
  assert.equal(await js('pendingOf()'), null);
  return 'menu switch, bulk on / off, folder / pack / merged targets, timing, refresh untouched, pending and retry, restart';
});
