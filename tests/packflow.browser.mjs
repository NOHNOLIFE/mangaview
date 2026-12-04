// 压缩包端到端（不替换任何接口，走应用的真实流程）：数据文件夹、导入、翻页、边解压边播放与切片缓存、加密包的锁与密码、启动清理、备份、缓存上限比视频还小。
// 样本由 tests/packfix.mjs 在 Node 里现场生成、写进 OPFS；「用户所选的文件夹」与拖入的包都是 OPFS 里的句柄（showDirectoryPicker / getAsFileSystemHandle
// 换成返回它们，同 tests/datadir.browser.mjs、tests/pack.browser.mjs）。覆盖：
// 1. 数据文件夹选为注入的目录后导入含图片与 deflate 小视频的 ZIP：翻页显示图片；视频经流式地址边解压边播放，解出的内容存成切片，再次打开从切片读出完整内容。
// 2. AES 加密的 ZIP：书架格子显示锁；打开时弹密码框，错的提示、对的打开并显示页；不勾「记住」→ 刷新后仍是锁、封面仍显示；
//    勾「记住」→ 刷新后无锁、不再问；导出的备份含这个密码、不含 file 句柄。
// 3. 没记住密码的加密包：下次启动后它的解压缓存被清掉（不加密的包的缓存留着）。
// 4. 缓存总上限比 deflate 视频还小（把缓存上限调得很小构造）：切片放不下就不写，照样能播放、能往回定位。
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
const PW = 'open sesame';
const GB = 1024 ** 3;

// 页面里的小工具（刷新后重新装）。
const HELPERS = `(()=>{
  window.dirOf=async(path,create=false)=>{let d=await navigator.storage.getDirectory();for(const part of path.split('/').filter(Boolean))d=await d.getDirectoryHandle(part,{create});return d;};
  window.put=async(path,data)=>{const parts=path.split('/'),name=parts.pop(),d=await dirOf(parts.join('/'),true);
    const bin=atob(data),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
    const w=await (await d.getFileHandle(name,{create:true})).createWritable();await w.write(u8);await w.close();};
  window.fileAt=async path=>{const parts=path.split('/'),name=parts.pop();return (await dirOf(parts.join('/'))).getFileHandle(name);};
  window.book=t=>[...mvCtx.books.values()].find(b=>b.title===t);
  window.fpOf=t=>book(t).sources[0].locator.fingerprint;
  // 解压缓存按包的身份（摘要:大小，src/pack/fingerprint.ts packIdentity）作键，不含文件名
  window.idOf=t=>/^[^:]*:\\d+/.exec(fpOf(t))[0];
  window.cached=(t,name)=>mvCtx.dataDir.cache().then(c=>c&&c.get(idOf(t),name,0)).then(f=>f?f.size:null); // 小视频只有一片（偏移 0）
  window.packs=()=>mvCtx.dataDir.cache().then(c=>c?c.packs():[]);
  window.queue=[];DataTransferItem.prototype.getAsFileSystemHandle=function(){return Promise.resolve(window.queue.shift()??null);};
  window.dropFiles=async paths=>{window.queue=await Promise.all(paths.map(fileAt));
    const ev=type=>{const dt=new DataTransfer();for(const p of paths)dt.items.add(new File(['x'],p.split('/').pop(),{type:'application/zip'}));
      window.dispatchEvent(new DragEvent(type,{dataTransfer:dt,clientX:5,clientY:5,bubbles:true,cancelable:true}));};
    ev('dragenter');ev('drop');};
  window.el=n=>document.querySelector('#reader [data-name="'+n+'"]')?.querySelector('video');
  window.card=t=>document.querySelector('#books .book[data-id="'+book(t).id+'"]');
  return 1;})()`;

