// 压缩包里的视频的加载与失败（src/media/player.ts + src/pack/provider.ts openMedia + src/pack/slices.ts + src/platform/web/packstream.ts，走应用的真实流程）：
// 1. 包里未压缩（direct）的视频：挂源到读到元数据之间画面上有加载动画（.mv-load），读到即移除。
// 2. 包里 deflate 的视频边解压边播放：解压慢（比 MEDIA_WAIT.stall 还久、但一直在前进）时画面上写「正在解压 N%」且不会过早失败；读到元数据后能播放，
//    往后、往回拖都不重开解码器；解出的内容写成解压缓存里的切片。
// 3. 解压停住（没有进展）：按 MEDIA_WAIT.stall（测试改小）判失败，失败画面写原因与办法（先解压再添加；解压缓存不可用时说明并给「存储与备份」按钮，点了打开该面板）；
//    不弹 #access、不记播放失败记号。用了不支持的压缩方法的：写「无法播放，请先解压再添加」，同样不弹 #access。
// 4. 重新载入后：已缓存的切片照样命中，播放、拖动都不开解码器。
// 解压的快慢用替换页面里的 DecompressionStream 控制（输出切成 8KB 一块，每块之后等 window.pace 毫秒；第一块之后等 window.hold），并数出新开的解码器（window.decoders）。
// 样本由 tests/packfix.mjs 现场生成，只用临时数据。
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
    const bin=atob(data),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
    const w=await (await d.getFileHandle(name,{create:true})).createWritable();await w.write(u8);await w.close();};
  window.fileAt=async path=>{const parts=path.split('/'),name=parts.pop();return (await dirOf(parts.join('/'))).getFileHandle(name);};
  window.queue=[];DataTransferItem.prototype.getAsFileSystemHandle=function(){return Promise.resolve(window.queue.shift()??null);};
  window.dropFiles=async paths=>{window.queue=await Promise.all(paths.map(fileAt));
    const ev=type=>{const dt=new DataTransfer();for(const p of paths)dt.items.add(new File(['x'],p.split('/').pop(),{type:'application/zip'}));
      window.dispatchEvent(new DragEvent(type,{dataTransfer:dt,clientX:5,clientY:5,bubbles:true,cancelable:true}));};
    ev('dragenter');ev('drop');};
  window.book=t=>[...mvCtx.books.values()].find(b=>b.title===t);
  window.sliceOf=(t,name)=>mvCtx.dataDir.cache().then(c=>c&&c.get(/^[^:]*:\\d+/.exec(book(t).sources[0].locator.fingerprint)[0],name,0)).then(f=>f?f.size:null);
  window.node=n=>document.querySelector('#reader .page[data-name="'+n+'"]');
  window.el=n=>node(n)?.querySelector('video');
  // 把页放到视窗中央（尺寸读到后会重排，轮询里每次都重新放）。
  window.center=n=>{const x=node(n);if(x&&Math.abs(x.getBoundingClientRect().top+x.offsetHeight/2-innerHeight/2)>40)x.scrollIntoView({block:'center'});return !!x;};
  // 解压的快慢：输出切成 8KB 一块，每块之后等 window.pace 毫秒，每个流的第一块之后等 window.hold（为 null 时不等）；decoders 数新开的解码器。
  const Real=DecompressionStream;window.hold=null;window.pace=0;window.decoders=0;
  window.DecompressionStream=class{constructor(f){window.decoders++;const real=new Real(f);this.writable=real.writable;let n=0;
    this.readable=real.readable.pipeThrough(new TransformStream({async transform(c,ctl){for(let i=0;i<c.length;i+=8192){if(n++>0&&window.hold)await window.hold;
      if(window.pace)await new Promise(r=>setTimeout(r,window.pace));ctl.enqueue(c.slice(i,i+8192));}}}));}};
  // 加载动画出现过的页；它们上面出现过的文字。
  window.spun=new Set();window.spunText=[];new MutationObserver(ms=>{for(const m of ms){for(const a of m.addedNodes)if(a.classList?.contains('mv-load'))spun.add(a.parentElement?.dataset.name);
    const s=m.target.closest?.('.mv-load');if(s)spunText.push(s.textContent);}})
    .observe(document.getElementById('reader'),{childList:true,subtree:true,characterData:true});
  return 1;})()`;

await browserTest({ name: 'packvideo', media: true, autoplay: true }, async ({ js, wait, tap, shot, cdp }) => {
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
    { name: '08 bzip.webm', data: clip, method: 'bzip2' },
    { name: '09.svg', data: svg(2000, 'gray') },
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
  const accessHidden = () => js(`document.getElementById('access').hidden`);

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

  // ---- 2. deflate、解压慢但一直在前进：动画写解压进度，比 stall 还久也不失败；能播放，往后、往回拖不重开解码器；写成切片 ----
  await js(`import('./src/media/player.ts').then(m=>{m.MEDIA_WAIT.stall=1500;return 1;})`);
  const pieces = Math.ceil(clip.length / 8192);
  await js(`window.pace=${Math.ceil(3500 / pieces)};window.spunText.length=0;window.t0=performance.now();1`); // 解完要约 3.5 秒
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
  assert.equal(
    await js(`node('04 slow.webm').querySelector('.mv-load .mv-spin-sub:not([hidden])')?.textContent`),
    '04 slow.webm',
    'The file name under the unpacking progress',
  );
  assert.ok(await js(`node('04 slow.webm').classList.contains('mv-loading')`));
  await wait(
    () => js(`center('04 slow.webm')&&el('04 slow.webm')?.duration>0`),
    'the slow video gets its metadata',
    15000,
  );
  assert.ok((await js('performance.now()-t0')) > 1500, 'Slower than the stall limit, yet it did not fail');
  assert.equal(await js(`node('04 slow.webm').classList.contains('mv-failed')`), false);
  const percents = await js(`spunText.map(s=>+(s.match(/正在解压 (\\d+)%/)?.[1]??-1)).filter(n=>n>=0)`);
  assert.ok(new Set(percents).size >= 2, 'The percentage moves while it waits: ' + percents);
  await js('window.pace=0;1');
  assert.equal(await js(`!!node('04 slow.webm').querySelector('.mv-spin')`), false, 'The spinner is gone');
  assert.match(await js(`el('04 slow.webm').currentSrc`), /\/__pack\//, 'Played through the streaming address');
  await js(`(()=>{const v=el('04 slow.webm');v.muted=true;return v.play().then(()=>1);})()`);
  await wait(() => js(`el('04 slow.webm').currentTime>0.3||el('04 slow.webm').ended`), 'it plays');
  const decoders = await js('decoders');
  await seek('04 slow.webm', 'el("04 slow.webm").duration*0.75', 'forward');
  await seek('04 slow.webm', '0.3', 'backward');
  assert.equal(await js('decoders'), decoders, 'Seeking forward and back opens no new decoder');
  await wait(
    async () => (await js(`sliceOf('V','04 slow.webm')`)) === clip.length,
    'the unpacked slice is in the cache',
  );
  await js(`el('04 slow.webm').pause();1`);
  assert.equal(await accessHidden(), true);

  // ---- 3. 解压停住、解压缓存不可用：按进展判失败，写原因与办法，「存储与备份」按钮；不弹 #access，不记失败记号 ----
  const realCache = await js('(window.__cache=mvCtx.dataDir.cache,1)');
  assert.equal(realCache, 1);
  await js('mvCtx.dataDir.cache=async()=>null;window.hold=new Promise(()=>{});1');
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
  assert.match(fail.hints[0], /^建议先解压再添加/);
  assert.match(fail.hints[1], /解压缓存现在不可用/);
  assert.deepEqual([fail.retry, fail.storage, fail.spin], [true, '存储与备份', false]);
  assert.equal(await accessHidden(), true, 'No missing-file bar for an archive video');
  assert.equal(
    await js(`book('V').pages.find(p=>p.name==='06 stuck.webm').bad??null`),
    null,
    'No playback failure mark for an archive video',
  );
  await js(`node('06 stuck.webm').scrollIntoView({block:'center'});1`);
  await shot('packvideo-failed');
  await js(`node('06 stuck.webm').querySelector('.mv-storage').scrollIntoView({block:'center'});1`);
  await tap(`#reader .page[data-name="06 stuck.webm"] .mv-storage`);
  await wait(() => js(`document.getElementById('storage').open`), 'the storage panel opens');
  await js(`document.getElementById('storage').close();mvCtx.dataDir.cache=window.__cache;window.hold=null;1`);

  // 不支持的压缩方法：无法播放，请先解压再添加；不弹 #access
  await scrollTo('08 bzip.webm');
  await wait(
    () => js(`center('08 bzip.webm')&&!node('08 bzip.webm').querySelector('.mv-fail').hidden`),
    'the bzip2 video fails',
  );
  assert.deepEqual(
    await js(`(()=>{const f=node('08 bzip.webm').querySelector('.mv-fail');return [f.querySelector('strong').textContent,
      [...f.querySelectorAll('.mv-fail-hint')].map(x=>x.textContent),!!f.querySelector('.mv-storage')];})()`),
    ['无法播放，请先解压再添加', ['它在压缩包里用了不支持的压缩方式。'], false],
  );
  assert.equal(await accessHidden(), true, 'No missing-file bar for an unsupported method');

  // ---- 4. 重新载入后：切片照样命中，播放、拖动都不开解码器 ----
  await js(
    `put('in/R.zip',${JSON.stringify(
      b64(
        makeZip([
          { name: '01.svg', data: svg(400, 'red') },
          { name: 'r.webm', data: clip, method: 'deflate' },
        ]),
      ),
    )})`,
  );
  await js(`dropFiles(['in/R.zip'])`);
  await wait(() => js('bookTitle.textContent==="R"'), 'the second book is opened');
  const playR = async () => {
    await scrollTo('r.webm');
    await wait(() => js(`center('r.webm')&&el('r.webm')?.duration>0`), 'r.webm gets its metadata');
    await js(`(()=>{const v=el('r.webm');v.muted=true;return v.play().then(()=>1);})()`);
    await wait(() => js(`el('r.webm').currentTime>0.3||el('r.webm').ended`), 'r.webm plays');
  };
  await playR();
  await wait(async () => (await js(`sliceOf('R','r.webm')`)) === clip.length, 'r.webm is in the cache');
  await js('new Promise(r=>setTimeout(r,500))'); // 索引写进盘里
  await cdp('Page.reload');
  await wait(() => js('document.readyState==="complete"&&!!window.mvCtx?.started'), 'reloaded');
  await wait(() => js('!!navigator.serviceWorker.controller'), 'controlled after reloading', 30000);
  await js(HELPERS);
  await wait(() => js('bookTitle.textContent==="R"'), 'the book is reopened');
  await playR();
  await seek('r.webm', 'el("r.webm").duration*0.75', 'forward after reloading');
  await seek('r.webm', '0.3', 'backward after reloading');
  assert.match(await js(`el('r.webm').currentSrc`), /\/__pack\//);
  assert.equal(await js('decoders'), 0, 'After reloading every read hits the cached slices: no decoder');
  return 'archive videos: a spinner while loading (direct); a deflated one shows the unpacking percentage while it slowly unpacks, does not fail early, plays and seeks both ways without a new decoder, and is kept as slices; a stalled one fails with the advice to unpack, the cache reason and a button to Storage & backup, an unsupported method says to unpack first, neither shows the missing-file bar nor marks the page; after reloading the slices are hit with no decoder';
});
