// 导出书籍的端到端（不替换任何接口，只把浏览器的文件夹选择框 showDirectoryPicker 换成返回 OPFS 里测试自己建的目录）：
// 走真实的对话框、platform/web/webHost.ts 的 pickWriteFolder / writeFolderOf、各数据源的 openRaw、pack/zipwrite.ts zipWriter 与 core/exportrun.ts。
// 1. 文件夹书（带字幕的音频）、压缩包书（仅存储与 deflate 的条目）、合并作品、虚拟书（含带时间范围的媒体页，同一个文件切成两段）
//    经批量菜单各导出为文件夹与 .zip：目录结构、虚拟书的序号前缀与字幕改名、hibako.hib / .zip.hib（zip 容器）的内容（pack 与写出的包的身份一致）
//    与其中的记忆图（书签图、默认封面、自定义封面、视频的图，与库里的逐字节相等），.zip 用 openZip 读回全部条目为 direct、内容与文件夹导出的逐字节相等；
// 2. 把导出的文件夹添加回来（原书都还在）：每本各成一本书（合并作品不拆）、新 id 并提示「与《X》来自同一本书」，书签、时间范围、阅读位置、显示名、
//    字幕配对、自定义封面与全部记忆图（用存档里的图，换成新书的键）都带回来；删掉全部书后添加 .zip：沿用存档的 id，记忆图同样回来；
// 3. 自定义封面的缩略图还没有时卡片先显示默认封面，截好后换上；
// 4. 取消：文件夹与压缩包各在写到第 3 个文件时取消，目标里不留这本书的任何部分。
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
// 存档里的记忆图换成书 id 的键：键 → [内容摘要, w, h]（同页面里的 snap）。
const keepsOf = (h, id) => {
  const t = h.thumbs ?? {},
    out = {},
    one = (k, r) => (out[k] = [h.imgs[r.img], r.w, r.h]);
  if (t.cover) one(id + ':cover', t.cover);
  if (t.custom) one(id + ':custom', t.custom);
  for (const [b, r] of Object.entries(t.bm ?? {})) one(id + ':bm:' + b, r);
  for (const [f, r] of Object.entries(t.vt ?? {})) one(id + ':vt:' + f, r);
  return out;
};
const rekey = (o, from, to) => Object.fromEntries(Object.entries(o).map(([k, v]) => [to + k.slice(from.length), v]));
const SRT = '1\n00:00:00,000 --> 00:00:01,000\nhello\n';

const HELPERS = `(()=>{
  window.dirOf=async(path,create=false)=>{let d=await navigator.storage.getDirectory();for(const part of path.split('/').filter(Boolean))d=await d.getDirectoryHandle(part,{create});return d;};
  window.put=async(path,data)=>{const parts=path.split('/'),name=parts.pop(),d=await dirOf(parts.join('/'),true);
    const w=await (await d.getFileHandle(name,{create:true})).createWritable();await w.write(data);await w.close();};
  window.put64=(path,s)=>{const bin=atob(s),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);return put(path,u8);};
  window.svg=(h,c,pad=0)=>'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/>'+(pad?'<!--'+'x'.repeat(pad)+'-->':'')+'</svg>';
  // 目录树：相对路径 → File（window.files），返回 相对路径 → 大小。
  window.tree=async path=>{const out={};window.files={};const walk=async(d,pre)=>{for await(const [n,h] of d.entries()){
      if(h.kind==='directory')await walk(h,pre+n+'/');else{const f=await h.getFile();out[pre+n]=f.size;files[pre+n]=f;}}};
    await walk(await dirOf(path),'');return out;};
  window.text=async path=>{const parts=path.split('/'),name=parts.pop();return (await (await (await dirOf(parts.join('/'))).getFileHandle(name)).getFile()).text();};
  window.bytesOf=async f=>new Uint8Array(await f.arrayBuffer());
  window.byTitle=t=>[...mvCtx.books.values()].filter(b=>b.title===t);
  window.notes=[];new MutationObserver(()=>notes.push(notice.textContent)).observe(notice,{childList:true,characterData:true,subtree:true});
  window.dig=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer()))).map(x=>x.toString(16).padStart(2,'0')).join('');
  window.store=()=>import('./src/core/store.ts').then(m=>m.storage().thumbs);
  window.putThumb=async(k,s,w,h)=>(await store()).put(k,{blob:new Blob([s],{type:'image/webp'}),w,h});
  // 缩略图库里的记录：键 → [内容摘要, w, h]（没有为 null）。
  window.snap=async keys=>{const s=await store(),out={};for(const k of keys){const r=await s.get(k);out[k]=r?[await dig(r.blob),r.w,r.h]:null;}return out;};
  // 读存档容器：book.json 的内容，另带 imgs（容器内路径 → 内容摘要）。
  window.hibAt=async(path,file)=>{const {openHib}=await import('./src/core/hib.ts'),{openZip}=await import('./src/pack/zip.ts');
    if(!file){const parts=path.split('/'),name=parts.pop();file=await (await (await dirOf(parts.join('/'))).getFileHandle(name)).getFile();}
    const box=await openHib(openZip,file);if(!box)return null;const t=box.hib.thumbs??{},imgs={};
    for(const r of [t.cover,t.custom,...Object.values(t.bm??{}),...Object.values(t.vt??{})].filter(Boolean))imgs[r.img]=await dig(await box.image(r.img));
    return {...box.hib,imgs};};
  window.pick=async(path,how)=>{const d=await dirOf(path);window.showDirectoryPicker=async()=>d;document.querySelector('#shelf [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});(how==='one'?addOne:addMany).click();return 1;};
  return 1;})()`;

