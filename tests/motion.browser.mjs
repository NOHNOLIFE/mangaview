// 正文的运动器（reader/motion.mjs 的 ctx.motion）与按滚动模式的步进（reader/autoscroll.mjs，W / S 与自动滚动共用）：
// 滑动中遇到正文重排的校正不放弃、不重新起步（落焦只有一次、到位居中）；远处先定位到目标前半屏再减速滑入；点缩略图滑过去、缩略图栏在起跳时直接对准目标；
// 影音模式的 W / S 直接滑到下一个停靠媒体并播放（'walk'），停留后接着走；混合模式 W / S 落到媒体即播放，'walk' 的媒体中线离开视窗即暂停；
// 有后台曲目在播放时 W / S 只落焦；漫画模式只匀速滚动、不落到媒体；有折叠规则时滚动路线新落到的媒体从头播放，混合模式沿用播放位置记忆。
// 独立临时配置 + OPFS 里现场生成的测试图与媒体，不碰任何真实数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

const N = 16,
  MEDIA = { 4: '04 a.wav', 5: '05 v.webm', 11: '11 b.wav' };

await browserTest({ name: 'motion', media: true, autoplay: true, lang: 'en-US' }, async ({ js, wait, delay, cdp }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  await js("localStorage.setItem('mv2:autoplay','false')");
  await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Motion',{create:true});
    const media=${JSON.stringify(MEDIA)};
    for(let i=0;i<${N};i++){
      if(media[i]){await mvMedia.write(dir,media[i],media[i].endsWith('.webm')?await mvMedia.webm({seconds:1,width:320,height:180}):mvMedia.wav({seconds:3}));continue;}
      const h=900+(i*373)%600;
      await mvMedia.write(dir,String(i).padStart(2,'0')+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="'+h+'"><rect width="100%" height="100%" fill="hsl('+i*37+',50%,40%)"/></svg>'],{type:'image/svg+xml'}));}
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js('mvCtx.current?.pages.length===' + N), 'the book');
  // 图片尺寸事先写进记录，读到图片后不再重排（重排由测试自己制造）。
  await js(
    `(async()=>{const b=mvCtx.current;b.pages.forEach((p,i)=>{if(/\.svg$/.test(p.name)){p.w=600;p.h=900+(i*373)%600;}});await mvCtx.persist(b);mvCtx.view.layout();})()`,
  );
  await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.H=()=>reader.clientHeight;window.mid=()=>mvCtx.view.top+H()/2;
    window.geo=i=>{const v=mvCtx.view,s=v.panes[0].starts,lo=H()/2,hi=v.height-H()/2;return {top:s[i],bottom:s[i+1],at:Math.min(hi,Math.max(lo,(s[i]+s[i+1])/2))};};
    window.rec=()=>{const out=[];let on=true;const tick=()=>{if(!on)return;out.push({t:performance.now(),c:mid(),fix:window.shifted||0});requestAnimationFrame(tick);};
      requestAnimationFrame(tick);return {stop(){on=false;return out;}};};
    window.lands=[];const orig=mvCtx.media.land;mvCtx.media.land=function(i,to){lands.push(to!=null?'early '+i:i);return orig.call(this,i,to);};
    window.el=n=>mvCtx.player.list().find(p=>p.page.name===n)?.el;`);
  await js('reader.focus()');
  const place = (c) => js('(async()=>{mvCtx.view.top=' + c + '-H()/2;await frame();await frame();return mid();})()');
  const G = (i) => js('geo(' + i + ')');
  const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;
  const codes = { s: ['KeyS', 83], w: ['KeyW', 87] };
  const down = (k) =>
    cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: k,
      code: codes[k][0],
      windowsVirtualKeyCode: codes[k][1],
      text: k,
    });
  const up = (k) =>
    cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: codes[k][0], windowsVirtualKeyCode: codes[k][1] });
  const stopAll = () => js('mvCtx.player.list().forEach(p=>{p.wantPlay=false;p.el.pause();})');
  const idle = () => wait(() => js('!mvCtx.motion.sliding'), 'the motion ends');
  // 等主线程静下来（连续 12 帧的间隔都不到 40 毫秒）：页第一次显示时要读图、解码、生成缩略图，会占住主线程、吃掉运动的头几帧
  // （与运动无关，机器一忙就失败）；量逐帧位移之前先等它过去。
  const quiet = () =>
    js(
      '(async()=>{let n=0,last=performance.now();while(n<12){await new Promise(requestAnimationFrame);const now=performance.now();n=now-last<40?n+1:0;last=now;}})()',
    );

  // ---- 滑动中遇到正文重排的校正（上方的图读到新尺寸）：位置与目标一起平移，不放弃这次滑动、不重新落焦，到位时居中，每帧位移平滑。
  {
    const g4 = await G(4);
    await place(g4.top - 40);
    await quiet();
    await js('lands.length=0;window.shifted=0;window.R=rec()');
    await down('s');
    await wait(() => js("lands.includes('early 4')"), 'starts sliding to the audio');
    await js(
      '(()=>{const b=mvCtx.current,t0=mvCtx.view.top;b.pages[2].h+=300;mvCtx.view.layout();window.shifted=mvCtx.view.top-t0;})()',
    );
    await wait(() => js('lands.includes(4)'), 'arrives');
    await up('s');
    const frames = await js('R.stop()');
    await stopAll();
    assert.deepEqual(await js('lands.slice(0,2)'), ['early 4', 4], 'Not abandoned: no landing cancelled or restarted');
    assert.ok(near(await js('mid()'), (await G(4)).at), 'Centred on the audio after the correction');
    // 去掉校正带来的平移后，从起步到到位的每一帧都在前进：没有停住的一帧，也没有回退（帧间隔在无头浏览器里不均匀，不比较步长）
    const steps = frames
        .slice(1)
        .map((f, k) => f.c - frames[k].c - (f.fix !== frames[k].fix ? f.fix - frames[k].fix : 0)),
      from = steps.findIndex((d) => d > 0.01),
      to = steps.findLastIndex((d) => d > 0.01),
      run = steps.slice(from, to + 1);
    assert.ok(from >= 0 && run.every((d) => d > 0.01), 'Moves on in every frame: ' + steps.map(Math.round));
  }

  // ---- 远处的跳转：先定位到目标前半屏，再减速滑入（不滚过中间的页）。
  {
    // 先到目标处热身一次、等主线程静下来（quiet）再回到起点。
    await place((await G(14)).at);
    await quiet();
    await place((await G(0)).at);
    await quiet();
    const g14 = await G(14),
      h = await js('H()');
    await js('window.R=rec()');
    await js('mvCtx.motion.to({i:14,f:0.5})');
    await idle();
    const frames = await js('R.stop()'),
      moving = frames.filter((f) => f.c > frames[0].c + 2),
      // 按真实时间的速度（像素 / 毫秒）、前后两半比较：逐帧的位移受帧间隔和这一帧里运动与记录谁先执行的影响，机器一忙就忽大忽小
      // （帧少的时候三段也不稳），前后两半的平均速度只取决于曲线（总是越来越慢）。
      n = Math.max(1, Math.floor((moving.length - 1) / 2)),
      vs = [0, 1].map((k) => {
        const a = moving[k * n],
          b = moving[Math.min(moving.length - 1, (k + 1) * n)];
        return (b.c - a.c) / Math.max(1, b.t - a.t);
      });
    assert.ok(
      moving[0].c >= g14.at - h / 2 - 80,
      'The first frame is already near the target: ' + [moving[0].c, g14.at],
    );
    assert.ok(moving.length >= 6, 'Then slides in over several frames: ' + moving.length);
    assert.ok(
      vs.every((v, k) => v >= 0 && (!k || v <= vs[k - 1] * 1.1 + 0.05)),
      'Only slowing down into it: ' + vs.map((v) => v.toFixed(2)),
    );
    assert.ok(near(await js('mid()'), g14.at), 'On the target');
  }

  // ---- 点缩略图：缩略图栏在起跳时直接对准目标，正文滑过去，媒体落焦。
  {
    await js('mvCtx.actions.preview()');
    await wait(() => js('preview.clientWidth>0'), 'the strip is pinned');
    await place((await G(2)).at);
    await delay(200);
    const y = await js('(()=>{const s=mvCtx.view.panes[1].starts;return (s[5]+s[6])/2-preview.scrollTop;})()'),
      navBefore = await js('preview.scrollTop');
    await js('lands.length=0;window.R=rec()');
    await js('mvCtx.view.fromPreview(' + y + ')');
    const navAt = await js('frame().then(()=>preview.scrollTop)');
    await idle();
    const frames = await js('R.stop()'),
      navEnd = await js('preview.scrollTop'),
      g5 = await G(5);
    assert.ok(
      Math.abs(navAt - navEnd) <= 2 && Math.abs(navEnd - navBefore) > 20,
      'The strip goes to the target at once: ' + [navBefore, navAt, navEnd],
    );
    assert.ok(
      frames.filter((f) => f.c > frames[0].c + 2 && f.c < g5.at - 2).length >= 3,
      'The reading area slides over several frames',
    );
    assert.ok(near(await js('mid()'), g5.at), 'The video is centred');
    assert.deepEqual(await js('lands'), ['early 5', 5], 'And gets the reading focus');
    await js('mvCtx.actions.preview()');
  }

  // ---- 影音模式的 W / S：不匀速滚动，直接滑到下一个停靠媒体、落焦并播放（'walk'）；按住时停留后接着走，不等播完。
  // 图片在影音模式下被折叠，音频 04 夹在书首（停靠点就是书首的中线，首页之前有保险区，中线落在它里面）；
  // 上一次 W / S 落到的正是它，但视窗之后离开过：从后面的视频往回按 W 仍要落到它、播放；之后按 S 离开它去下一个。
  {
    await js("mvCtx.transport.setMode('media')");
    await place((await G(5)).at);
    await js('lands.length=0');
    await down('w');
    await wait(
      () => js("lands.includes(4)&&!!el('04 a.wav')&&!el('04 a.wav').paused"),
      'lands on the audio and plays it',
    );
    await up('w');
    assert.equal(await js('mvCtx.media.track()?.by'), 'walk', "Played by W / S ('walk')");
    await down('s');
    await wait(() => js('lands.includes(5)'), 'on to the next media');
    await up('s');
    assert.deepEqual(await js('lands.filter(x=>typeof x==="number")'), [4, 5]);
    await stopAll();
    await js("mvCtx.transport.setMode('mixed')");
  }

  // ---- 混合模式的 W / S：落到媒体即播放（'walk'），中线离开视窗即暂停并取消；有后台曲目在播放时只落焦。
  {
    const g11 = await G(11);
    await place(g11.top - 60);
    await js('lands.length=0');
    await down('s');
    await wait(() => js("lands.includes(11)&&!!el('11 b.wav')&&!el('11 b.wav').paused"), 'mixed: lands and plays');
    await up('s');
    assert.equal(await js('mvCtx.media.track()?.by'), 'walk');
    await place(g11.at + (await js('H()')));
    await wait(() => js('mvCtx.media.track()===null'), "the 'walk' media is dropped when scrolled away");
    assert.equal(await js("!el('11 b.wav')||el('11 b.wav').paused"), true, 'And paused');
    const g4 = await G(4);
    await place(g4.at);
    await wait(() => js("!!el('04 a.wav')"));
    await js("mvCtx.media.press(el('04 a.wav'),'bar')");
    await wait(() => js("!el('04 a.wav').paused&&mvCtx.media.track()?.by==='user'"), 'background play');
    await place(g11.top - 60);
    await js('lands.length=0');
    await down('s');
    await wait(() => js('lands.includes(11)'), 'lands on the second audio');
    await up('s');
    await delay(300);
    assert.equal(await js('mvCtx.media.track()?.page.name'), '04 a.wav', 'The background track keeps playing');
    assert.equal(await js("!el('11 b.wav')||el('11 b.wav').paused"), true, 'W / S only moves the reading focus');
    assert.equal(await js('mvCtx.media.focus()?.i'), 11);
    await js('mvClearQueue()');
    await stopAll();
  }

  // ---- 漫画模式的 W / S：只匀速滚动，穿过媒体页，不落焦、不播放。
  {
    await js("mvCtx.transport.setMode('comic')");
    const g4 = await G(4),
      past = (await G(5)).bottom + 50;
    await place(g4.top - 200);
    await js('lands.length=0;window.R=rec()');
    await down('s');
    await wait(() => js('mid()>' + past), 'through the media pages');
    await up('s');
    const frames = await js('R.stop()'),
      steps = frames
        .slice(1)
        .map((f, k) => f.c - frames[k].c)
        .filter((d) => d > 0.01);
    assert.deepEqual(await js('lands'), [], 'No landing in comic mode');
    assert.ok(
      steps.every((d) => d < 30),
      'Steady, no slides: ' + Math.max(...steps),
    );
    assert.equal(await js("[...reader.querySelectorAll('audio,video')].every(m=>m.paused)"), true, 'Nothing plays');
    await js("mvCtx.transport.setMode('mixed')");
  }

  // ---- 起播位置：有折叠规则（影音模式）时滚动路线新落到的媒体从头开始，不读播放位置记忆；混合模式沿用记忆。
  {
    const g11 = await G(11);
    const remember = async () => {
      await place(g11.at);
      await wait(() => js("el('11 b.wav')?.readyState>=1"), 'the audio is loaded');
      await js("(()=>{const e=el('11 b.wav');e.currentTime=1.8;})()");
      await delay(200);
      await place(g11.top - 300);
      await delay(150);
    };
    await remember();
    await js("mvCtx.transport.setMode('media');mvCtx.transport.start()");
    await wait(() => js("!!el('11 b.wav')&&!el('11 b.wav').paused"), 'media mode plays the audio');
    const t1 = await js("el('11 b.wav').currentTime");
    assert.ok(t1 < 1, 'Folding on: from the start: ' + t1);
    await js('mvCtx.transport.stop()');
    await stopAll();
    await js("mvCtx.transport.setMode('mixed')");
    await remember();
    await js('mvCtx.transport.setScrollRate(4);mvCtx.transport.start()');
    await wait(() => js("!!el('11 b.wav')&&!el('11 b.wav').paused"), 'mixed mode plays the audio');
    const t2 = await js("el('11 b.wav').currentTime");
    assert.ok(t2 > 1.5, 'Mixed mode: from where it was: ' + t2);
    await js('mvCtx.transport.stop();mvCtx.transport.setScrollRate(1)');
    await stopAll();
  }
  return 'motion: a reflow correction mid-slide neither abandons nor restarts it, far jumps hop near the target then slide in, thumbnail clicks slide with the strip at the target at once, media mode W / S goes media to media and plays (walk), mixed W / S plays and drops it when scrolled away, only focuses while a background track plays, comic W / S only scrolls, start position: from the head with folding, from memory in mixed mode';
});
