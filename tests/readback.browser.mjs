// 添加时读回随书存档（.hib）：存档划定书的边界（含 hibako.hib 的文件夹连同子文件夹是一本书）、按 id 的三种情况（新建并套用、文件仍在作为新书、已过期则接回），
// 「添加为单个作品」时复制各卷原来的书签，重命名书的输入框随输入换全角。用独立临时配置和 OPFS 里生成的测试数据。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
const t = await openBrowser({ name: 'readback', lang: 'zh-CN' });
const { cdp, js, wait } = t;
try {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  await js(`window.mk=async(root,name,n,color)=>{let d=await navigator.storage.getDirectory();for(const part of root.split('/'))d=await d.getDirectoryHandle(part,{create:true});d=await d.getDirectoryHandle(name,{create:true});
    for(let i=1;i<=n;i++){const w=await (await d.getFileHandle(i+'.svg',{create:true})).createWritable();await w.write('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="'+(400+i)+'"><rect width="100%" height="100%" fill="'+color+'"/></svg>');await w.close();}};
    window.dirOf=async path=>{let d=await navigator.storage.getDirectory();for(const part of path.split('/'))d=await d.getDirectoryHandle(part,{create:true});return d;};
    window.hib=async(path,o)=>{const w=await (await (await dirOf(path)).getFileHandle('hibako.hib',{create:true})).createWritable();await w.write(JSON.stringify({app:'HiBako',kind:'book',format:1,schemaVersion:1,saved:1,version:'test',...o}));await w.close();};
    window.rm=async path=>{const parts=path.split('/'),name=parts.pop();const d=await dirOf(parts.join('/'));await d.removeEntry(name,{recursive:true});};
    window.records=()=>import('./src/core/store.ts').then(({storage})=>storage().books.getAll());
    window.byId=async id=>(await records()).find(b=>b.id===id);
    window.byTitle=async t=>(await records()).find(b=>b.title===t);`);
  const open = async () => {
    if (!(await js('shelf.open'))) await js(`barTitle.click()`);
    await wait(() => js('shelf.open'));
  };
  const pick = (path, how = 'many') =>
    js(
      `(async()=>{const d=await dirOf(${JSON.stringify(path)});window.showDirectoryPicker=async()=>d;document.querySelector('#shelf [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});${how === 'one' ? 'addOne' : 'addMany'}.click();})()`,
    );
  const count = async () => (await js('records()')).length;
  const notice = (text) => wait(() => js(`notice.textContent.includes(${JSON.stringify(text)})`), text);
  await open();

  // 1. 库里没有：新建（沿用存档的 id）并套用书名、标签、书签与阅读位置；.hib 不是页。
  await js(`(async()=>{await mk('e','Exp',2,'red');await hib('e/Exp',{id:'hib-new',updatedAt:1000,
    book:{title:'Exp',name:'Shown',tags:['t1'],sort:null,bookmarks:[{id:'k1',file:'2.svg',f:.4,created:1}],mediaPos:[],subPick:[],pages:[]},pos:{file:'2.svg',f:.25}});})()`);
  await pick('e/Exp');
  await wait(async () => !!(await js("byId('hib-new')")));
  let r = await js("byId('hib-new')");
  assert.equal(r.title, 'Exp');
  assert.equal(r.name, 'Shown');
  assert.deepEqual(r.tags, ['t1']);
  assert.deepEqual(
    r.pages.map((p) => p.name),
    ['1.svg', '2.svg'],
  );
  assert.deepEqual(
    r.bookmarks.map((m) => m.id + ':' + m.page + ':' + m.f),
    ['k1:2.svg:0.4'],
  );
  assert.deepEqual(await js("mvCtx.get('pos:hib-new')"), { name: '2.svg', f: 0.25 });

  // 2. 含 hibako.hib 的文件夹连同其下各卷是一本合并作品（「添加」也不拆成多本），存档里的路径换回「卷/文件名」。
  await js(`(async()=>{await mk('e/M','Vol 1',2,'blue');await mk('e/M','Vol 2',1,'green');await hib('e/M',{id:'hib-m',updatedAt:1000,
    book:{title:'M',tags:[],sort:null,bookmarks:[{id:'k2',file:'Vol 2/1.svg',f:.5,created:1}],mediaPos:[],subPick:[],pages:[]}});})()`);
  await pick('e/M');
  await wait(async () => !!(await js("byId('hib-m')")));
  r = await js("byId('hib-m')");
  assert.equal(await count(), 2, 'one book for the whole exported folder');
  assert.equal(r.title, 'M');
  assert.deepEqual(
    r.sources.map((s) => s.key),
    ['Vol 1', 'Vol 2'],
  );
  assert.deepEqual(
    r.bookmarks.map((m) => m.page),
    ['Vol 2/1.svg'],
  );

  // 3. 同 id 的书文件仍在：作为新书添加（新 id），提示来自同一本书。
  await js(`(async()=>{await mk('e','Copy',2,'red');await hib('e/Copy',{id:'hib-new',updatedAt:1000,
    book:{title:'Exp',name:'Shown',tags:['t1'],sort:null,bookmarks:[],mediaPos:[],subPick:[],pages:[]}});})()`);
  await pick('e/Copy');
  await wait(async () => (await count()) === 3);
  r = await js("byTitle('Copy')");
  assert.notEqual(r.id, 'hib-new');
  assert.equal(r.name, 'Shown');
  await notice('与《Shown》来自同一本书');

  // 4. 同 id 的书已过期：接回那本书（换源）；存档较新时整份采用并提示，库里的较新时只接回、不采用。
  const expire = async (name) => {
    await js(`mk('o',${JSON.stringify(name)},2,'gray')`);
    const n = await count();
    await pick('o/' + name);
    await wait(async () => (await count()) === n + 1);
    const rec = await js(`byTitle(${JSON.stringify(name)})`);
    await js(`rm('o/${name}')`);
    await wait(() => js(`!document.querySelector('#shelf [data-act="refresh"]').disabled`));
    await js(`document.querySelector('#shelf [data-act="refresh"]').click()`);
    await wait(() => js(`mvCtx.expired(mvCtx.books.get('${rec.id}'))`), 'expired');
    return rec;
  };
  const older = await expire('Orig');
  await js(`(async()=>{await mk('o','Back',2,'gray');await hib('o/Back',{id:${JSON.stringify(older.id)},updatedAt:${older.updatedAt + 1e6},
    book:{title:'Orig',tags:['back'],sort:null,bookmarks:[{id:'kb',file:'1.svg',f:.5,created:1}],mediaPos:[],subPick:[],pages:[]}});})()`);
  let n = await count();
  await pick('o/Back');
  await notice('已按随书存档更新《Orig》');
  r = await js(`byId('${older.id}')`);
  assert.equal(await count(), n, 'relinked, not added');
  assert.equal(r.title, 'Back');
  assert.equal(r.name, 'Orig', 'the original title stays the display name');
  assert.equal(r.sources[0].title, 'Back');
  assert.equal(await js(`mvCtx.expired(mvCtx.books.get('${older.id}'))`), false);
  assert.deepEqual(r.tags, ['back']);
  assert.deepEqual(
    r.bookmarks.map((m) => m.page),
    ['1.svg'],
  );
  const newer = await expire('Kept');
  await js(`(async()=>{const b=mvCtx.books.get('${newer.id}');b.tags=['mine'];await mvCtx.persist(b);
    await mk('o','Kept2',2,'gray');await hib('o/Kept2',{id:'${newer.id}',updatedAt:1,book:{title:'Kept',tags:['old'],sort:null,bookmarks:[],mediaPos:[],subPick:[],pages:[]}});})()`);
  n = await count();
  await pick('o/Kept2');
  await wait(async () => (await js(`byId('${newer.id}')`)).title === 'Kept2');
  r = await js(`byId('${newer.id}')`);
  assert.equal(await count(), n);
  assert.deepEqual(r.tags, ['mine'], 'the library copy is newer: the archive is not taken over');

  // 5. 添加为单个作品：库里那本书的书签与（不在库里的）hibako.hib 里的书签复制进新书，换新 id，原书不变。
  await js(`(async()=>{await mk('c','A',2,'pink');})()`);
  n = await count();
  await pick('c/A');
  await wait(async () => (await count()) === n + 1);
  const a = await js("byTitle('A')");
  await js(`(async()=>{const b=mvCtx.books.get('${a.id}');b.bookmarks=[{id:'ka',page:'2.svg',f:.3,created:1}];await mvCtx.persist(b);
    await mk('c','B',1,'teal');await hib('c/B',{id:'hib-b',updatedAt:1,book:{title:'B',tags:[],sort:null,bookmarks:[{id:'kb2',file:'1.svg',f:.6,created:2}],mediaPos:[],subPick:[],pages:[]}});})()`);
  await pick('c', 'one');
  await wait(async () => !!(await js("byTitle('c')")));
  r = await js("byTitle('c')");
  assert.deepEqual(
    r.sources.map((s) => s.key),
    ['A', 'B'],
  );
  assert.deepEqual(
    r.bookmarks.map((m) => m.page + ':' + m.f),
    ['A/2.svg:0.3', 'B/1.svg:0.6'],
  );
  assert.ok(
    r.bookmarks.every((m) => !['ka', 'kb2'].includes(m.id)),
    'copied bookmarks get new ids',
  );
  assert.deepEqual(
    (await js(`byId('${a.id}')`)).bookmarks.map((m) => m.id),
    ['ka'],
  );
  assert.equal(await js("byId('hib-b')"), undefined, 'B is only a volume here');

  // 6. 重命名书的输入框：不允许的字符随输入换全角、光标留在原处，输入法组字期间不换（保存时去首尾空白见 shelfsort）。
  //    只测输入框本身：直接打开对话框，不经卡片悬停菜单。
  await js(`mvCtx.host.system.platform=()=>'windows';renameBook.showModal()`);
  await js(`renameInput.value='ab';renameInput.focus();renameInput.setSelectionRange(1,1)`);
  await cdp('Input.insertText', { text: '?:' });
  assert.equal(await js('renameInput.value'), 'a？：b');
  assert.deepEqual(await js('[renameInput.selectionStart,renameInput.selectionEnd]'), [3, 3]);
  await js(`renameInput.value='a？：b x|';renameInput.dispatchEvent(new InputEvent('input',{isComposing:true}))`);
  assert.equal(await js('renameInput.value'), 'a？：b x|', 'not while composing');
  await js(`renameInput.dispatchEvent(new CompositionEvent('compositionend'))`);
  assert.equal(await js('renameInput.value'), 'a？：b x｜');
  await js(`mvCtx.host.system.platform=()=>'linux';renameInput.value='';renameInput.focus()`);
  await cdp('Input.insertText', { text: 'a?/b' });
  assert.equal(await js('renameInput.value'), 'a?／b', 'the rules follow the system');
  await js('renameBook.close()');
  t.pass(
    'archive found on add: new book with the archive id, exported merged folder as one book, same id with files present added as a new book, expired book relinked (archive newer taken over, library newer kept), bookmarks copied when adding as one book, rename input widens forbidden characters',
  );
} finally {
  await t.close();
}
