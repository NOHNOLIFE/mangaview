// 压缩包里的视频的加载与失败（src/media/player.ts + src/pack/provider.ts openMedia + src/platform/web/packstream.ts，走应用的真实流程）：
// 1. 包里未压缩（direct）的视频：挂源到读到元数据之间画面上有加载动画（.mv-load），读到即移除。
// 2. 包里 deflate 的视频：解压慢时画面上的加载动画写「正在解压 N%」（已解压的字节数 / 条目大小），解压继续后读到元数据、动画移除、能播放。
// 3. 解压停住（没有进展）：按 MEDIA_WAIT.stall（测试改小）判失败，失败画面写原因与办法（先解压再添加；条目超过单条缓存上限时建议调到多少 GB）
//    并给「存储与备份」按钮（点了打开该面板）；不记播放失败记号。
// 解压的快慢用替换页面里的 DecompressionStream 控制（输出切成 8KB 一块，第一块之后等 window.hold）。样本由 tests/packfix.mjs 现场生成，只用临时数据。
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
const GB = 1024 ** 3;

const HELPERS = `(()=>{
  window.dirOf=async(path,create=false)=>{let d=await navigator.storage.getDirectory();for(const part of path.split('/').filter(Boolean))d=await d.getDirectoryHandle(part,{create});return d;};
  window.put=async(path,data)=>{const parts=path.split('/'),name=parts.pop(),d=await dirOf(parts.join('/'),true);
    const bin=atob(data),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
    const w=await (await d.getFileHandle(name,{create:true})).createWritable();await w.write(u8);await w.close();};
  window.fileAt=async path=>{const parts=path.split('/'),name=parts.pop();return (await dirOf(parts.join('/'))).getFileHandle(name);};
  window.queue=[];DataTransferItem.prototype.getAsFileSystemHandle=function(){return Promise.resolve(window.queue.shift()??null);};
  window.dropFiles=async paths=>{window.queue=await Promise.all(paths.map(fileAt));
    const ev=type=>{const dt=new DataTransfer();for(const p of paths)dt.items.add(new File(['x'],p.split('/').pop(),{type:'application/zip'}));
      window.dispatchEvent(new DragEvent(type,{dataTransfer:dt,clientX:5,clientY:5,bubbles:true,cancelable:true}));};
    ev('dragenter');ev('drop');};
  window.node=n=>document.querySelector('#reader .page[data-name="'+n+'"]');
  window.el=n=>node(n)?.querySelector('video');
  // 把页放到视窗中央（尺寸读到后会重排，轮询里每次都重新放）。
  window.center=n=>{const x=node(n);if(x&&Math.abs(x.getBoundingClientRect().top+x.offsetHeight/2-innerHeight/2)>40)x.scrollIntoView({block:'center'});return !!x;};
  // 解压的快慢：输出切成 8KB 一块，每个流的第一块之后等 window.hold（为 null 时不等）。
  const Real=DecompressionStream;window.hold=null;
  window.DecompressionStream=class{constructor(f){const real=new Real(f);this.writable=real.writable;let n=0;
    this.readable=real.readable.pipeThrough(new TransformStream({async transform(c,ctl){for(let i=0;i<c.length;i+=8192){if(n++>0&&window.hold)await window.hold;ctl.enqueue(c.slice(i,i+8192));}}}));}};
  // 加载动画出现过的页。
  window.spun=new Set();new MutationObserver(ms=>{for(const m of ms)for(const a of m.addedNodes)if(a.classList?.contains('mv-load'))spun.add(a.parentElement?.dataset.name);})
    .observe(document.getElementById('reader'),{childList:true,subtree:true});
  return 1;})()`;