await browserTest({ name: 'exportflow', media: true }, async ({ js, wait }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  await js(HELPERS);
  await js('barTitle.click()');
  await wait(() => js('shelf.open'), 'the shelf');
  const count = () => js('mvCtx.books.size');

  // ---- 书 ----
  // Folio：两张图、一个 3 秒的音频（两份字幕）与一个视频；Packed：压缩包（p1 仅存储、p2 deflate）；Duo：两卷的合并作品；Mix：虚拟书。
  await js(`(async()=>{
    await put('src/Folio/1.svg',svg(420,'#a33'));await put('src/Folio/2.svg',svg(900,'#33a'));
    const d=await dirOf('src/Folio');await mvMedia.write(d,'song.wav',mvMedia.wav({seconds:3}));await mvMedia.write(d,'clip.webm',await mvMedia.webm({seconds:1}));
    await put('src/Folio/song.srt',${JSON.stringify(SRT)});await put('src/Folio/song.zh.srt',${JSON.stringify(SRT.replace('hello', '你好'))});
    await put('src/Duo/Vol 1/1.svg',svg(430,'#3a3'));await put('src/Duo/Vol 1/2.svg',svg(440,'#3aa'));await put('src/Duo/Vol 2/1.svg',svg(450,'#aa3'));
  })()`);
  await js(
    `put64('pk/Packed.zip',${JSON.stringify(
      b64(
        makeZip([
          { name: 'p1.svg', data: svg(460, '#a3a'), method: 'store' },
          { name: 'p2.svg', data: svg(470, '#333'), method: 'deflate' },
        ]),
      ),
    )})`,
  );
  await js(`pick('src/Folio','many')`);
  await wait(async () => (await count()) === 1, 'Folio');
  await js(`pick('pk','many')`);
  await wait(async () => (await count()) === 2, 'Packed');
  await js(`pick('src/Duo','one')`);
  await wait(async () => (await count()) === 3, 'Duo');
  const ids = await js(`(async()=>{
    const [F]=byTitle('Folio'),[P]=byTitle('Packed'),[D]=byTitle('Duo'),pg=(b,n)=>b.pages.find(p=>p.name===n);
    const M=mvCtx.virtual.create({title:'Mix',items:[{book:F,page:pg(F,'1.svg')},{book:F,page:pg(F,'song.wav'),a:.5,b:1.5},{book:F,page:pg(F,'song.wav'),a:2},
      {book:P,page:pg(P,'p2.svg')},{book:D,page:pg(D,'Vol 2/1.svg')}]});
    Object.assign(F,{name:'Folio Shown',tags:['t1','t2'],rating:8,subPick:[{page:'song.wav',f:'song.zh.srt'}],mediaPos:[{page:'song.wav',t:2}],
      bookmarks:[{id:'bf1',page:'2.svg',f:.4,created:1},{id:'bf2',page:'song.wav',t:1.25,name:'mark',created:2}]});
    P.bookmarks=[{id:'bp1',page:'p2.svg',f:.6,created:3}];
    D.bookmarks=[{id:'bd1',page:'Vol 2/1.svg',f:.5,created:4}];
    M.bookmarks=[{id:'bm1',page:M.pages[1].name,t:.8,name:'clip',created:5},{id:'bm2',page:M.pages[3].name,f:.2,created:6}];
    for(const b of [F,P,D,M])await mvCtx.persist(b);
    mvCtx.put('pos:'+F.id,{name:'2.svg',f:.3});mvCtx.put('pos:'+P.id,{name:'p1.svg',f:.5});
    mvCtx.put('pos:'+D.id,{name:'Vol 1/2.svg',f:.1});mvCtx.put('pos:'+M.id,{name:M.pages[4].name,f:.7});
    mvCtx.redrawShelf();
    return {F:F.id,P:P.id,D:D.id,M:M.id};})()`);
  // 自定义封面：「设置封面」对话框里点 Folio 的图片书签（音频书签不列出）。
  await js(`mvCtx.pickCover(mvCtx.books.get('${ids.F}'))`);
  await wait(() => js('document.querySelectorAll(".cover-pick .cp-item").length===1'), 'the cover picker');
  await js('document.querySelector(".cover-pick .cp-item").click()');
  await wait(() => js(`mvCtx.books.get('${ids.F}').customCover?.bm==='bf1'`), 'the custom cover');
  const cover = await js(`mvCtx.books.get('${ids.F}').customCover`);
  // 记忆图：默认封面由封面缓存生成、自定义封面上面已设；书签图与视频的图直接写进缩略图库（导出只取库里有的，不补截）。
  await wait(async () => !!(await js(`snap(['${ids.F}:cover'])`))[ids.F + ':cover'], 'the default cover of Folio');
  await js(`(async()=>{await putThumb('${ids.F}:bm:bf1','F-bf1',320,450);await putThumb('${ids.F}:vt:clip.webm','F-clip',320,180);
    await putThumb('${ids.D}:bm:bd1','D-bd1',320,451);await putThumb('${ids.M}:bm:bm2','M-bm2',320,452);})()`);
  const KEEP = {
    F: ['cover', 'custom', 'bm:bf1', 'vt:clip.webm'].map((k) => ids.F + ':' + k),
    D: [ids.D + ':bm:bd1'],
    M: [ids.M + ':bm:bm2'],
  };
  const before = await js(`snap(${JSON.stringify([...KEEP.F, ...KEEP.D, ...KEEP.M])})`);
  assert.ok(Object.values(before).every(Boolean), 'all keepsakes are in the library');

  // ---- 1. 导出：批量菜单（4 本）→ 形式 → 选择位置并导出 → 结果 ----
  const exportAll = async (form, dest) => {
    await js(`(async()=>{const d=await dirOf(${JSON.stringify(dest)},true);window.showDirectoryPicker=async()=>d;})()`);
    await js('bulkBtn.click()');
    await wait(() => js(`bulkPop.matches(':popover-open')`), 'the bulk menu');
    await js(`[...bulkActions.querySelectorAll('button')].find(b=>b.textContent==='导出… 4').click()`);
    await wait(() => js('exportDialog.open'), 'the export dialog');
    await js(`exportDialog.querySelector('[data-form="${form}"]').click()`);
    await js('exportGo.click()');
    await wait(() => js('!!document.getElementById("exportFinish")'), form + ' export finishes', 30000);
    const sum = await js('exportSum.textContent');
    await js('exportFinish.click()');
    await wait(() => js('!exportDialog.open'), 'the dialog closes');
    return sum;
  };
  assert.equal(await exportAll('folder', 'outF'), '已导出 4 本书。');
  const outF = await js(`tree('outF')`);
  assert.deepEqual(Object.keys(outF).sort(), [
    'Duo/Vol 1/1.svg',
    'Duo/Vol 1/2.svg',
    'Duo/Vol 2/1.svg',
    'Duo/hibako.hib',
    'Folio Shown/1.svg',
    'Folio Shown/2.svg',
    'Folio Shown/clip.webm',
    'Folio Shown/hibako.hib',
    'Folio Shown/song.srt',
    'Folio Shown/song.wav',
    'Folio Shown/song.zh.srt',
    'Mix/0001 1.svg',
    'Mix/0002 song.srt',
    'Mix/0002 song.wav',
    'Mix/0002 song.zh.srt',
    'Mix/0003 song.srt',
    'Mix/0003 song.wav',
    'Mix/0003 song.zh.srt',
    'Mix/0004 p2.svg',
    'Mix/0005 1.svg',
    'Mix/hibako.hib',
    'Packed/hibako.hib',
    'Packed/p1.svg',
    'Packed/p2.svg',
  ]);
  // 内容：压缩包里 deflate 的条目写出解压后的原文，虚拟书的页与原页逐字节相等。
  assert.equal(await js(`text('outF/Packed/p2.svg')`), svg(470, '#333'));
  assert.equal(await js(`text('outF/Mix/0004 p2.svg')`), svg(470, '#333'));
  // 带时间范围的音频无损剪切：两段都比原文件小（不再整文件复制），切点与字幕的平移见下面存档里的范围。
  const wavSize = await js(
    `(async()=>(await (await (await dirOf('src/Folio')).getFileHandle('song.wav')).getFile()).size)()`,
  );
  assert.ok(
    outF['Mix/0002 song.wav'] > 0 && outF['Mix/0002 song.wav'] < wavSize,
    'the clipped audio is cut, not copied whole',
  );
  assert.ok(
    outF['Mix/0003 song.wav'] > 0 && outF['Mix/0003 song.wav'] < outF['Mix/0002 song.wav'],
    'the second cut is shorter',
  );
  const hibs = {};
  for (const n of ['Folio Shown', 'Packed', 'Duo', 'Mix'])
    hibs[n] = await js(`hibAt(${JSON.stringify('outF/' + n + '/hibako.hib')})`);
  // 记忆图：书签图按书签、视频的图按相对路径，与库里的逐字节相等；默认封面记下取自哪个文件。
  const sub = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
  const fk = keepsOf(hibs['Folio Shown'], ids.F);
  assert.deepEqual(Object.keys(fk).sort(), [...KEEP.F].sort(), 'Folio keepsakes');
  assert.deepEqual(fk, sub(before, KEEP.F));
  assert.equal(hibs['Folio Shown'].thumbs.cover.pic, '1.svg');
  assert.deepEqual(sub(keepsOf(hibs.Duo, ids.D), KEEP.D), sub(before, KEEP.D));
  assert.deepEqual(sub(keepsOf(hibs.Mix, ids.M), KEEP.M), sub(before, KEEP.M));
  const { version } = JSON.parse(
    await (await import('node:fs/promises')).readFile(new URL('../package.json', import.meta.url), 'utf8'),
  );
  for (const [n, id] of [
    ['Folio Shown', ids.F],
    ['Packed', ids.P],
    ['Duo', ids.D],
    ['Mix', ids.M],
  ]) {
    const h = hibs[n];
    assert.deepEqual(
      [h.app, h.kind, h.format, h.version, h.id, 'pack' in h],
      ['HiBako', 'book', 1, version, id, false],
      n,
    );
  }
  const fb = hibs['Folio Shown'].book;
  assert.deepEqual([fb.title, fb.name, fb.rating, fb.tags], ['Folio', 'Folio Shown', 8, ['t1', 't2']]);
  assert.deepEqual(
    fb.bookmarks.map((m) => [m.id, m.file, m.f ?? m.t]),
    [
      ['bf1', '2.svg', 0.4],
      ['bf2', 'song.wav', 1.25],
    ],
  );
  assert.deepEqual(fb.subPick, [{ file: 'song.wav', f: 'song.zh.srt' }]);
  assert.deepEqual(fb.mediaPos, [{ file: 'song.wav', t: 2 }]);
  assert.deepEqual(fb.customCover, { file: '2.svg', bm: 'bf1', r: cover.r, at: cover.at });
  assert.deepEqual(hibs['Folio Shown'].pos, { file: '2.svg', f: 0.3 });
  assert.deepEqual(
    hibs.Packed.book.bookmarks.map((m) => m.file),
    ['p2.svg'],
  );
  assert.deepEqual(
    hibs.Duo.book.bookmarks.map((m) => m.file),
    ['Vol 2/1.svg'],
  );
  assert.deepEqual(hibs.Duo.pos, { file: 'Vol 1/2.svg', f: 0.1 });
  const mb = hibs.Mix.book;
  // 切点落在范围起点之前最近的关键帧：存档里的范围、书签与字幕都减去切点（a 落在切点上则不记 a）。
  const rd = (x) => Math.round(x * 1000) / 1000,
    pageOf = (file) => mb.pages.find((p) => p.file === file),
    cut2 = rd(0.5 - (pageOf('0002 song.wav')?.a ?? 0.5)),
    cut3 = rd(2 - (pageOf('0003 song.wav')?.a ?? 2)),
    at = (t, cut) => (rd(t - cut) > 0 ? rd(t - cut) : null);
  assert.ok(
    cut2 >= 0 && cut2 <= 0.5 && cut3 >= 0 && cut3 <= 2,
    'the cuts lie before the range starts: ' + cut2 + ', ' + cut3,
  );
  const ranges = [
    ['0002 song.wav', at(0.5, cut2), rd(1.5 - cut2)],
    ['0003 song.wav', at(2, cut3), null],
  ];
  assert.deepEqual(
    mb.pages,
    ranges
      .filter(([, a, b]) => a != null || b != null)
      .map(([file, a, b]) => ({ file, ...(a != null && { a }), ...(b != null && { b }) })),
  );
  assert.deepEqual(
    mb.bookmarks.map((m) => [m.id, m.file, m.f ?? rd(m.t)]),
    [
      ['bm1', '0002 song.wav', rd(0.8 - cut2)],
      ['bm2', '0004 p2.svg', 0.2],
    ],
  );
  // 配对的字幕随切点平移（1 秒的一条，起点截到 0）；没有字幕被范围挡掉的另说。
  const ms = rd(1 - cut2) * 1000,
    shifted = `1\n00:00:00,000 --> 00:00:00,${String(Math.round(ms)).padStart(3, '0')}\n你好\n`;
  assert.equal(await js(`text('outF/Mix/0002 song.zh.srt')`), ms >= 1000 ? SRT.replace('hello', '你好') : shifted);
  assert.deepEqual(hibs.Mix.pos, { file: '0005 1.svg', f: 0.7 });

  assert.equal(await exportAll('cbz', 'outZ'), '已导出 4 本书。');
  const outZ = await js(`tree('outZ')`);
  assert.deepEqual(
    Object.keys(outZ).sort(),
    ['Duo', 'Folio Shown', 'Mix', 'Packed'].flatMap((n) => [n + '.zip', n + '.zip.hib']),
  );
  // 读回：条目与文件夹导出的相同（不含 hibako.hib）、全部 direct、逐字节相等；.zip.hib 的 pack 是写出的包的身份，记忆图与文件夹导出的相同。
  const zips = await js(`(async()=>{
    const {openZip}=await import('./src/pack/zip.ts'),{packFingerprint,packIdentity}=await import('./src/pack/fingerprint.ts');
    await tree('outF');const folder=window.files;await tree('outZ');const out={};
    for(const n of ['Duo','Folio Shown','Mix','Packed']){
      const f=files[n+'.zip'],z=await openZip([f]),hib=await hibAt('',files[n+'.zip.hib']),ents=[];
      for(const e of z.index.entries){const s=await z.open(e),got=new Uint8Array(await s.read(0,s.size)),want=await bytesOf(folder[n+'/'+e.path]);
        ents.push([e.path,e.access,got.length===want.length&&got.every((x,i)=>x===want[i])]);}
      out[n]={ents:ents.sort((a,b)=>a[0]<b[0]?-1:1),pack:hib.pack===packIdentity(await packFingerprint(f.name,f)),id:hib.id,book:hib.book,pos:hib.pos??null,thumbs:hib.thumbs??null,imgs:hib.imgs};}
    return out;})()`);
  for (const n of ['Duo', 'Folio Shown', 'Mix', 'Packed']) {
    const z = zips[n];
    assert.deepEqual(
      z.ents,
      Object.keys(outF)
        .filter((p) => p.startsWith(n + '/') && !p.endsWith('/hibako.hib'))
        .map((p) => [p.slice(n.length + 1), 'direct', true])
        .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
      n + '.zip entries',
    );
    assert.equal(z.pack, true, n + '.zip.hib pack');
    assert.deepEqual([z.id, z.book, z.pos], [hibs[n].id, hibs[n].book, hibs[n].pos ?? null], n + '.zip.hib');
    // 记忆图：与库里的相同（封面缓存在后台生成的默认封面不比，两次导出之间可能才生成）。
    const mine = KEEP[{ 'Folio Shown': 'F', Duo: 'D', Mix: 'M' }[n]] ?? [];
    assert.deepEqual(sub(keepsOf(z, z.id), mine), sub(before, mine), n + '.zip.hib keepsakes');
  }

  // ---- 2. 添加回来：原书都在 → 各成一本新书（新 id），提示来自同一本书 ----
  await js('notes.length=0');
  await js(`pick('outF','many')`);
  await wait(async () => (await count()) === 8, 'four copies added', 15000);
  for (const n of ['Folio Shown', 'Packed', 'Duo', 'Mix'])
    await wait(() => js(`notes.some(x=>x.includes('与《${n}》来自同一本书'))`), 'told: ' + n);
  const copy = (title, id) =>
    js(`(()=>{const b=[...mvCtx.books.values()].find(b=>b.title===${JSON.stringify(title)}&&b.id!==${JSON.stringify(id)});
    return b&&{id:b.id,shown:mvCtx.title(b),name:b.name??null,virtual:!!b.virtual,keys:b.sources.map(s=>s.key),tags:b.tags,rating:b.rating??null,
      pages:b.pages.map(p=>[p.name,p.a??null,p.b??null,(p.subs??[]).map(s=>s.file)]),marks:b.bookmarks.map(m=>[m.id,m.page,m.f??m.t,m.name??null]),
      subPick:b.subPick,mediaPos:b.mediaPos,cover:b.customCover??null,pos:mvCtx.get('pos:'+b.id)};})()`);
  const fc = await copy('Folio Shown', ids.F);
  assert.notEqual(fc.id, ids.F);
  assert.deepEqual([fc.shown, fc.name, fc.tags, fc.rating], ['Folio Shown', null, ['t1', 't2'], 8]);
  assert.deepEqual(fc.pages, [
    ['1.svg', null, null, []],
    ['2.svg', null, null, []],
    ['clip.webm', null, null, []],
    ['song.wav', null, null, ['song.srt', 'song.zh.srt']],
  ]);
  assert.deepEqual(fc.marks, [
    ['bf1', '2.svg', 0.4, null],
    ['bf2', 'song.wav', 1.25, 'mark'],
  ]);
  assert.deepEqual(fc.subPick, [{ page: 'song.wav', f: 'song.zh.srt' }]);
  assert.deepEqual(fc.mediaPos, [{ page: 'song.wav', t: 2 }]);
  assert.deepEqual(fc.pos, { name: '2.svg', f: 0.3 });
  assert.equal(fc.cover?.bm, 'bf1');
  const pc = await copy('Packed', ids.P);
  assert.deepEqual([pc.keys, pc.marks, pc.pos], [[''], [['bp1', 'p2.svg', 0.6, null]], { name: 'p1.svg', f: 0.5 }]);
  const dc = await copy('Duo', ids.D);
  assert.deepEqual(dc.keys, ['Vol 1', 'Vol 2'], 'the exported merged work comes back as one book');
  assert.deepEqual([dc.marks, dc.pos], [[['bd1', 'Vol 2/1.svg', 0.5, null]], { name: 'Vol 1/2.svg', f: 0.1 }]);
  const mc = await copy('Mix', ids.M);
  assert.equal(mc.virtual, false, 'a virtual book comes back as a plain folder book');
  assert.deepEqual(mc.pages, [
    ['0001 1.svg', null, null, []],
    ['0002 song.wav', ranges[0][1], ranges[0][2], ['0002 song.srt', '0002 song.zh.srt']],
    ['0003 song.wav', ranges[1][1], ranges[1][2], ['0003 song.srt', '0003 song.zh.srt']],
    ['0004 p2.svg', null, null, []],
    ['0005 1.svg', null, null, []],
  ]);
  assert.deepEqual(mc.marks, [
    ['bm1', '0002 song.wav', rd(0.8 - cut2), 'clip'],
    ['bm2', '0004 p2.svg', 0.2, null],
  ]);
  assert.deepEqual(mc.pos, { name: '0005 1.svg', f: 0.7 });
  // 记忆图：存档里的图换成新书的键写进缩略图库（与原书的逐字节相等）。
  for (const [k, c] of [
    ['F', fc],
    ['D', dc],
    ['M', mc],
  ]) {
    const want = rekey(sub(before, KEEP[k]), ids[k], c.id);
    assert.deepEqual(await js(`snap(${JSON.stringify(Object.keys(want))})`), want, k + ' copy keepsakes');
  }

  // 自定义封面：用存档里的图（与原书的封面同一个比例），卡片换上它。
  const cardImg = (id) =>
    js(`(async()=>{const c=document.querySelector('#books .book[data-id="${id}"]');c?.scrollIntoView({block:'nearest'});
      const img=c?.querySelector('.cover img'),th=await mvCtx.getThumb('${id}:custom');return !!img&&!!th&&img.src===th.url;})()`);
  await wait(() => cardImg(fc.id), 'the copied custom cover shows on the card', 15000);
  assert.ok(
    Math.abs((await js(`mvCtx.books.get('${fc.id}').customCover.r`)) - cover.r) < 0.02,
    'grabbed at the same crop',
  );

  // ---- 3. 缩略图还没有时先显示默认封面，截好后换上 ----
  const pcCard = (what) =>
    js(`(async()=>{const c=document.querySelector('#books .book[data-id="${pc.id}"]');c?.scrollIntoView({block:'nearest'});
      const img=c?.querySelector('.cover img'),th=await mvCtx.getThumb('${pc.id}:${what}');return !!img&&!!th&&img.src===th.url;})()`);
  await wait(() => pcCard('cover'), 'the default cover of the Packed copy');
  await js(
    `(async()=>{const b=mvCtx.books.get('${pc.id}');b.customCover={bm:'bp1',r:1.42,at:123};await mvCtx.persist(b);mvCtx.refreshCard(b);})()`,
  );
  await wait(() => pcCard('cover'), 'the default cover stands in');
  assert.equal(await js(`(async()=>!!(await mvCtx.getThumb('${pc.id}:custom')))()`), false);
  assert.equal(await js(`import('./src/shelf/cover.ts').then(m=>m.recoverCover(mvCtx.books.get('${pc.id}')))`), true);
  await wait(() => pcCard('custom'), 'the grabbed cover replaces it');

  // ---- 删掉全部书，添加 .zip：沿用存档的 id，记忆图回到原来的键 ----
  await js(
    `import('./src/shelf/remove.ts').then(m=>m.discardAll([...mvCtx.books.values()])).then(()=>mvCtx.redrawShelf())`,
  );
  await wait(async () => (await count()) === 0, 'all books removed');
  await js(`pick('outZ','many')`);
  await wait(async () => (await count()) === 4, 'four archives added', 15000);
  assert.deepEqual(
    await js(`snap(${JSON.stringify([...KEEP.F, ...KEEP.D, ...KEEP.M])})`),
    before,
    'the keepsakes come back from the archives',
  );
  const got =
    await js(`[...mvCtx.books.values()].map(b=>[mvCtx.title(b),b.id,b.sources.map(s=>s.key),b.pages.map(p=>[p.name,p.a??null,p.b??null]),
    b.bookmarks.map(m=>[m.id,m.page]),mvCtx.get('pos:'+b.id)]).sort((a,b)=>a[0]<b[0]?-1:1)`);
  assert.deepEqual(got, [
    [
      'Duo',
      ids.D,
      ['Vol 1', 'Vol 2'],
      [
        ['Vol 1/1.svg', null, null],
        ['Vol 1/2.svg', null, null],
        ['Vol 2/1.svg', null, null],
      ],
      [['bd1', 'Vol 2/1.svg']],
      { name: 'Vol 1/2.svg', f: 0.1 },
    ],
    [
      'Folio Shown',
      ids.F,
      [''],
      [
        ['1.svg', null, null],
        ['2.svg', null, null],
        ['clip.webm', null, null],
        ['song.wav', null, null],
      ],
      [
        ['bf1', '2.svg'],
        ['bf2', 'song.wav'],
      ],
      { name: '2.svg', f: 0.3 },
    ],
    [
      'Mix',
      ids.M,
      [''],
      [
        ['0001 1.svg', null, null],
        ['0002 song.wav', ranges[0][1], ranges[0][2]],
        ['0003 song.wav', ranges[1][1], ranges[1][2]],
        ['0004 p2.svg', null, null],
        ['0005 1.svg', null, null],
      ],
      [
        ['bm1', '0002 song.wav'],
        ['bm2', '0004 p2.svg'],
      ],
      { name: '0005 1.svg', f: 0.7 },
    ],
    [
      'Packed',
      ids.P,
      [''],
      [
        ['p1.svg', null, null],
        ['p2.svg', null, null],
      ],
      [['bp1', 'p2.svg']],
      { name: 'p1.svg', f: 0.5 },
    ],
  ]);
  await wait(() => cardImg(ids.F), 'the custom cover of the archive copy', 15000);

  // ---- 4. 取消：写到第 3 个文件时取消，目标里不留这本书的任何部分 ----
  await js(
    `(async()=>{for(let i=1;i<=12;i++)await put('src/Big/'+String(i).padStart(2,'0')+'.svg',svg(500,'#666',1e6));})()`,
  );
  await js(`pick('src/Big','many')`);
  await wait(async () => (await count()) === 5, 'Big');
  for (const [form, dest] of [
    ['folder', 'outC'],
    ['cbz', 'outC2'],
  ]) {
    await js(`(async()=>{const d=await dirOf('${dest}',true);window.showDirectoryPicker=async()=>d;})()`);
    await wait(
      () =>
        js(`(()=>{const c=[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.pick').getAttribute('aria-label')==='Big');
          __hover(c).querySelector('.actions .more').click();const it=[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='导出…');it?.click();return !!it})()`),
      'the Export… item of Big',
    );
    await wait(() => js('exportDialog.open'), 'the export dialog');
    await js(`exportDialog.querySelector('[data-form="${form}"]').click()`);
    await js(
      `(()=>{window.__cut=0;new MutationObserver((_,o)=>{if(/^(0[3-9]|1[0-2])\\.svg$/.test(document.getElementById('exportFile')?.textContent??'')){o.disconnect();window.__cut=1;exportCancel.click();}}).observe(exportBody,{subtree:true,childList:true,characterData:true});})()`,
    );
    await js('exportGo.click()');
    await wait(() => js('!!document.getElementById("exportFinish")'), form + ' export cancelled', 30000);
    assert.equal(await js('__cut'), 1, 'cancelled while writing');
    assert.equal(await js('exportSum.textContent'), '已取消。已导出的 0 本书保留。');
    assert.deepEqual(await js(`tree('${dest}')`), {}, form + ': nothing of the book is left');
    await js('exportFinish.click()');
    await wait(() => js('!exportDialog.open'), 'the dialog closes');
  }
  return 'folder, archive, merged and virtual books exported as folders and .zip with keepsake images in the .hib container, read back as copies and by id with bookmarks, ranges, positions, names, subtitles, the custom cover and every keepsake image; cancel leaves nothing';
});
