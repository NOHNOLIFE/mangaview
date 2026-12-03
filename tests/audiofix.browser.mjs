// 老音轨兜底的端到端（media/audiofix.ts、audioprobe.ts、audioengine.ts；规则与流程的单测在 tests/core/audiofix*.test.mjs、audiosync.test.mjs）：
// 素材是 ffmpeg 现场生成的微型视频（tests/audiofix-fixtures.mjs，声音是按时间升调的啁啾，用页面里的 AnalyserNode 测音高就能反推出声音此刻对应的媒体时间）；没有 ffmpeg 时跳过。
// 覆盖：WebM、无音轨、AAC、Opus 的视频不加载解码器（WebM 连 Mediabunny 核心都不加载）；DTS / AC-3 命中兜底：页记录、静音、出声且与画面同步、暂停 / 定位 / 倍速 / 音量 / 静音、卸载关闭 AudioContext；
// 探测与加载期间暂停、定位、卸载的时序；<video> 自己有声音时撤掉兜底；按需块进运行时缓存且离线可再用。独立临时配置，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
import { makeFixtures } from './audiofix-fixtures.mjs';

const fx = await makeFixtures();
if (!fx) {
  console.log('SKIP: audiofix (ffmpeg not found; set MV_FFMPEG=<path>)');
  process.exit(0);
}
const slow = { ac3: 0 }; // AC-3 解码块的响应延迟（毫秒）：拉出加载期间的时间窗口
const t = await openBrowser({
  name: 'audiofix',
  autoplay: true,
  lang: 'en-US',
  open: false,
  serve: async (path) => {
    if (slow.ac3 && /@mediabunny\/ac3/.test(path)) await new Promise((r) => setTimeout(r, slow.ac3));
    return undefined;
  },
});
const { cdp, js, wait, delay, origin } = t;
// 页面里的记录：AudioContext 的创建与关闭、接到输出上的分析器（音量与音高）、每个排程缓冲的速率。
const HOOK = `(()=>{performance.setResourceTimingBufferSize(100000);window.__ac={made:0,closed:0,list:[]};window.__starts=[];
  const AC=window.AudioContext;window.AudioContext=class extends AC{constructor(o){super(o);__ac.made++;__ac.list.push(this);}close(){__ac.closed++;return super.close();}};
  const connect=GainNode.prototype.connect;
  GainNode.prototype.connect=function(dest,...a){const r=connect.call(this,dest,...a);
    if(dest instanceof AudioDestinationNode&&__ac.list.includes(dest.context)){const an=dest.context.createAnalyser();an.fftSize=8192;an.smoothingTimeConstant=0;connect.call(this,an);window.__an=an;}return r;};
  const start=AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start=function(w,o){__starts.push({rate:this.playbackRate.value});return start.call(this,w,o);};
  window.__peak=()=>{if(!window.__an)return 0;const b=new Float32Array(__an.fftSize);__an.getFloatTimeDomainData(b);let m=0;for(const x of b)m=Math.max(m,Math.abs(x));return m;};
  window.__time=()=>{if(!window.__an)return -99;const f=new Float32Array(__an.frequencyBinCount);__an.getFloatFrequencyData(f);let k=1;for(let i=2;i<f.length;i++)if(f[i]>f[k])k=i;return (k*__an.context.sampleRate/__an.fftSize-200)/200;};
})()`;
// 在页面里放的辅助函数（重新载入页面后要再装一次）。
const HELPERS = String.raw`Object.assign(window,{frame:()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0))),
  node:name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]'),
  P:name=>mvCtx.player.list().find(p=>p.page.name===name)??null,
  open:async t=>{const {books}=await import('./src/core/books.ts'),s=await import('./src/reader/session.ts');s.select([...books.values()].find(b=>b.title===t));},
  lib:()=>{const n=performance.getEntriesByType('resource').map(e=>e.name);return {core:n.filter(x=>/node_modules\/mediabunny\//.test(x)).length,ac3:n.filter(x=>/@mediabunny\/ac3/.test(x)).length,dts:n.filter(x=>/@mediabunny\/dts/.test(x)).length};},
  rec:async(book,name)=>{const {storage}=await import('./src/core/store.ts');return (await storage().books.getAll()).find(b=>b.title===book)?.pages.find(p=>p.name===name)?.ac??null;}});
window.toPage=async name=>{for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=i*300;await frame();continue;}
  const want=n.offsetTop+n.offsetHeight/2-reader.clientHeight/2;reader.scrollTop=want;await frame();
  if(Math.abs(n.offsetTop+n.offsetHeight/2-reader.scrollTop-reader.clientHeight/2)<2&&P(name)?.state==='ready')return true;}return false;}; 0`;
