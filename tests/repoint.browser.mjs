// 导出后启用新文件包（shelf/export.ts 的勾选项 → shelf/repoint.ts → core/repoint.ts）：
// 只把浏览器的文件夹选择框换成 OPFS 里测试自己建的目录，播放列表的换算（ctx.media.queue.remap）与随书存档（enableBookHib）都走真实的实现。
// 虚拟书 Mix 引用单文件夹书 Alpha、合并作品 Duo（两卷同名 a/Vol、b/Vol，导出后成为 Vol、Vol (2)，页名随之改变）与压缩包书 Packed：
// 1. 勾选项：首次不勾，勾上后记住；
// 2. 三本原书逐本导出并启用新文件包（Alpha、Duo 为文件夹，Packed 为压缩包），之后删掉原文件：书 id 不变，源指向写出的位置（压缩包另记 parent），
//    Mix 的引用、书签、阅读位置（Duo 是当前书，按新页表重开在原位置）、视频的图的键、播放列表的换算都跟到新页名，Mix 的页仍读得到；结果列出原位置；
// 3. Mix 自己启用后成为普通书（页名「0001 …」、书签与范围跟过去，按文件名排序），整文件视频的图复制到新键。
// 只用测试生成的临时数据（OPFS），不碰真实目录。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';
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
  window.svg=(h,c)=>'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/></svg>';
  window.drop=async path=>{const parts=path.split('/'),name=parts.pop();await (await dirOf(parts.join('/'))).removeEntry(name,{recursive:true});};
  window.byTitle=t=>[...mvCtx.books.values()].find(b=>b.title===t);
  window.store=()=>import('./src/core/store.ts').then(m=>m.storage().thumbs);
  window.putThumb=async(k,s)=>(await store()).put(k,{blob:new Blob([s],{type:'image/webp'}),w:320,h:180});
  window.thumbText=async k=>{const r=await (await store()).get(k);return r?await r.blob.text():null;};
  // 页的内容（经正常的读取层；虚拟书的页转到原书）。
  window.readPage=async(b,name)=>{const p=b.pages.find(p=>p.name===name);const raw=await mvCtx.resolver.openRaw(b,p);return new Response(raw.stream()).text();};
  window.same=async(a,path)=>{const parts=path.split('/'),name=parts.pop(),d=await dirOf(parts.join('/'));
    const h=name?await d.getFileHandle(name).catch(()=>d.getDirectoryHandle(name)):d;return !!a&&a.isSameEntry(h);};
  window.pick=async(path,how)=>{const d=await dirOf(path);window.showDirectoryPicker=async()=>d;document.querySelector('#shelf [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});(how==='one'?addOne:addMany).click();return 1;};
  return 1;})()`;

await browserTest({ name: 'repoint', media: true }, async ({ js, wait, shot }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  await js(HELPERS);
  await js('barTitle.click()');
  await wait(() => js('shelf.open'), 'the shelf');
  const count = () => js('mvCtx.books.size');
  const hibSync = (id) => js(`mvCtx.books.get('${id}').hibSync===true`);
  const thumbText = (k) => js(`thumbText(${JSON.stringify(k)})`);

  // ---- 书 ----
  await js(`(async()=>{
    await put('src/Alpha/1.svg',svg(420,'#a33'));await put('src/Alpha/2.svg',svg(430,'#a53'));
    await mvMedia.write(await dirOf('src/Alpha'),'clip.webm',await mvMedia.webm({seconds:1}));
    await mvMedia.write(await dirOf('src/Alpha'),'song.wav',mvMedia.wav({seconds:3}));
    await put('src/Duo/a/Vol/1.svg',svg(440,'#3a3'));await put('src/Duo/b/Vol/1.svg',svg(450,'#3aa'));
    await mvMedia.write(await dirOf('src/Duo/b/Vol'),'v.webm',await mvMedia.webm({seconds:1}));
  })()`);
  await js(
    `put64('pk/Packed.zip',${JSON.stringify(
      b64(
        makeZip([
          { name: 'p1.svg', data: svg(460, '#a3a'), method: 'store' },
          { name: 'p2.svg', data: svg(470, '#333'), method: 'store' },
        ]),
      ),
    )})`,
  );
  await js(`pick('src/Alpha','many')`);
  await wait(async () => (await count()) === 1, 'Alpha');
  await js(`pick('src/Duo','one')`);
  await wait(async () => (await count()) === 2, 'Duo');
  await js(`pick('pk','many')`);
  await wait(async () => (await count()) === 3, 'Packed');
  const ids = await js(`(async()=>{
    const A=byTitle('Alpha'),D=byTitle('Duo'),P=byTitle('Packed'),pg=(b,n)=>b.pages.find(p=>p.name===n);
    const M=mvCtx.virtual.create({title:'Mix',items:[{book:A,page:pg(A,'2.svg')},{book:A,page:pg(A,'clip.webm')},{book:D,page:pg(D,'b/Vol/1.svg')},
      {book:D,page:pg(D,'b/Vol/v.webm')},{book:P,page:pg(P,'p2.svg')},{book:D,page:pg(D,'b/Vol/v.webm'),a:.2,b:.6},{book:A,page:pg(A,'song.wav'),a:.5,b:1.5}]});
    A.bookmarks=[{id:'ba',page:'2.svg',f:.4,created:1}];
    D.bookmarks=[{id:'bd',page:'b/Vol/1.svg',f:.5,created:2}];
    M.bookmarks=[{id:'bm',page:M.pages[4].name,f:.2,created:3},{id:'bt',page:M.pages[5].name,t:.3,name:'t',created:4},{id:'bw',page:M.pages[6].name,t:.8,name:'w',created:5}];
    for(const b of [A,D,M])await mvCtx.persist(b);
    mvCtx.put('pos:'+M.id,{name:M.pages[2].name,f:.25});
    await putThumb(A.id+':vt:clip.webm','A-clip');await putThumb(D.id+':vt:b/Vol/v.webm','D-v');await putThumb(M.id+':vt:'+M.pages[5].name,'M-range');
    mvCtx.put('pos:'+D.id,{name:'b/Vol/1.svg',f:.5});
    (await import('./src/reader/session.ts')).select(D);
    mvCtx.redrawShelf();
    return {A:A.id,D:D.id,P:P.id,M:M.id,mp:M.pages.map(p=>p.name)};})()`);
  assert.equal(await js(`mvCtx.books.get('${ids.M}').sources.length`), 0);
  const refs = () => js(`mvCtx.books.get('${ids.M}').pages.map(p=>[p.ref.book,p.ref.page])`);
  assert.deepEqual(await refs(), [
    [ids.A, '2.svg'],
    [ids.A, 'clip.webm'],
    [ids.D, 'b/Vol/1.svg'],
    [ids.D, 'b/Vol/v.webm'],
    [ids.P, 'p2.svg'],
    [ids.D, 'b/Vol/v.webm'],
    [ids.A, 'song.wav'],
  ]);

  // ---- 1. 勾选项：首次不勾，勾上后记住 ----
  const card = (t) =>
    `[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.pick').getAttribute('aria-label')==='${t}')`;
  const open = async (t) => {
    await wait(
      () =>
        js(
          `(()=>{const c=${card(t)};if(!c)return false;c.scrollIntoView({block:'nearest'});__hover(c).querySelector('.actions .more').click();const it=[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='导出…');it?.click();return !!it})()`,
        ),
      'the Export… item of ' + t,
    );
    await wait(() => js('exportDialog.open'), 'the export dialog');
  };
  // 导出并启用：返回结果里的各组（组名、[书名, 说明]）。
  const run = async (t, form, dest) => {
    await js(`(async()=>{const d=await dirOf(${JSON.stringify(dest)},true);window.showDirectoryPicker=async()=>d;})()`);
    await open(t);
    await js(`exportDialog.querySelector('[data-form="${form}"]').click()`);
    assert.equal(await js('exportRepoint.checked'), true, 'the choice is remembered');
    await js('exportGo.click()');
    await wait(() => js('!!document.getElementById("exportFinish")'), t + ' exported and switched', 30000);
    const report = await js(
      `[exportSum.textContent,[...exportReport.querySelectorAll('section')].map(s=>[s.dataset.group,[...s.querySelectorAll('li')].map(li=>[li.querySelector('.ex-name').textContent,li.querySelector('.ex-why').textContent])]),!!document.getElementById('exportCleanHint')]`,
    );
    await shot('repoint-done-' + form);
    await js('exportFinish.click()');
    await wait(() => js('!exportDialog.open'), 'the dialog closes');
    return report;
  };
  await open('Alpha');
  assert.deepEqual(
    await js(
      `[exportRepoint.checked,exportDialog.querySelector('.ex-repoint').textContent,exportRepointHint.textContent]`,
    ),
    [
      false,
      '导出后启用新文件包',
      '库里的这本书改为使用导出的文件夹 / 压缩包（存档随它一起），书签、标签、进度都保留；原文件不动，可自行删除。',
    ],
  );
  await js('exportRepoint.click()');
  assert.equal(await js(`localStorage.getItem('mv2:exportRepoint')`), 'true');
  await shot('repoint-setup');
  await js(`[...exportActions.children].find(b=>b.textContent==='取消').click()`);
  await wait(() => js('!exportDialog.open'), 'closed');

  // ---- 2. 原书逐本启用 ----
  // Alpha：文件夹；页名不变，源换到写出的文件夹；删掉原文件后虚拟书的页仍读得到。
  assert.deepEqual(await run('Alpha', 'folder', 'outF'), [
    '已导出 1 本书。',
    [['exportRepointed', [['Alpha', '原位置：Alpha']]]],
    true,
  ]);
  const A =
    await js(`(async()=>{const b=mvCtx.books.get('${ids.A}');return {pages:b.pages.map(p=>p.name),marks:b.bookmarks.map(m=>[m.id,m.page]),
    dir:await same(b.sources[0].dir,'outF/Alpha'),path:b.sources[0].path,title:b.title};})()`);
  assert.deepEqual(A, {
    pages: ['1.svg', '2.svg', 'clip.webm', 'song.wav'],
    marks: [['ba', '2.svg']],
    dir: true,
    path: 'Alpha',
    title: 'Alpha',
  });
  assert.equal(await thumbText(ids.A + ':vt:clip.webm'), 'A-clip');
  assert.equal(await hibSync(ids.A), true, 'the folder book now keeps its archive with the book');
  await js(`drop('src/Alpha')`);
  assert.equal(await js(`readPage(mvCtx.books.get('${ids.M}'),'${ids.mp[0]}')`), svg(430, '#a53'));

  // Duo：文件夹；两卷改名为 Vol、Vol (2)，引用、书签、阅读位置、视频的图、播放列表都换到新页名；当前书留在原处。
  await js(`mvCtx.media.queue.addBook(mvCtx.books.get('${ids.D}'))`);
  const queued = () => js(`mvCtx.media.queue.items().map(i=>[i.book.id,i.page.name])`);
  assert.deepEqual(await queued(), [[ids.D, 'b/Vol/v.webm']], 'the real play list holds the old page name');
  assert.deepEqual(await run('Duo', 'folder', 'outF'), [
    '已导出 1 本书。',
    [['exportRepointed', [['Duo', '原位置：Duo']]]],
    true,
  ]);
  const D = await js(`(async()=>{const b=mvCtx.books.get('${ids.D}'),s=await import('./src/reader/session.ts');
    return {keys:b.sources.map(s=>s.key),pages:b.pages.map(p=>p.name),marks:b.bookmarks.map(m=>[m.id,m.page]),
      roots:await same(b.roots?.[0],'outF/Duo'),dirs:await Promise.all(b.sources.map((s,i)=>same(s.dir,'outF/Duo/'+['Vol','Vol (2)'][i]))),
      pos:(p=>p&&[p.name,Math.round(p.f*100)/100])(mvCtx.get('pos:'+b.id)),cur:s.current===b,here:s.here()?.name};})()`);
  assert.deepEqual(D, {
    keys: ['Vol', 'Vol (2)'],
    pages: ['Vol/1.svg', 'Vol (2)/1.svg', 'Vol (2)/v.webm'],
    marks: [['bd', 'Vol (2)/1.svg']],
    roots: true,
    dirs: [true, true],
    pos: ['Vol (2)/1.svg', 0.5],
    cur: true,
    here: 'Vol (2)/1.svg',
  });
  assert.deepEqual(await refs(), [
    [ids.A, '2.svg'],
    [ids.A, 'clip.webm'],
    [ids.D, 'Vol (2)/1.svg'],
    [ids.D, 'Vol (2)/v.webm'],
    [ids.P, 'p2.svg'],
    [ids.D, 'Vol (2)/v.webm'],
    [ids.A, 'song.wav'],
  ]);
  assert.deepEqual(await queued(), [[ids.D, 'Vol (2)/v.webm']], 'the play list follows to the new page name');
  assert.deepEqual(
    [await thumbText(ids.D + ':vt:Vol (2)/v.webm'), await thumbText(ids.D + ':vt:b/Vol/v.webm')],
    ['D-v', null],
    'the video image moves to the new key',
  );
  assert.equal(await hibSync(ids.D), true, 'a merged work under one root keeps its archive with the book');
  await js(`drop('src/Duo')`);
  assert.equal(await js(`readPage(mvCtx.books.get('${ids.M}'),'${ids.mp[2]}')`), svg(450, '#3aa'));

  // Packed：压缩包；源指向写出的包，parent 是目标文件夹。
  assert.deepEqual(await run('Packed', 'cbz', 'outZ'), [
    '已导出 1 本书。',
    [['exportRepointed', [['Packed', '原位置：Packed.zip']]]],
    true,
  ]);
  const P = await js(`(async()=>{const s=mvCtx.books.get('${ids.P}').sources[0];
    return {file:await same(s.file?.[0],'outZ/Packed.zip'),parent:await same(s.parent,'outZ'),pack:s.locator?.provider,dir:!!s.dir};})()`);
  assert.deepEqual(P, { file: true, parent: true, pack: 'pack', dir: false });
  assert.equal(await hibSync(ids.P), true, 'the archive book keeps its archive with the book');
  await js(`drop('pk/Packed.zip')`);
  assert.equal(await js(`readPage(mvCtx.books.get('${ids.M}'),'${ids.mp[4]}')`), svg(470, '#333'));

  // ---- 3. 虚拟书自己启用：成为普通书 ----
  assert.deepEqual(await run('Mix', 'folder', 'outF'), [
    '已导出 1 本书。',
    [['exportRepointed', [['Mix', '已成为普通书']]]],
    false,
  ]);
  const M =
    await js(`(()=>{const b=mvCtx.books.get('${ids.M}');return {virtual:!!b.virtual,sort:b.sort,keys:b.sources.map(s=>s.key),
    pages:b.pages.map(p=>[p.name,p.a??null,p.b??null]),marks:b.bookmarks.map(m=>[m.id,m.page]),pos:mvCtx.get('pos:'+b.id),hasRefs:b.pages.some(p=>p.ref)};})()`);
  // 带范围的音频已无损剪切：范围、书签的时间都减去同一个切点（切点在范围起点之前），并按新页名挂在新书目上。
  const [wp, wm] = [M.pages.pop(), M.marks.pop()],
    wa = wp[1] ?? 0,
    wt = await js(`mvCtx.books.get('${ids.M}').bookmarks.find(m=>m.id==='bw').t`);
  assert.equal(wp[0], '0007 song.wav');
  assert.ok(wa >= 0 && wa <= 0.5 && Math.abs(wp[2] - wa - 1) < 0.002, 'range shifted by one cut: ' + wp);
  assert.ok(Math.abs(wt - wa - 0.3) < 0.002, 'the bookmark moves by the same cut: ' + [wt, wa]);
  assert.deepEqual(wm, ['bw', '0007 song.wav']);
  assert.deepEqual(M, {
    virtual: false,
    sort: 'nameAsc',
    keys: [''],
    pages: [
      ['0001 2.svg', null, null],
      ['0002 clip.webm', null, null],
      ['0003 1.svg', null, null],
      ['0004 v.webm', null, null],
      ['0005 p2.svg', null, null],
      ['0006 v.webm', 0.2, 0.6],
    ],
    marks: [
      ['bm', '0005 p2.svg'],
      ['bt', '0006 v.webm'],
    ],
    pos: { name: '0003 1.svg', f: 0.25 },
    hasRefs: false,
  });
  assert.deepEqual(
    await js(`Promise.all(['0002 clip.webm','0004 v.webm','0006 v.webm'].map(n=>thumbText('${ids.M}:vt:'+n)))`),
    ['A-clip', 'D-v', 'M-range'],
    'whole-file videos copy the original book image; the clipped one moves',
  );
  assert.equal(await thumbText(ids.A + ':vt:clip.webm'), 'A-clip', "the original book's image stays");
  assert.equal(await js(`readPage(mvCtx.books.get('${ids.M}'),'0003 1.svg')`), svg(450, '#3aa'));
  assert.equal(await hibSync(ids.M), true, 'the former virtual book keeps its archive with the book');
  assert.equal(await count(), 4, 'no book was added or removed');
  return 'the option is remembered; a folder book, a merged work with renamed volumes and an archive book switch to their exported packages with refs, bookmarks, positions, video images and play lists following; a virtual book becomes an ordinary book';
});
