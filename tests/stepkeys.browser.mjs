// W / S、↑ / ↓ 的逐个媒体推进（core/engine.mjs 的 walk / parked / chained、reader/keys.mjs），以及混合模式自动滚动在媒体页上沿即跳到居中
// （core/engine.mjs 的 entering）。书很长、正文窗口化（服务器把 view.mjs 的 limits.strip 改写成 LIMIT），位置一律按书坐标（ctx.view）检查：
// 图片上匀速（650 px/s × 滚动速率）、进入媒体页即跳到居中并落焦（ctx.media.land）、停留后跳到紧挨的媒体或从居中处滚出去、
// 按下时已停在媒体上直接接着走、书尾夹到尽头的媒体、换窗时位置连续。独立临时配置 + OPFS 里现场生成的测试图与媒体，不碰任何真实数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

const LIMIT = 10000,
  N = 40,
  MEDIA = { 12: '12 a.wav', 13: '13 v.webm', 30: '30 c.wav', 39: '39 t.wav' };
const serve = (path, data) =>
  path === 'src/reader/view.mjs' ? String(data).replace('strip: 6000000', 'strip: ' + LIMIT) : null;
const height = (i) => 900 + ((i * 373) % 600);

await browserTest(
  { name: 'stepkeys', media: true, autoplay: true, lang: 'en-US', serve },
  async ({ js, wait, delay, cdp }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    assert.equal(await js(`import('./src/reader/view.mjs').then(m=>m.limits.strip)`), LIMIT, 'The served limit');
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
      window.lands=[];const orig=mvCtx.media.land;mvCtx.media.land=function(i){lands.push(i);return orig?.call(this,i);};`);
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
    const speed = (fr) => (fr.at(-1).c - fr[0].c) / ((fr.at(-1).t - fr[0].t) / 1000);

    // ---- 按住 S：图片上匀速（1.0× = 650 px/s），中线到达音频页上沿即跳到居中、落焦并停留，停留后直接跳到紧挨的视频（再停留），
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
    assert.deepEqual(none(frames, g12.top, g12.at), [], 'Jumps from the top edge straight to the centre');
    assert.deepEqual(none(frames, g12.at, g13.at), [], 'Jumps straight to the adjacent video');
    const at12 = frames.filter((f) => near(f.c, g12.at)),
      at13 = frames.filter((f) => near(f.c, g13.at));
    const dwell = at13[0].t - at12[0].t;
    assert.ok(dwell > 320 && dwell < 700, 'Stays about 0.4 s on the audio: ' + dwell);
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

    // ---- 按住 W 从下进入视频页：跳到居中、落焦。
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
    await down('w');
    await up('w');
    await wait(async () => near(await js('mid()'), g12.at), 'W from a parked video jumps to the audio');
    await down('s');
    await up('s');
    await wait(async () => near(await js('mid()'), g13.at), 'S jumps back to the video');
    assert.deepEqual(await js('lands'), [12, 13]);
    // 停在视频上、下一页是图片：按住 S 立即匀速滚出去，不先停留、不吸回。
    await js('window.R=rec()');
    await down('s');
    await delay(300);
    await up('s');
    frames = await js('R.stop()');
    assert.ok(frames.at(-1).c > g13.at + 100, 'Scrolls out at once: ' + (frames.at(-1).c - g13.at));
    assert.ok(frames.filter((f) => near(f.c, g13.at)).length < 6, 'No dwell when pressed on a media');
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
    await down('w');
    await delay(250);
    await up('w');
    assert.ok((await js('mid()')) < g39.hi - 60, 'W from the end scrolls up at once');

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
        (f, k) => !k || (f.c >= frames[k - 1].c - 0.5 && (f.c - frames[k - 1].c < 120 || near(f.c, g12.at))),
      ),
      'Continuous across windows',
    );
    assert.ok(near(await js('mid()'), g12.at), 'Centred on the audio deep in the book');

    // ---- 混合模式的自动滚动：中线到达媒体页上沿即跳到居中处播放并落焦（不滚到中线对齐）。
    await js(`document.querySelector('#controlbar [data-id="mode-mixed"]').click()`);
    await js('mvCtx.transport.setScrollRate(4)');
    await place(g30.top - 700);
    await js('lands.length=0;window.R=rec();mvCtx.transport.start()');
    await wait(
      () =>
        js(`[...reader.querySelectorAll('audio')].some(m=>!m.paused&&m.closest('.page').dataset.name==='30 c.wav')`),
      'auto-scroll plays the audio',
    );
    frames = await js('mvCtx.transport.stop();R.stop()');
    await js('mvCtx.transport.setScrollRate(1)');
    // 逐帧记录比跳转晚一帧（播放可能在下一帧记下之前就被检测到）：居中按停下后的位置检查。
    assert.ok(near(await js('mid()'), g30.at), 'Stops with the audio centred: ' + (await js('mid()')) + ' / ' + g30.at);
    assert.ok(
      frames.some((f) => f.c > g30.top - 80 && f.c < g30.top + 2),
      'Scrolled up to its top edge',
    );
    assert.deepEqual(none(frames, g30.top, g30.at), [], 'Then jumped straight to the centre');
    assert.deepEqual(await js('lands'), [30], 'Auto-scroll lands on the media it plays');
    assert.equal(await js('mvCtx.media.focus()?.i'), 30, 'The media auto-scroll stopped on has the reading focus');
    return 'W / S: steady over images (scroll speed applies), land on media and dwell, step to adjacent media, leave to images, the clamped last media, across windows; mixed auto-scroll jumps from the top edge';
  },
);
