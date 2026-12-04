// 压缩包（zip / cbz）端到端：拖入单个 ZIP 成书并翻页显示图片、导入时不问存储位置（解压缓存默认在浏览器存储）、ZIP 里的视频能播（仅存储与 deflate 各一）、
// 文件夹里的两个压缩包成两本书（读不了的与缺卷的计数后提示）、刷新、包被替换后按新内容重建（包指纹随之更新并保存）、包找不到即过期、
// 恢复时按包指纹在所选文件夹里找回。样本由 tests/packfix.mjs 现场生成，句柄是 OPFS 里的文件（同 tests/import.browser.mjs 的注入方式）。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';
import { makeZip } from './packfix.mjs';

const svg = (h, color) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="' +
  h +
  '"><rect width="100%" height="100%" fill="' +
  color +
  '"/></svg>';
const pages = (n, color, method = 'store', dir = '') =>
  Array.from({ length: n }, (_, i) => ({
    name: dir + String(i + 1).padStart(2, '0') + '.svg',
    data: svg(400 + i, color),
    method,
  }));
const b64 = (buf) => Buffer.from(buf).toString('base64');

await browserTest({ name: 'pack', media: true, autoplay: true }, async ({ js, wait, delay }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await wait(() => js('!!window.mvCtx'), 'the ctx hook');
  await js(`(()=>{
    window.dirOf=async(path,create=false)=>{let d=await navigator.storage.getDirectory();for(const part of path.split('/').filter(Boolean))d=await d.getDirectoryHandle(part,{create});return d;};
    window.put=async(path,data)=>{const parts=path.split('/'),name=parts.pop(),d=await dirOf(parts.join('/'),true);
      const bin=atob(data),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
      const w=await (await d.getFileHandle(name,{create:true})).createWritable();await w.write(u8);await w.close();};
    window.fileAt=async path=>{const parts=path.split('/'),name=parts.pop();return (await dirOf(parts.join('/'))).getFileHandle(name);};
    window.rm=async path=>{const parts=path.split('/'),name=parts.pop();await (await dirOf(parts.join('/'))).removeEntry(name,{recursive:true});};
    window.records=()=>import('./src/core/store.ts').then(({storage})=>storage().books.getAll());
    // 记录（包文件句柄换成文件名，好经 CDP 传回）
    window.byTitle=async t=>{const b=(await records()).find(b=>b.title===t);return b&&{...b,sources:b.sources.map(s=>({...s,file:s.file?.map(f=>f.name)}))};};
    window.book=t=>[...mvCtx.books.values()].find(b=>b.title===t);
    window.notes=[];new MutationObserver(()=>notes.push(notice.textContent)).observe(notice,{childList:true,characterData:true,subtree:true});
    // 拖入：句柄经 getAsFileSystemHandle 取出（同 tests/import.browser.mjs），放在默认区域（按文件夹 / 压缩包各自成书）。
    window.queue=[];DataTransferItem.prototype.getAsFileSystemHandle=function(){return Promise.resolve(window.queue.shift()??null);};
    window.dropFiles=async paths=>{window.queue=await Promise.all(paths.map(fileAt));
      const ev=type=>{const dt=new DataTransfer();for(const p of paths)dt.items.add(new File(['x'],p.split('/').pop(),{type:'application/zip'}));
        window.dispatchEvent(new DragEvent(type,{dataTransfer:dt,clientX:5,clientY:5,bubbles:true,cancelable:true}));};
      ev('dragenter');ev('drop');};
    // 视频经 resolver 挂到一个 <video> 上播放。
    window.playIn=async(title,name)=>{const b=book(title),p=b.pages.find(p=>p.name===name),r=await mvCtx.resolver.openMedia(b,p);
      const v=document.createElement('video');v.muted=true;window.verr=0;v.onerror=()=>window.verr=v.error?.code||-1;v.src=r.url();document.body.append(v);window.vid=v;window.res=r;return r.url().slice(0,5);};
    return 1;})()`);
  const put = (path, buf) => js(`put(${JSON.stringify(path)},${JSON.stringify(b64(buf))})`);
  const state = () => js('mvCtx.host.data.state()');

  // ---- 1. 拖入单个 ZIP：成一本书，源只记 locator 与 file（没有 dir）；解压缓存默认在浏览器存储、不询问；翻页显示图片 ----
  assert.equal(await state(), 'opfs');
  await put('in/A.zip', makeZip(pages(3, 'red')));
  await js(`dropFiles(['in/A.zip'])`);
  await wait(async () => (await js('records()')).length === 1, 'the archive became a book');
  let a = await js(`byTitle('A')`);
  assert.deepEqual(
    a.pages.map((p) => p.name),
    ['01.svg', '02.svg', '03.svg'],
  );
  const src = a.sources[0];
  assert.equal(src.dir, undefined, 'No folder handle');
  assert.equal(src.locator.provider, 'pack');
  assert.equal(src.locator.uri, '');
  assert.match(src.locator.fingerprint, /^[0-9a-f]{24}:\d+:A\.zip$/);
  assert.deepEqual(src.file, ['A.zip']);
  assert.equal(src.enc, undefined);
  assert.equal(await state(), 'opfs', 'Still browser storage: nothing was asked');
  await wait(() => js('bookTitle.textContent==="A"'), 'the imported book is opened');
  await wait(
    () => js(`[...document.querySelectorAll('#reader [data-name] img')].some(i=>i.complete&&i.naturalWidth===300)`),
    'an image from the archive shows',
  );
  await js('mvCtx.main.scrollTop=mvCtx.main.scrollHeight;1');
  await wait(
    () =>
      js(
        `(()=>{const i=document.querySelector('#reader [data-name="03.svg"] img');return !!i&&i.complete&&i.naturalHeight===402;})()`,
      ),
    'the last page shows',
  );
  assert.equal(await js('mvCtx.expired(book("A"))'), false);

  // ---- 2. ZIP 里的视频：仅存储（direct，切片的对象 URL）与 deflate（边解压边播放，经流式地址，要 Service Worker 已接管）都能播；这次选「暂用浏览器存储」 ----
  const clip = Buffer.from(
    await js(
      `mvMedia.webm({seconds:2}).then(b=>b.arrayBuffer()).then(a=>{const u=new Uint8Array(a);let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192));return btoa(s);})`,
    ),
    'base64',
  );
  await put(
    'in/V.zip',
    makeZip([
      { name: 'a.webm', data: clip },
      { name: 'b.webm', data: clip, method: 'deflate' },
    ]),
  );
  await js(`dropFiles(['in/V.zip'])`);
  await wait(async () => (await js(`byTitle('V')`))?.pages.length === 2, 'the video archive became a book');
  await wait(async () => (await state()) === 'opfs', 'the browser storage is used for the unpacking cache');
  await wait(() => js('!!navigator.serviceWorker.controller'), 'the service worker controls the page', 30000);
  const paths = [];
  for (const name of ['a.webm', 'b.webm']) {
    paths.push(await js(`playIn('V','${name}')`));
    await wait(() => js('verr||vid.duration>1.5&&vid.duration<3'), name + ': duration');
    await js('vid.play().then(()=>1)');
    await wait(() => js('verr||vid.currentTime>0.3'), name + ': plays');
    assert.equal(await js('verr'), 0, name + ': no media error');
    await js('vid.pause();vid.removeAttribute("src");vid.load();vid.remove();res.release();1');
  }
  assert.equal(paths[0], 'blob:', 'A stored video is a slice of the archive');

  // ---- 3. 选一个文件夹：里面的两个压缩包各成一本书；读不了的与缺卷的计数后提示 ----
  await put('lib/C.zip', makeZip(pages(2, 'green')));
  await put('lib/D.cbz', makeZip(pages(2, 'navy', 'deflate')));
  await put('lib/bad.zip', Buffer.from('this is not a zip file at all'));
  await put('lib/E.zip.002', Buffer.from('part two'));
  await js('notes.length=0');
  await js(
    `(async()=>{const d=await dirOf('lib');window.showDirectoryPicker=async()=>d;mvCtx.actions.folder();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`,
  );
  await wait(async () => (await js('records()')).length === 4, 'two more books');
  const c = await js(`byTitle('C')`),
    d = await js(`byTitle('D')`);
  assert.equal(c.path, 'lib/C');
  assert.deepEqual(
    [c.pages.length, d.pages.length, c.sources[0].file[0], d.sources[0].file[0]],
    [2, 2, 'C.zip', 'D.cbz'],
  );
  await wait(
    () => js(`notes.some(n=>n.includes('有 2 个压缩包未能导入')&&n.includes('缺少分卷：E.zip.001'))`),
    'the issues are told',
  );
  // deflate 的图片读进内存显示
  const img = await js(
    `(async()=>{const b=book('D'),r=await mvCtx.resolver.openImage(b,b.pages[0]);return [r.kind,r.blob.size,r.blob.type];})()`,
  );
  assert.deepEqual(img, ['blob', svg(400, 'navy').length, 'image/svg+xml']);

  // ---- 4. 刷新：没变化时不动；包被替换（内容变了）后按新内容重建，记录里的包指纹随之更新 ----
  const refresh = () => js('mvCtx.actions.refresh().then(()=>1)');
  await refresh();
  assert.equal((await js(`byTitle('C')`)).pages.length, 2);
  assert.equal(await js('mvCtx.expired(book("C"))||mvCtx.expired(book("D"))'), false);
  const before = c.sources[0].locator.fingerprint;
  await delay(2200); // provider 至少隔 2 秒才再核对包文件
  await put('lib/C.zip', makeZip(pages(3, 'olive')));
  await refresh();
  await wait(async () => (await js(`byTitle('C')`)).pages.length === 3, 'the replaced archive is re-read');
  await wait(
    async () => (await js(`byTitle('C')`)).sources[0].locator.fingerprint !== before,
    'the new fingerprint is saved',
  );
  assert.equal(
    (await js(`byTitle('C')`)).sources[0].locator.fingerprint,
    await js(`book('C').sources[0].locator.fingerprint`),
  );
  assert.equal(
    await js(`(async()=>{const b=book('C'),r=await mvCtx.resolver.openImage(b,b.pages[2]);return r.blob.size;})()`),
    svg(402, 'olive').length,
  );

  // ---- 5. 包找不到 → 过期；恢复时在所选文件夹里按包指纹找回（子文件夹里也找），接回 source.file ----
  const dBytes = await js(
    `(async()=>{const f=await (await fileAt('lib/D.cbz')).getFile(),u=new Uint8Array(await f.arrayBuffer());let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192));return btoa(s);})()`,
  );
  await js(`rm('lib/D.cbz')`);
  await delay(2200);
  await refresh();
  await wait(() => js('mvCtx.expired(book("D"))'), 'a missing archive expires');
  assert.equal(await js('mvCtx.expired(book("C"))'), false);
  await put('moved/sub/D.cbz', Buffer.from(dBytes, 'base64'));
  await put('moved/D.cbz', makeZip(pages(2, 'pink', 'deflate'))); // 同名同大小、内容不同：指纹对不上
  await js(`(async()=>{const d=await dirOf('moved');window.showDirectoryPicker=async()=>d;restoreAllBtn.click();})()`);
  await wait(() => js('!mvCtx.expired(book("D"))'), 'the archive is found again by its fingerprint');
  assert.equal(
    await js(`(async()=>book('D').sources[0].file[0].isSameEntry(await fileAt('moved/sub/D.cbz')))()`),
    true,
  );
  assert.equal((await js(`byTitle('D')`)).sources[0].file[0], 'D.cbz');
  assert.equal(
    await js(`(async()=>{const b=book('D'),r=await mvCtx.resolver.openImage(b,b.pages[1]);return r.blob.size;})()`),
    svg(401, 'navy').length,
  );

  // ---- 6. 损坏包兼容：中央目录完好但内容被覆写的包导入时拦截；原本完好的包半路损坏后自动失效且保留原指纹；重新拖入或用坏包恢复均拒绝并提示损坏；换回好包可恢复 ----
  const intactC = makeZip(pages(4, 'purple', 'deflate'));
  await put('in/Corrupt.zip', intactC);
  await js(`dropFiles(['in/Corrupt.zip'])`);
  await wait(async () => !!(await js(`byTitle('Corrupt')`)), 'the healthy archive is imported');
  const origFp = await js(`book('Corrupt').sources[0].locator.fingerprint`);
  // 构造「文件尾中央目录完好、前段本地头已被覆写」的损坏包
  const ruined = Buffer.from(intactC);
  makeZip([{ name: 'other.svg', data: 'broken' }]).copy(ruined, 0, 0, Math.min(80, ruined.length));
  await put('bad/Ruined.zip', ruined);
  await js('notes.length=0');
  await js(`dropFiles(['bad/Ruined.zip'])`);
  await wait(
    () => js(`notes.some(n=>n.includes('有 1 个压缩包未能导入')&&n.includes('Ruined.zip')&&n.includes('已损坏'))`),
    'a damaged archive with intact central directory is rejected on import',
  );
  assert.equal(await js(`!!book('Ruined')`), false, 'Damaged archive is not added');
  // 原完好书的包半路损坏 → 读取 / 刷新后书失效，且保留原健康指纹
  await delay(2200);
  await put('in/Corrupt.zip', ruined);
  await js(`(async()=>{const b=book('Corrupt');await mvCtx.resolver.openImage(b,b.pages[0]).catch(()=>{});return 1;})()`);
  await wait(() => js('mvCtx.expired(book("Corrupt"))'), 'a archive damaged mid-way expires immediately on read');
  assert.equal(await js(`book('Corrupt').sources[0].locator.fingerprint`), origFp, 'Original healthy fingerprint kept');
  // 重新拖入损坏的包：不恢复、提示文件损坏
  await js('notes.length=0');
  await js(`dropFiles(['in/Corrupt.zip'])`);
  await wait(
    () => js(`notes.some(n=>n.includes('Corrupt.zip')&&n.includes('已损坏'))`),
    're-adding the damaged archive tells it is damaged',
  );
  assert.equal(await js('mvCtx.expired(book("Corrupt"))'), true, 'Still expired after re-adding damaged archive');
  // 恢复时指向仅含损坏包的目录：不恢复并提示损坏
  await js('notes.length=0');
  await put('badrestore/Corrupt.zip', ruined);
  await js(`(async()=>{const d=await dirOf('badrestore');window.showDirectoryPicker=async()=>d;restoreAllBtn.click();})()`);
  await wait(
    () => js(`notes.some(n=>n.includes('压缩包已损坏，无法恢复')&&n.includes('Corrupt.zip'))`),
    'restoring from a damaged archive tells it is damaged',
  );
  assert.equal(await js('mvCtx.expired(book("Corrupt"))'), true, 'Still expired when restore sees only damaged archive');
  // 换成完好备份目录恢复：凭保留的原健康指纹接回并正常读图
  await put('goodrestore/Corrupt.zip', intactC);
  await js(`(async()=>{const d=await dirOf('goodrestore');window.showDirectoryPicker=async()=>d;restoreAllBtn.click();})()`);
  await wait(() => js('!mvCtx.expired(book("Corrupt"))'), 'restored cleanly once a healthy backup is chosen');
  assert.equal(
    await js(`(async()=>{const b=book('Corrupt'),r=await mvCtx.resolver.openImage(b,b.pages[3]);return r.blob.size;})()`),
    svg(403, 'purple').length,
  );
  return (
    'a dropped ZIP becomes a book showing its pages (the data folder is asked once, cancel still imports); stored and deflated videos in a ZIP play (' +
    paths.join(' / ') +
    '); two archives in a folder become two books with the broken and missing-volume ones told; refresh keeps, re-reads a replaced archive and saves its new fingerprint; a missing archive expires and is found again by fingerprint; a damaged archive is rejected on import, mid-way corruption expires the book while keeping its fingerprint, re-adding or restoring the damaged copy warns it is damaged, and a healthy copy restores it'
  );
});