await browserTest({ name: 'packflow', media: true, autoplay: true }, async ({ js, wait, cdp, tap, delay }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await wait(() => js('!!navigator.serviceWorker.controller'), 'the service worker controls the page', 30000);
  await js(HELPERS);
  const put = (path, buf) => js(`put(${JSON.stringify(path)},${JSON.stringify(b64(buf))})`);
  const clipOf = async (opts) =>
    Buffer.from(
      await js(
        `mvMedia.webm(${opts}).then(b=>b.arrayBuffer()).then(a=>{const u=new Uint8Array(a);let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192));return btoa(s);})`,
      ),
      'base64',
    );
  const clip = await clipOf('{seconds:2}');
  const reload = async () => {
    await cdp('Page.reload');
    await wait(() => js('document.readyState==="complete"&&!!window.mvCtx?.started'), 'reloaded');
    await wait(() => js('!!navigator.serviceWorker.controller'), 'controlled after reloading', 30000);
    await js(HELPERS);
  };
  const dialogOpen = () => js('!!window.packPass?.open');
  const showsImage = (name, h) =>
    wait(
      () =>
        js(
          `(()=>{const i=document.querySelector('#reader [data-name="${name}"] img');return !!i&&i.complete&&i.naturalHeight===${h};})()`,
        ),
      name + ' shows',
    );
  // 页节点可能还没挂上（虚拟化）：先滚到底，再把它滚到眼前。
  const scrollTo = async (name) => {
    const sel = `#reader [data-name="${name}"]`;
    await js(`document.querySelector('${sel}')||(mvCtx.main.scrollTop=mvCtx.main.scrollHeight);1`);
    await wait(() => js(`!!document.querySelector('${sel}')`), name + ': the page is in the reader');
    await js(`document.querySelector('${sel}').scrollIntoView({block:'center'});1`);
  };
  // 在阅读区里把视频滚到眼前并播放（地址由应用经 resolver.openMedia 挂上）。
  const playInReader = async (name) => {
    await scrollTo(name);
    await wait(() => js(`!!el('${name}')?.currentSrc`), name + ': the reader mounts the video');
    await wait(() => js(`el('${name}').error?.code||el('${name}').duration>0`), name + ': duration');
    assert.equal(await js(`el('${name}').error?.code??0`), 0, name + ': no media error');
    // 播到头时记一笔（书里只剩这一个视频时应用会从头再播，ended 只是一瞬间）。
    await js(
      `(()=>{const v=el('${name}');v.muted=true;v.addEventListener('ended',()=>v.playedOut=true);return v.play().then(()=>1);})()`,
    );
    await wait(() => js(`el('${name}').currentTime>0.3||el('${name}').ended`), name + ': plays');
    return js(`el('${name}').currentSrc`);
  };
  const seek = async (name, to, what) => {
    await js(
      `(async()=>{const v=el('${name}');v.pause();const s=new Promise(r=>v.addEventListener('seeked',r,{once:true}));v.currentTime=${to};await s;await v.play();return 1})()`,
    );
    await wait(
      () => js(`(v=>v.error||v.ended||v.currentTime>${to}+0.2)(el('${name}'))`),
      name + ': plays after seeking ' + what,
      15000,
    );
    assert.equal(await js(`el('${name}').error?.code??0`), 0, name + ': no media error after seeking ' + what);
  };

  // ---- 1. 数据文件夹选为注入的目录；导入图片 + deflate 小视频的 ZIP：翻页显示图片，视频边解压边播放、存成切片 ----
  assert.equal(await js('mvCtx.host.data.state()'), 'opfs', 'Browser storage by default');
  await put(
    'in/M.zip',
    makeZip([
      { name: '01.svg', data: svg(400, 'red') },
      { name: '02.svg', data: svg(401, 'teal'), method: 'deflate' },
      { name: '03.webm', data: clip, method: 'deflate' },
    ]),
  );
  await js(
    `(async()=>{const d=await dirOf('user/data',true);window.showDirectoryPicker=async()=>d;return mvCtx.host.data.choose();})()`,
  );
  assert.equal(await js('mvCtx.host.data.state()'), 'granted', 'The chosen folder is the data folder');
  await js(`dropFiles(['in/M.zip'])`);
  await wait(() => js('bookTitle.textContent==="M"'), 'the imported book is opened');
  await showsImage('01.svg', 400);
  await scrollTo('02.svg');
  await showsImage('02.svg', 401);
  const src1 = await playInReader('03.webm');
  assert.match(src1, /\/__pack\/[\w-]+\/03\.webm$/, 'A deflated video plays from the streaming address');
  await wait(() => js(`!!el('03.webm').playedOut`), 'played to the end', 15000);
  await wait(async () => (await js(`cached('M','03.webm')`)) === clip.length, 'the video is in the unpacking cache');
  assert.equal(
    await js(`dirOf('user/data/HiBako/cache/pack').then(d=>d.getFileHandle('index.json')).then(()=>true,()=>false)`),
    true,
    'The cache lives in the chosen folder',
  );
  assert.deepEqual(
    await js(`(async()=>{const b=book('M'),r=await mvCtx.resolver.openMedia(b,b.pages.find(p=>p.name==='03.webm'));
      const u=r.url(),n=(await (await fetch(u)).blob()).size;r.release();return [/\\/__pack\\//.test(u),n];})()`),
    [true, clip.length],
    'Opened again: the whole entry is read through the streaming address',
  );

  // ---- 2. AES 加密的 ZIP：书架上是锁；打开时问密码，错的提示、对的打开并显示页（不记住） ----
  await put(
    'in/S.zip',
    makeZip(
      [
        { name: '01.svg', data: svg(410, '#a46'), enc: 'aes' },
        { name: '02.svg', data: svg(411, '#4a6'), enc: 'aes', method: 'deflate' },
        { name: '03.webm', data: clip, enc: 'aes', method: 'deflate' },
      ],
      { password: PW },
    ),
  );
  await js(`dropFiles(['in/S.zip'])`);
  await wait(() => js(`!!book('S')`), 'the encrypted archive became a book');
  assert.equal(await js(`book('S').sources[0].enc`), true, 'The source is marked encrypted');
  // 导入时不弹框（打开导入的书是静默的：没有可用密码就不打开），书架上是锁。
  await delay(300);
  assert.equal(await dialogOpen(), false, 'Not asked while importing');
  assert.notEqual(await js('mvCtx.current?.title'), 'S', 'Not opened without the password');
  const shelfShowsLock = async (lock, cover) => {
    await js('shelf.open||barTitle.click();1');
    await wait(() => js('shelf.open'), 'the shelf');
    await wait(
      () =>
        js(
          `(c=>!!c&&!!c.querySelector(':scope > .t-lock')===${lock}&&(${cover}?!!c.querySelector('.cover img'):!!c.querySelector('.text-cover')))(card('S'))`,
        ),
      'the card of S: lock ' + lock + ', cover ' + cover,
    );
  };
  await shelfShowsLock(true, false);
  await tap('#books .book[data-id="' + (await js(`book('S').id`)) + '"] .pick');
  await wait(dialogOpen, 'clicking the locked card asks');
  await js(`packPassInput.value='wrong';packPassInput.dispatchEvent(new Event('input'));1`);
  await tap('#packPass .cf-ok');
  await wait(() => js('!packPassWrong.hidden'), 'the wrong-password hint');
  assert.equal(await dialogOpen(), true, 'Still asking');
  await js(`packPassInput.value=${JSON.stringify(PW)};packPassInput.dispatchEvent(new Event('input'));1`);
  assert.equal(await js('packPassKeep.checked'), false, 'Not remembered by default');
  await tap('#packPass .cf-ok');
  await wait(() => js(`mvCtx.current?.title==='S'&&!shelf.open`), 'the right password opens the book');
  await showsImage('01.svg', 410);
  await scrollTo('02.svg');
  await showsImage('02.svg', 411);
  assert.equal(await js(`book('S').sources[0].pass`), undefined, 'Not remembered unless ticked');
  await wait(() => js(`!!book('S').fp?.thumb`), 'the cover is made after unlocking');
  // 加密包里的视频照样边解压边播放、存成切片（下一步看启动清理）。
  assert.match(await playInReader('03.webm'), /\/__pack\//);
  await wait(async () => (await js(`cached('S','03.webm')`)) === clip.length, 'the encrypted video is cached');
  const fpS = await js(`fpOf('S')`),
    idS = await js(`idOf('S')`),
    idM = await js(`idOf('M')`);
  assert.deepEqual((await js('packs()')).sort(), [idM, idS].sort());

  // ---- 2 / 3. 刷新：密码没记住 → 启动时再问（取消）、仍是锁、封面照常显示；它的解压缓存被清掉，不加密的包的留着 ----
  await reload();
  await wait(dialogOpen, 'asked again at startup (the last book was S)');
  await tap('#packPass .cf-cancel');
  await wait(async () => !(await dialogOpen()), 'closed');
  await shelfShowsLock(true, true);
  await wait(
    async () => (await js('packs()')).join() === idM,
    'the cache of the unremembered encrypted pack is dropped',
  );
  assert.equal(await js(`cached('M','03.webm')`), clip.length, 'The plain pack keeps its cache');

  // ---- 2. 再次打开、勾「记住」：刷新后无锁、不再问；导出的备份含密码、不含 file ----
  await tap('#books .book[data-id="' + (await js(`book('S').id`)) + '"] .pick');
  await wait(dialogOpen, 'asked when opening');
  await js(`packPassInput.value=${JSON.stringify(PW)};packPassKeep.checked=true;1`);
  await tap('#packPass .cf-ok');
  await wait(() => js(`mvCtx.current?.title==='S'`), 'opened');
  await showsImage('01.svg', 410);
  assert.equal(
    await js(
      `import('./src/core/store.ts').then(async({storage})=>(await storage().books.get(book('S').id)).sources[0].pass)`,
    ),
    PW,
    'Remembered and saved',
  );
  await reload();
  await wait(() => js(`mvCtx.current?.title==='S'`), 'reopened at startup');
  await showsImage('01.svg', 410);
  assert.equal(await dialogOpen(), false, 'Not asked again');
  await shelfShowsLock(false, true);
  await js('shelf.close();1');
  const saved = JSON.parse(
    await js(`(async()=>{let blob=null;window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async b=>{blob=b;},close:async()=>{}})});
      await mvCtx.settings.find(x=>x.id==='bakExport').run();for(let i=0;!blob&&i<200;i++)await new Promise(r=>setTimeout(r,25));return blob.text();})()`),
  );
  const bak = saved.books.find((b) => b.title === 'S');
  assert.ok(bak, 'S is in the backup');
  assert.equal(bak.sources[0].pass, PW, 'The backup holds the remembered password');
  assert.equal(bak.sources[0].enc, true);
  assert.equal(bak.sources[0].locator.fingerprint, fpS);
  assert.ok(
    saved.books.every((b) => b.sources.every((s) => !('file' in s))),
    'No archive file handle in the backup',
  );

  // ---- 4. 缓存总上限比视频还小：切片放不下就不写，照样能播放、能往回定位 ----
  const long = await clipOf('{seconds:4,width:320,height:180}');
  await js(`mvCtx.put('packCacheMax',${(long.length * 0.5) / GB});1`); // 总上限 < 视频大小（小视频只有一片）
  await put('in/L.zip', makeZip([{ name: 'long.webm', data: long, method: 'deflate' }]));
  await js(`dropFiles(['in/L.zip'])`);
  await wait(() => js('bookTitle.textContent==="L"'), 'the big-video book is opened');
  assert.match(
    await playInReader('long.webm'),
    /\/__pack\/[\w-]+\/long\.webm$/,
    'Larger than the cache: the streaming address',
  );
  await seek('long.webm', 'el("long.webm").duration*0.75', 'forward');
  await seek('long.webm', '0.3', 'backward');
  assert.equal(await js(`cached('L','long.webm')`), null, 'Not cached');
  assert.ok(!(await js('packs()')).includes(await js(`idOf('L')`)), 'No cache folder for it');
  await js(`el('long.webm').pause();1`);

  return 'a data folder in a chosen directory; a ZIP shows its pages and its deflated video plays while unpacking and is kept as slices, then is read whole from the slices; an AES ZIP shows a lock, asks (wrong / right), stays locked with its cover after reloading unless remembered, its cache is dropped at startup, remembered it opens without asking and the backup holds the password but no file handle; a video larger than the whole cache still streams and seeks back';
});
