// W / S、↑ / ↓ 的逐个媒体推进（core/engine.mjs 的 walk / parked / chained、reader/keys.mjs），以及混合模式自动滚动在媒体页上沿即滑到居中
// （core/engine.mjs 的 entering）。书很长、正文窗口化（服务器把 limits.mjs 的 limits.strip 改写成 LIMIT），位置一律按书坐标（ctx.view）检查：
// 图片上匀速（650 px/s × 滚动速率）、进入媒体页即滑到居中（不瞬移）并落焦（ctx.media.land）、停留后滑到紧挨的媒体或从居中处滚出去、
// 按下时已停在媒体上直接接着走、书尾夹到尽头的媒体、换窗时位置连续。独立临时配置 + OPFS 里现场生成的测试图与媒体，不碰任何真实数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

const LIMIT = 10000,
  N = 40,
  MEDIA = { 12: '12 a.wav', 13: '13 v.webm', 30: '30 c.wav', 39: '39 t.wav' };
const serve = (path, data) =>
  path === 'src/reader/limits.mjs' ? String(data).replace('strip: 6000000', 'strip: ' + LIMIT) : null;
const height = (i) => 900 + ((i * 373) % 600);

await browserTest(
  { name: 'stepkeys', media: true, autoplay: true, lang: 'en-US', serve },
  async ({ js, wait, delay, cdp }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    assert.equal(await js(`import('./src/reader/limits.mjs').then(m=>m.limits.strip)`), LIMIT, 'The served limit');
    await js(`localStorage.setItem('mv2:autoplay','false')`);
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Steps',{create:true});
      const media=${JSON.stringify(MEDIA)};
      for(let i=0;i<${N};i++){
        if(media[i]){await mvMedia.write(dir,media[i],media[i].endsWith('.webm')?await mvMedia.webm({seconds:1,width:320,height:180}):mvMedia.wav({seconds:1}));continue;}
        const h=900+(i*373)%600;
        await mvMedia.write(dir,String(i).padStart(2,'0')+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="'+h+'"><rect width="100%" height="100%" fill="hsl('+i*37+',50%,40%)"/><text x="20" y="80" font-size="60" fill="white">'+(i+1)+'</text></svg>'],{type:'image/svg+xml'}));}
      window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`bookTitle.textContent==='Steps'&&mvCtx.current?.pages.length===${N}`), 'the book');
    // 图片尺寸事先写进记录，读到图片后不再重排。
    await js(
      `(async()=>{const b=mvCtx.current;b.pages.forEach((p,i)=>{if(/\\.svg$/.test(p.name)){p.w=600;p.h=900+(i*373)%600;}});await mvCtx.persist(b);mvCtx.view.layout();})()`,
    );
    assert.deepEqual(
      await js(`mvCtx.current.pages.map((p,i)=>p.name.endsWith('.svg')?null:i).filter(i=>i!=null)`),
      Object.keys(MEDIA).map(Number),
      'Media pages where expected',
    );
    await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
      window.H=()=>reader.clientHeight;
      window.mid=()=>mvCtx.view.top+H()/2;
      // 第 i 页的停靠点（书坐标的中线，夹在中线能到的范围内）与上下沿。
      window.geo=i=>{const v=mvCtx.view,s=v.panes[0].starts,lo=H()/2,hi=v.height-H()/2;return {top:s[i],bottom:s[i+1],at:Math.min(hi,Math.max(lo,(s[i]+s[i+1])/2)),lo,hi};};
      window.coherent=()=>{const v=mvCtx.view,s=v.panes[0].starts,r=reader.getBoundingClientRect(),top=v.top;
        for(const [i,n] of v.panes[0].slots){const d=n.getBoundingClientRect().top-r.top-(s[i]-top);if(Math.abs(d)>1)return 'page '+(i+1)+' off by '+d;}return true;};
      window.rec=()=>{const out=[];let on=true;const tick=()=>{if(!on)return;out.push({t:performance.now(),c:mid(),base:mvCtx.view.base,ok:coherent()});requestAnimationFrame(tick);};
        requestAnimationFrame(tick);return {stop(){on=false;return out;}};};
      window.lands=[];window.early=[];const orig=mvCtx.media.land;mvCtx.media.land=function(i,to){if(to!=null)early.push(i);else if(i>=0)lands.push(i);return orig?.call(this,i,to);};
      // 在页面里合成按键（同一段脚本里连按，中间不隔帧）。
      window.press=(key,code,type='keydown')=>reader.dispatchEvent(new KeyboardEvent(type,{key,code,bubbles:true,cancelable:true}));
      window.tapKey=(key,code)=>{press(key,code);press(key,code,'keyup');};`);
    await js('reader.focus()');
    const T = await js('mvCtx.view.height');
    assert.ok(T > 5 * LIMIT, 'The book spans several windows: ' + T);
    const codes = { s: ['KeyS', 83], w: ['KeyW', 87], ArrowDown: ['ArrowDown', 40], ArrowUp: ['ArrowUp', 38] };
    const down = (k) =>
      cdp('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: k,
        code: codes[k][0],
        windowsVirtualKeyCode: codes[k][1],
        ...(k.length === 1 ? { text: k } : {}),
      });
    const up = (k) =>
      cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: codes[k][0], windowsVirtualKeyCode: codes[k][1] });
    const space = async () => {
      await cdp('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: ' ',
        code: 'Space',
        windowsVirtualKeyCode: 32,
        text: ' ',
      });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    };
    // 阅读焦点在第 i 页（未选中的媒体带 .mv-focus），空格播放它（成为当前曲目）；随后暂停，不让它播完接续。
    const focusPlays = async (i, what) => {
      await wait(() => js(`mvCtx.media.focus()?.i===${i}`), what + ': the reading focus');
      assert.equal(
        await js(`[...reader.querySelectorAll('.page.mv-focus')].map(n=>n.dataset.name).join()`),
        MEDIA[i],
        what + ': only it is marked',
      );
      await space();
      await wait(() => js(`mvCtx.media.track()?.page.name===${JSON.stringify(MEDIA[i])}`), what + ': Space plays it');
      await js(`mvCtx.player.list().forEach(p=>{p.wantPlay=false;p.el.pause();})`);
      assert.equal(await js('mvCtx.transport.running'), false, what + ': without starting auto-scroll');
    };
    // 把中线放到 c（书坐标），等一帧。
    const place = (c) => js(`(async()=>{mvCtx.view.top=${c}-H()/2;await frame();await frame();return mid();})()`);
    const G = (i) => js(`geo(${i})`);
    const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;
    const none = (frames, a, b) => frames.filter((f) => f.c > a + 2 && f.c < b - 2).map((f) => f.c);
    const coherentAll = (frames, what) =>
      frames.forEach((f, k) => assert.equal(f.ok, true, what + ': slots match book coordinates at frame ' + k));
    // 从 a 滑到 b（中线，书坐标；向下）：中间有连续的几帧（不是瞬移）、一直向前、不到 0.65 秒到位。
    const slid = (frames, a, b, what) => {
      const k0 = frames.findLastIndex((f) => f.c <= a + 2),
        k1 = frames.findIndex((f, k) => k > k0 && f.c >= b - 2);
      assert.ok(k0 >= 0 && k1 > k0, what + ': reaches the target');
      const mid = frames.slice(k0 + 1, k1);
      assert.ok(mid.length >= 3, what + ': slides over several frames, not a jump: ' + mid.length);
      assert.ok(
        mid.every((f, k) => f.c >= (k ? mid[k - 1].c : frames[k0].c) - 0.5),
        what + ': always forward',
      );
      const ms = frames[k1].t - frames[k0].t;
      assert.ok(ms < 650, what + ': arrives quickly: ' + ms);
    };
    const speed = (fr) => (fr.at(-1).c - fr[0].c) / ((fr.at(-1).t - fr[0].t) / 1000);

    // ---- 按住 S：图片上匀速（1.0× = 650 px/s），中线到达音频页上沿即滑到居中、落焦并停留，停留后滑到紧挨的视频（再停留），
    // 之后从视频居中处匀速滚出去。
    const [g12, g13] = [await G(12), await G(13)];
    await place(g12.top - 350);
    await js('lands.length=0;window.R=rec()');
    await down('s');
    await wait(() => js('lands.includes(13)'), 'lands on the video');
    await delay(900);
    await up('s');
    let frames = await js('R.stop()');
    coherentAll(frames, 'Hold S');
    assert.deepEqual((await js('lands')).slice(0, 2), [12, 13], 'Lands on the audio, then the adjacent video');
    const before = frames.filter((f) => f.c < g12.top - 20);
    const v1 = speed(before);
    assert.ok(v1 > 650 * 0.75 && v1 < 650 * 1.25, 'Steady 650 px/s over images: ' + v1);
    slid(frames, g12.top, g12.at, 'From the top edge to the centre');
    slid(frames, g12.at, g13.at, 'To the adjacent video');
    const at12 = frames.filter((f) => near(f.c, g12.at)),
      at13 = frames.filter((f) => near(f.c, g13.at));
    const dwell = at12.at(-1).t - at12[0].t;
    // 停留 600 ms（DWELL）后接着走；机器忙时首尾两帧的间隔会拉长，上限只防「永远停在那里」。
    assert.ok(dwell > 320 && dwell < 1500, 'Stays about 0.6 s on the audio: ' + dwell);
    assert.ok(at13.at(-1).t - at13[0].t > 320, 'Stays on the video too');
    const after = frames.filter((f) => f.c > g13.at + 20);
    assert.ok(after.length > 5, 'Then scrolls out of the video');
    assert.ok(
      after.every((f, k) => !k || (f.c >= after[k - 1].c && f.c - after[k - 1].c < 40)),
      'Steadily, without jumps',
    );

    // ---- 滚动速率 2.0×：W / S 同样加快（1300 px/s）。
    await js('mvCtx.transport.setScrollRate(2)');
    await place((await G(5)).top + 100);
    await js('window.R=rec()');
    await down('s');
    await delay(500);
    await up('s');
    frames = await js('R.stop()');
    const v2 = speed(frames.slice(2));
    assert.ok(v2 > 1300 * 0.75 && v2 < 1300 * 1.25, '2.0× scrolls at 1300 px/s: ' + v2);
    await js('mvCtx.transport.setScrollRate(1)');

    // ---- 按住 W 从下进入视频页：滑到居中、落焦。
    await place(g13.bottom + 120);
    await js('lands.length=0');
    await down('w');
    await wait(() => js('lands.length>0'), 'lands going up');
    await up('w');
    assert.deepEqual(await js('lands'), [13], 'W lands on the video from below');
    assert.ok(near(await js('mid()'), g13.at), 'Centred on the video');
    await focusPlays(13, 'W lands on the video');
    // 已停在视频上：点按 W 立即跳到紧挨的音频（不停留），点按 S 跳回视频。
    await js('lands.length=0');
    // 先落焦、再滑动：按下的那一刻阅读焦点已经在音频上，画面还没到。
    const pressed = await js(
      `(()=>{tapKey('w','KeyW');return {focus:mvCtx.media.focus()?.i,c:mid(),early:early.slice(-1)[0]};})()`,
    );
    assert.equal(pressed.focus, 12, 'The reading focus lands before the slide');
    assert.equal(pressed.early, 12);
    assert.ok(!near(pressed.c, g12.at, 20), 'The view is still on its way: ' + pressed.c);
    await wait(() => js('lands.includes(12)'), 'W from a parked video slides to the audio');
    assert.ok(near(await js('mid()'), g12.at), 'Centred on the audio');
    await down('s');
    await up('s');
    await wait(() => js('lands.includes(13)'), 'S slides back to the video');
    assert.ok(near(await js('mid()'), g13.at), 'Centred on the video again');
    assert.deepEqual(await js('lands'), [12, 13]);
    // 滑动中再按：当作已经到了正在滑向的媒体，从当前位置接着滑向新的目标（这里往回：W 滑向音频的途中按 S，回到视频）。
    await js('lands.length=0;window.R=rec()');
    const turnedBack = await js(
      `(async()=>{tapKey('w','KeyW');await frame();await frame();await frame();const c=mid();tapKey('s','KeyS');return {c,focus:mvCtx.media.focus()?.i};})()`,
    );
    assert.ok(turnedBack.c < g13.at - 2 && turnedBack.c > g12.at + 2, 'Pressed S half-way: ' + turnedBack.c);
    assert.equal(turnedBack.focus, 13, 'The focus goes to the new target at once');
    await wait(() => js('lands.includes(13)'), 'slides on to the new target');
    frames = await js('R.stop()');
    assert.deepEqual(await js('lands'), [13], 'Only the new target is arrived at');
    assert.ok(
      frames.every((f) => f.c >= g12.at + 2),
      'Never reaches the first target',
    );
    assert.ok(
      frames.every((f, k) => !k || Math.abs(f.c - frames[k - 1].c) < 150),
      'From where it was, without a jump',
    );
    assert.ok(near(await js('mid()'), g13.at), 'Ends centred on the video');
    // 停在视频上、下一页是图片：按住 S 立即匀速滚出去，不先停留、不吸回。
    await js('window.R=rec()');
    await down('s');
    await delay(300);
    await up('s');
    frames = await js('R.stop()');
    assert.ok(frames.at(-1).c > g13.at + 100, 'Scrolls out at once: ' + (frames.at(-1).c - g13.at));
    assert.ok(frames.filter((f) => near(f.c, g13.at)).length < 6, 'No dwell when pressed on a media');
    // ---- A / D 翻屏：滑过去（不瞬移），连按两次从正在滑向的位置再翻一屏、接着滑过去。
    {
      const span = (await js('H()')) - 64,
        top0 = (await place((await G(5)).top + 300)) - (await js('H()')) / 2;
      await js('window.R=rec()');
      await js(`tapKey('d','KeyD')`);
      await wait(async () => near(await js('mvCtx.view.top'), top0 + span), 'D turns one screen');
      frames = await js('R.stop()');
      const c0 = top0 + (await js('H()')) / 2,
        mids = frames.filter((f) => f.c > c0 + 2 && f.c < c0 + span - 2);
      assert.ok(mids.length >= 3, 'D slides over several frames: ' + mids.length);
      assert.ok(
        mids.every((f, k) => !k || f.c >= mids[k - 1].c - 0.5),
        'Always forward',
      );
      assert.ok(mids.at(-1).t - mids[0].t < 600, 'Within about half a second');
      await js(`tapKey('d','KeyD');tapKey('d','KeyD')`);
      await wait(async () => near(await js('mvCtx.view.top'), top0 + 3 * span), 'two quick presses add up');
      await js('window.R=rec()');
      await js(`tapKey('a','KeyA')`);
      await wait(async () => near(await js('mvCtx.view.top'), top0 + 2 * span), 'A turns back');
      frames = await js('R.stop()');
      assert.ok(frames.filter((f) => f.c < c0 + 3 * span - 2 && f.c > c0 + 2 * span + 2).length >= 3, 'A slides too');
    }
    // ↓ / ↑ 与 S / W 相同。
    const g30 = await G(30);
    await place(g30.top - 60);
    await js('lands.length=0');
    await down('ArrowDown');
    await wait(() => js('lands.length>0'), 'ArrowDown lands');
    await up('ArrowDown');
    assert.deepEqual(await js('lands'), [30]);
    assert.ok(near(await js('mid()'), g30.at), 'ArrowDown: centred on the audio');

    // ---- 书尾的音频（无法居中，夹到尽头）：按住 S 到尽头即落到它，之后一直按住也不反复落焦；按 W 立即往上滚。
    const g39 = await G(39);
    assert.ok(g39.at < (g39.top + g39.bottom) / 2, 'The last audio cannot be centred');
    await place(g39.hi - 500);
    await js('lands.length=0');
    await down('s');
    await wait(() => js('lands.includes(39)'), 'lands on the last audio');
    await delay(1200);
    await up('s');
    assert.deepEqual(await js('lands'), [39], 'Lands once at the end');
    assert.ok(near(await js('mvCtx.view.top'), await js('mvCtx.view.max')), 'At the end of the book');
    await focusPlays(39, 'The last audio, which cannot be centred');
    // 按 W 立即往上滚：不先落到下面看得见、却到不了居中处的这个音频（不重新落焦、不停留）。
    await js('lands.length=0;early.length=0');
    await down('w');
    await wait(async () => (await js('mid()')) < g39.hi - 60, 'W from the end scrolls up');
    await up('w');
    assert.deepEqual(await js('[lands,early]'), [[], []], 'Without landing on the last audio again');

    // ---- 换窗：按住 S 越过多个窗口，位置连续（书坐标），落到深处的媒体。
    await place(800);
    await js('mvCtx.transport.setScrollRate(4);lands.length=0;window.R=rec()');
    await down('s');
    await wait(() => js('lands.includes(12)'), 'reaches the audio across windows');
    await up('s');
    await js('mvCtx.transport.setScrollRate(1)');
    frames = await js('R.stop()');
    coherentAll(frames, 'Across windows');
    assert.ok(
      frames.some((f, k) => k && f.base !== frames[k - 1].base),
      'Crosses a window edge',
    );
    assert.ok(
      frames.every(
        // 步长按帧间隔折算（4.0× = 2600 px/s）：机器忙时帧间隔拉长，每帧的位移随之变大，不算跳变。
        (f, k) =>
          !k ||
          (f.c >= frames[k - 1].c - 0.5 &&
            (f.c - frames[k - 1].c < 120 + (2600 * (f.t - frames[k - 1].t)) / 1000 || near(f.c, g12.at))),
      ),
      'Continuous across windows',
    );
    assert.ok(near(await js('mid()'), g12.at), 'Centred on the audio deep in the book');

    // ---- 混合模式的自动滚动：中线到达媒体页上沿即滑到居中处播放并落焦（不匀速滚到中线对齐）。
    await js(`document.querySelector('#controlbar [data-id="mode-mixed"]').click()`);
    await js('mvCtx.transport.setScrollRate(4)');
    await place(g30.top - 700);
    await js('lands.length=0;window.R=rec();mvCtx.transport.start()');
    await wait(
      () =>
        js(`[...reader.querySelectorAll('audio')].some(m=>!m.paused&&m.closest('.page').dataset.name==='30 c.wav')`),
      'auto-scroll plays the audio',
    );
    // 到位与开始播放在同一帧：检测到播放时录帧可能还没记下到位的那一帧，停下自动滚动后多等一帧再取。
    frames = await js('(async()=>{mvCtx.transport.stop();await frame();return R.stop()})()');
    await js('mvCtx.transport.setScrollRate(1)');
    // 逐帧记录比跳转晚一帧（播放可能在下一帧记下之前就被检测到）：居中按停下后的位置检查。
    assert.ok(near(await js('mid()'), g30.at), 'Stops with the audio centred: ' + (await js('mid()')) + ' / ' + g30.at);
    assert.ok(
      frames.some((f) => f.c > g30.top - 80 && f.c < g30.top + 2),
      'Scrolled up to its top edge',
    );
    slid(frames, g30.top, g30.at, 'Then slid to the centre');
    assert.deepEqual(await js('lands'), [30], 'Auto-scroll lands on the media it plays');
    assert.equal(await js('mvCtx.media.focus()?.i'), 30, 'The media auto-scroll stopped on has the reading focus');
    return 'W / S: steady over images (scroll speed applies), land on media and dwell, step to adjacent media, leave to images, the clamped last media, across windows; mixed auto-scroll jumps from the top edge';
  },
);