await browserTest({ name: 'packvideo', media: true, autoplay: true }, async ({ js, wait, tap, shot }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await wait(() => js('!!navigator.serviceWorker.controller'), 'the service worker controls the page', 30000);
  await js(HELPERS);
  const clip = Buffer.from(
    await js(
      `mvMedia.webm({seconds:2,width:320,height:180}).then(b=>b.arrayBuffer()).then(a=>{const u=new Uint8Array(a);let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192));return btoa(s);})`,
    ),
    'base64',
  );
  assert.ok(clip.length > 3 * 8192, 'The clip spans several 8KB pieces');
  const zip = makeZip([
    { name: '01.svg', data: svg(2000, 'red') },
    { name: '02 plain.webm', data: clip },
    { name: '03.svg', data: svg(2000, 'teal') },
    { name: '04 slow.webm', data: clip, method: 'deflate' },
    { name: '05.svg', data: svg(2000, 'navy') },
    { name: '06 stuck.webm', data: clip, method: 'deflate' },
    { name: '07.svg', data: svg(2000, 'olive') },
  ]);
  await js(`put('in/V.zip',${JSON.stringify(b64(zip))})`);
  await js(`dropFiles(['in/V.zip'])`);
  await wait(() => js('bookTitle.textContent==="V"'), 'the book is opened');
  const scrollTo = async (name) => {
    const sel = `#reader [data-name="${name}"]`;
    for (let i = 0; i < 40 && !(await js(`!!document.querySelector('${sel}')`)); i++)
      await js('mvCtx.main.scrollTop+=1500;new Promise(r=>setTimeout(r,50))');
    await js(`document.querySelector('${sel}').scrollIntoView({block:'center'});1`);
  };

  // ---- 1. direct：加载动画出现过，读到元数据即移除 ----
  await scrollTo('02 plain.webm');
  await wait(() => js(`center('02 plain.webm')&&el('02 plain.webm').duration>0`), 'the plain video gets its metadata');
  assert.ok(await js(`spun.has('02 plain.webm')`), 'A spinner while the plain video loads');
  assert.deepEqual(
    await js(
      `[!!node('02 plain.webm').querySelector('.mv-spin'),node('02 plain.webm').classList.contains('mv-loading')]`,
    ),
    [false, false],
    'Gone once the metadata is read',
  );

  // ---- 2. deflate、解压慢：动画写解压进度；放开后读到元数据、能播放 ----
  await js('window.hold=new Promise(r=>window.go=r);1');
  await scrollTo('04 slow.webm');
  const text = await wait(
    () =>
      js(
        `center('04 slow.webm')&&node('04 slow.webm').querySelector('.mv-load .mv-spin-text')?.textContent.match(/^正在解压 \\d+%$/)?.[0]`,
      ),
    'the unpacking progress on the picture',
  );
  await js('new Promise(r=>setTimeout(r,400))'); // 动画延迟 0.3 秒后出现
  await shot('packvideo-unpacking');
  const pct = Number(text.match(/\d+/)[0]);
  assert.ok(pct >= 1 && pct < 100, 'A percentage of the entry: ' + text);
  assert.ok(await js(`node('04 slow.webm').classList.contains('mv-loading')`));
  await js('window.hold=null;go();1');
  await wait(() => js(`el('04 slow.webm')?.duration>0`), 'the slow video gets its metadata');
  assert.equal(await js(`!!node('04 slow.webm').querySelector('.mv-spin')`), false, 'The spinner is gone');
  assert.match(await js(`el('04 slow.webm').currentSrc`), /\/__pack\//, 'Played through the streaming address');
  await js(`(()=>{const v=el('04 slow.webm');v.muted=true;return v.play().then(()=>1);})()`);
  await wait(() => js(`el('04 slow.webm').currentTime>0.3||el('04 slow.webm').ended`), 'it plays');
  await js(`el('04 slow.webm').pause();1`);

  // ---- 3. 解压停住：按进展判失败，写原因与办法，「存储与备份」按钮 ----
  await js(`import('./src/media/player.ts').then(m=>{m.MEDIA_WAIT.stall=1500;return 1;})`);
  await js(`mvCtx.put('packCacheMax',${(clip.length * 1.5) / GB});1`); // 单条上限 < 视频大小：建议调到 1 GB
  await js('window.hold=new Promise(()=>{});1');
  await scrollTo('06 stuck.webm');
  await wait(
    () => js(`center('06 stuck.webm')&&node('06 stuck.webm').classList.contains('mv-loading')`),
    'the stuck video starts loading',
  );
  await wait(() => js(`!node('06 stuck.webm').querySelector('.mv-fail').hidden`), 'fails once nothing moves', 8000);
  const fail = await js(`(()=>{const f=node('06 stuck.webm').querySelector('.mv-fail');
    return {strong:f.querySelector('strong').textContent,hints:[...f.querySelectorAll('.mv-fail-hint')].map(x=>x.textContent),
      retry:!!f.querySelector('.mv-retry'),storage:f.querySelector('.mv-storage')?.textContent,spin:!!node('06 stuck.webm').querySelector('.mv-spin')};})()`);
  assert.equal(fail.strong, '无法播放压缩包里的这个文件');
  assert.match(fail.hints[0], /先解压再添加/);
  assert.match(fail.hints[1], /解压缓存上限调到 1 GB/);
  assert.deepEqual([fail.retry, fail.storage, fail.spin], [true, '存储与备份', false]);
  assert.equal(
    await js(`[...mvCtx.books.values()].find(b=>b.title==='V').pages.find(p=>p.name==='06 stuck.webm').bad??null`),
    null,
    'No playback failure mark for an archive video',
  );
  await js(`node('06 stuck.webm').scrollIntoView({block:'center'});1`);
  await shot('packvideo-failed');
  await js(`node('06 stuck.webm').querySelector('.mv-storage').scrollIntoView({block:'center'});1`);
  await tap(`#reader .page[data-name="06 stuck.webm"] .mv-storage`);
  await wait(() => js(`document.getElementById('storage').open`), 'the storage panel opens');
  return 'archive videos: a spinner while loading (direct), the unpacking percentage on the picture while a deflated one unpacks slowly, then it plays; a stalled one fails with the reason, the advice to unpack, the cache limit to raise and a button to Storage & backup, with no failure mark';
});
