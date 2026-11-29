// 音柱的初始化（wave.mjs）：第一次播放时共用的 AudioContext 不在动画帧里同步创建，而是排到空闲时（每轮播放只排一次），
// 在那之前音柱用随机波形照常跳动，创建之后接上真实音频；AudioContext 不接输出设备；再次播放不再排队、不再创建。
// 独立临时配置 + OPFS 测试数据；音频由 tests/media-fixtures.mjs 现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest({ name: 'wave', media: true, autoplay: true, lang: 'en-US' }, async ({ js, wait, delay, tap }) => {
  const BARE = '01 bare.wav',
    N = JSON.stringify(BARE);
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await js(`(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Wave',{create:true});
    await mvMedia.write(dir,${N},mvMedia.wav({seconds:30,freq:330}));
    localStorage.setItem('mv2:autoplay','false');
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js(`bookTitle.textContent==='Wave'`), 'book opened');
  // 记下：AudioContext 何时创建（在动画帧里 / 空闲回调里、当时音柱的方式、构造参数），wave.mjs 排了几次空闲回调；
  // 它的空闲回调先压住 hold 毫秒，好看清创建之前的样子。
  await js(`(()=>{window.el=()=>reader.querySelector('.page[data-name=' + JSON.stringify(${N}) + '] audio');
    window.bars=()=>mvCtx.player.list().find(p=>p.page.name===${N})?.subs.querySelector('.mv-bars');
    window.hs=()=>[...bars().children].map(i=>i.style.getPropertyValue('--h')).join();
    window.made=[];window.asks=0;window.timeout=0;window.hold=800;let inRaf=false,inIdle=false;
    const AC=window.AudioContext;window.AudioContext=class extends AC{constructor(o){super(o);made.push({raf:inRaf,idle:inIdle,wave:bars()?.dataset.wave,sink:o?.sinkId?.type??null});}};
    const raf=window.requestAnimationFrame.bind(window);window.requestAnimationFrame=cb=>raf(t=>{inRaf=true;try{cb(t);}finally{inRaf=false;}});
    const ric=window.requestIdleCallback.bind(window);window.requestIdleCallback=(cb,o)=>{if(!/wave\\.mjs/.test(Error().stack))return ric(cb,o);
      asks++;window.timeout=o?.timeout;return setTimeout(()=>ric(d=>{inIdle=true;try{cb(d);}finally{inIdle=false;}},o),hold);};})()`);
  await wait(() => js('el()?.readyState>=1'), 'metadata');

  // 第一次播放：创建之前是随机波形、照常跳动，还没有 AudioContext，空闲回调只排了一次（带超时）。
  await tap(`#reader .page[data-name=${N}] .mv-card .mv-play`);
  await wait(() => js('!el().paused'), 'plays');
  await wait(() => js(`bars().dataset.wave==='random'`), 'random wave first');
  const h0 = await js('hs()');
  await wait(async () => (await js('hs()')) !== h0, 'the random wave moves before the context exists');
  assert.deepEqual(await js('[made.length,asks,timeout>0]'), [0, 1, true], 'Not created in a frame; queued once');
  // 空闲回调里创建（只一次，不在动画帧里，不接输出设备），之后接上真实音频。
  await wait(() => js(`bars().dataset.wave==='live'`), 'real audio after the idle callback');
  assert.deepEqual(
    await js('[made,asks]'),
    [[{ raf: false, idle: true, wave: 'random', sink: 'none' }], 1],
    'Created once, in the idle callback',
  );
  const h1 = await js('hs()');
  await wait(async () => (await js('hs()')) !== h1, 'live bars move');

  // 暂停再播放：直接接上真实音频，不再排队、不再创建。
  await tap(`#reader .page[data-name=${N}] .mv-card .mv-play`);
  await wait(() => js(`el().paused&&bars().dataset.wave==='still'`), 'paused, still');
  await tap(`#reader .page[data-name=${N}] .mv-card .mv-play`);
  await wait(() => js(`!el().paused&&bars().dataset.wave==='live'`), 'live again');
  assert.deepEqual(await js('[made.length,asks]'), [1, 1], 'No second context or queue');
  await js('el().pause()');
  await delay(100);
  return 'wave: the audio context is made once in an idle callback (random wave until then), not in the first frame; live after';
});