try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
  await cdp('Page.navigate', { url: origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await wait(() => js('!!navigator.serviceWorker.controller'), 'service worker controls the page', 30000);
  const q = JSON.stringify;
  const put = async (dir, name, buf) => {
    await js(
      `(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle(${q(dir)},{create:true});window.__w=await (await d.getFileHandle(${q(name)},{create:true})).createWritable();})()`,
    );
    for (let i = 0; i < buf.length; i += 120000)
      await js(
        "__w.write(Uint8Array.from(atob('" + buf.subarray(i, i + 120000).toString('base64') + "'),c=>c.charCodeAt(0)))",
      );
    await js('__w.close()');
  };
  const addBook = async (dir, names, button) => {
    for (const n of names) await put(dir, n, fx.get(n));
    await js(`(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle(${q(dir)});
      window.showDirectoryPicker=async()=>d;document.querySelector(${q(button)}).click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js('bookTitle.textContent===' + q(dir)), dir + ' opened');
  };
  await addBook('Web', ['plain.webm'], '#empty [data-act="folder"]');
  await js(HELPERS);
  const lib = () => js('lib()');
  const rec = (book, name) => js('rec(' + q(book) + ',' + q(name) + ')');
  const el = (name) => 'P(' + q(name) + ').el';
  const play = async (book, name) => {
    await js('open(' + q(book) + ')');
    await wait(() => js('bookTitle.textContent===' + q(book)), book);
    assert.ok(await js('toPage(' + q(name) + ')'), name + ' is mounted');
    await js('(()=>{const p=P(' + q(name) + ');p.el.loop=true;mvCtx.player.api.play(p);})()');
    await wait(() => js('!' + el(name) + '.paused&&' + el(name) + '.currentTime>0.3'), name + ' plays');
  };
  // 声音此刻对应的媒体时间（啁啾的音高）与画面时间的差。
  const skew = async (name) => Math.abs((await js('__time()')) - (await js(el(name) + '.currentTime')));
  const synced = (name, what) =>
    wait(
      async () => (await js('__peak()')) > 0.03 && (await skew(name)) < 0.4,
      what + ': audible and in sync with the picture',
    );
  const recorded = (book, name, codec) =>
    wait(async () => ((await rec(book, name)) ?? '').endsWith('=' + codec), name + ' records ' + codec);

  // ---- 1 普通视频：WebM 连核心都不加载；无音轨、Opus、AAC 只加载核心（探测容器头），不加载任何解码器，页记录记下编码名，<video> 不静音、没有 AudioContext。
  await play('Web', 'plain.webm');
  await js(el('plain.webm') + '.pause()');
  assert.deepEqual(await lib(), { core: 0, ac3: 0, dts: 0 }, 'WebM: nothing loaded');
  await addBook('Plain', ['none.mkv', 'opus.mkv', 'aac.mp4'], '#bar [data-act="folder"]');
  await addBook('Fix', ['dts.mkv'], '#bar [data-act="folder"]');
  for (const [name, codec] of [
    ['none.mkv', 'none'],
    ['opus.mkv', 'opus'],
    ['aac.mp4', 'aac'],
  ]) {
    await play('Plain', name);
    await recorded('Plain', name, codec);
    await js(el(name) + '.pause()');
  }
  assert.deepEqual(
    await js('[lib().ac3,lib().dts,lib().core>0,__ac.made,' + el('aac.mp4') + '.muted]'),
    [0, 0, true, 0, false],
    'No decoder, no AudioContext, native audio left alone',
  );
  // 记下了编码名的页再次挂源不重新探测（页记录原样）。
  const before = await rec('Plain', 'none.mkv');
  await play('Plain', 'none.mkv');
  assert.equal(await rec('Plain', 'none.mkv'), before);
  await js(el('none.mkv') + '.pause()');

  // ---- 2 DTS（MKV）：命中兜底：页记录、<video> 静音、声音出来并与画面同步；暂停 / 定位 / 倍速 / 音量 / 静音；卸载关闭 AudioContext。
  await play('Fix', 'dts.mkv');
  await recorded('Fix', 'dts.mkv', 'dts');
  await synced('dts.mkv', 'dts');
  assert.deepEqual(
    await js('[lib().dts>0,lib().ac3,__ac.made,' + el('dts.mkv') + '.muted]'),
    [true, 0, 1, true],
    'Only the DTS decoder; the video is silent, the fallback speaks',
  );
  await js(el('dts.mkv') + '.pause()');
  await wait(async () => (await js('__peak()')) < 0.005, 'pause silences the fallback');
  const n0 = await js('__starts.length');
  await delay(300);
  assert.equal(await js('__starts.length'), n0, 'Nothing is scheduled while paused');
  await js(el('dts.mkv') + '.currentTime=1.4');
  await js(el('dts.mkv') + '.play()');
  await synced('dts.mkv', 'after seeking');
  await js(el('dts.mkv') + '.playbackRate=1.5');
  await wait(() => js('__starts.at(-1).rate===1.5'), 'follows the playback rate');
  await synced('dts.mkv', 'at 1.5x');
  await js(el('dts.mkv') + '.playbackRate=1');
  await wait(() => js('__starts.at(-1).rate===1'), 'back to 1x');
  await synced('dts.mkv', 'back at 1x');
  const full = await js('__peak()');
  await js('mvCtx.media.setVolume(0.5)');
  await wait(async () => (await js('__peak()')) / full < 0.7, 'the unified volume reaches the fallback');
  await js('mvCtx.media.setVolume(1)');
  await js('mvCtx.media.setMuted(true)');
  await wait(async () => (await js('__peak()')) < 0.005, 'mute silences the fallback');
  assert.equal(await js('!' + el('dts.mkv') + '.paused'), true, 'Still playing, just muted');
  await js('mvCtx.media.setMuted(false)');
  await synced('dts.mkv', 'unmuted');
  await js('mvClearQueue()'); // 当前曲目切书后会保持源继续后台播放：取消它，切走才真正卸载
  await js('open("Plain")');
  await wait(() => js('bookTitle.textContent==="Plain"'), 'Plain');
  await wait(() => js('!P("dts.mkv")&&__ac.closed===__ac.made'), 'unloading closes the AudioContext');
  const made = await js('__ac.made');

  // ---- 3 探测 / 加载期间的时序（AC-3 解码块被拖慢 2 秒）：先在一个文件里卸载（结果丢弃），再在另一个文件里暂停、定位后继续——就绪时按视频当下的状态接入。
  slow.ac3 = 2000;
  await addBook('Ac3', ['ac3.mkv', 'ac3.mp4'], '#bar [data-act="folder"]');
  await play('Ac3', 'ac3.mkv');
  await recorded('Ac3', 'ac3.mkv', 'ac3');
  assert.equal((await lib()).ac3, 0, 'The AC-3 decoder is still loading, and meanwhile the video plays');
  assert.equal(await js('!' + el('ac3.mkv') + '.paused'), true);
  await js('mvClearQueue()');
  await js('open("Plain")');
  await wait(
    () => js('bookTitle.textContent==="Plain"&&!P("ac3.mkv")'),
    'Plain again; ac3.mkv unloaded during the load',
  );
  await play('Ac3', 'ac3.mp4');
  await recorded('Ac3', 'ac3.mp4', 'ac3'); // moov 在文件末尾也读得出
  await js(el('ac3.mp4') + '.pause()');
  await js(el('ac3.mp4') + '.currentTime=2.5');
  await wait(() => js('lib().ac3>0'), 'the AC-3 decoder arrives');
  await delay(500); // 加载完成后给控制层机会（错误地）接入
  assert.equal(await js('__ac.made'), made, 'Paused: no AudioContext yet; the unloaded player never attached');
  assert.equal(await js(el('ac3.mp4') + '.muted'), false);
  await js(el('ac3.mp4') + '.play()');
  await synced('ac3.mp4', 'ac3.mp4 joins at the current time');
  assert.equal(await js('__ac.made'), made + 1, 'Exactly one AudioContext, for the current player');
  slow.ac3 = 0;

  // ---- 4 <video> 自己有声音（页记录说是 AC-3，实际是 Opus，浏览器能直接出声）：撤掉兜底、取消静音、关闭 AudioContext，不重复出声。
  await js('open("Plain")');
  await wait(() => js('bookTitle.textContent==="Plain"'), 'Plain');
  assert.ok(await js('toPage("opus.mkv")'));
  await js('(()=>{const p=P("opus.mkv");p.page.ac=p.stamp+"=ac3";})()');
  await js('open("Fix")');
  await wait(() => js('bookTitle.textContent==="Fix"'), 'Fix');
  await play('Plain', 'opus.mkv');
  await wait(
    () =>
      js(
        el('opus.mkv') +
          '.muted===false&&__ac.closed===__ac.made&&' +
          el('opus.mkv') +
          '.webkitAudioDecodedByteCount>0',
      ),
    'native audio wins: the fallback steps back',
  );
  assert.equal(await js('!' + el('opus.mkv') + '.paused'), true);

  // ---- 5 按需块不在预缓存里，首次用到时进运行时缓存；离线重新打开后兜底照常可用。
  const cached =
    await js(`(async()=>{const names=await caches.keys(),lazy=names.find(n=>n.startsWith('mangaview-lazy:')),shell=names.find(n=>n.startsWith('mangaview-shell:'));
    const keys=async n=>n?(await (await caches.open(n)).keys()).map(r=>r.url):[];return {lazy:(await keys(lazy)).filter(u=>/mediabunny/.test(u)).length,shell:(await keys(shell)).filter(u=>/mediabunny/.test(u)).length};})()`);
  assert.ok(cached.lazy > 0, 'Mediabunny chunks are cached at runtime');
  assert.equal(cached.shell, 0, 'and are not in the precache');
  await cdp('Network.enable');
  await cdp('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  });
  await cdp('Page.navigate', { url: 'about:blank' });
  await wait(() => js('location.href==="about:blank"'));
  await cdp('Page.navigate', { url: origin });
  await wait(
    () => js('!!window.mvCtx&&document.readyState==="complete"&&bookTitle.textContent.length>0'),
    'offline cold start',
  );
  await js(HELPERS);
  await play('Fix', 'dts.mkv');
  await synced('dts.mkv', 'offline');
  t.pass(
    'audio fallback: ordinary videos load nothing, DTS / AC-3 speak in sync, races are harmless, chunks cached for offline',
  );
} finally {
  await cdp('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  }).catch(() => {});
  await t.close();
}
