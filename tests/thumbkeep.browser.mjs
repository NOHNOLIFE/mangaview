// 视频的小图与封面、中键（reader/thumbs.mjs 的 ctx.frames、shelf/covercache.mjs 的 sweepFrames、ui/middle.mjs 的 middle）：
// - 截帧分三档：画中画列表的详情框（指向的）正在播放也立即生成、作废的请求不做；缩略图栏（可见的）正在播放也生成、两张之间留间隔；
//   看不见的含视频的书的封面（后台）只在没有媒体播放时生成；
// - 当前曲目是视频时暂停、切换曲目时把当前画面存为该文件的小图（接近纯黑的不存、30 秒内不重复写），缩略图栏与详情框随之换上，书的封面不变；
//   过期后封面照常显示；
// - 中键：正文、缩略图栏、全屏缩略图里的视频、音频在画中画里打开并播放（主窗口不滚动），不触发中键自动滚动；图片上照旧。
// 独立临时配置 + OPFS 测试数据，音频、视频由 tests/media-fixtures.mjs 现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'thumbkeep', size: '1000,1000', media: true, autoplay: true, lang: 'en-US' },
  async ({ js, wait, delay, cdp, shot, key }) => {
    // 记下截帧（应用自己打开视频文件，preload 为 auto、不在文档里）的时刻。
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.grabs=[];const d=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
      Object.defineProperty(HTMLMediaElement.prototype,'src',{get(){return d.get.call(this);},set(v){if(v&&this.preload==='auto'&&!this.isConnected)window.grabs.push(performance.now());d.set.call(this,v);},configurable:true});`,
    });
    await cdp('Page.reload');
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    await js(`localStorage.setItem('mv2:autoplay','false');localStorage.setItem('mv2:deckPin',JSON.stringify('all'))`);
    const gesture = (expression) => cdp('Runtime.evaluate', { expression, awaitPromise: true, userGesture: true });
    await js(`window.store=()=>import('./src/core/store.mjs');
      window.rec=k=>store().then(({thumbs})=>thumbs('get',k));
      window.book=t=>[...mvCtx.books.values()].find(b=>b.title===t);
      window.pg=(t,n)=>book(t).pages.find(p=>p.name===n);
      window.Q=()=>mvCtx.media.queue;
      window.track=()=>Q().track()?.page.name??null;
      window.W=()=>mvCtx.deck.window();window.D=()=>W()?.document??null;
      window.rowOf=n=>[...(D()?.querySelectorAll('.deck-item')??[])].find(r=>r.item.page.name===n)??null;
      window.over=n=>rowOf(n).dispatchEvent(new (W().PointerEvent)('pointerover',{bubbles:true,pointerType:'mouse'}));
      window.cardImg=()=>D()?.querySelector('.fc:popover-open .fc-thumb > img.fc-frame')??null;
      window.stripFrame=n=>document.querySelector('#preview .page[data-name="'+CSS.escape(n)+'"] .mv-tile>img.mv-frame');
      window.el=n=>mvCtx.player.list().find(p=>p.page.name===n)?.el??null;
      window.openBook=async t=>{const s=await import('./src/reader/session.mjs');s.select(book(t));};
      window.thumbUrl=k=>import('./src/reader/thumbs.mjs').then(m=>m.getThumb(k)).then(t=>t?.url??null);
      window.blackWebm=async seconds=>{const c=document.createElement('canvas');c.width=320;c.height=180;const g=c.getContext('2d'),stream=c.captureStream(24);
        const r=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'}),chunks=[];r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
        const draw=()=>{g.fillStyle='#000';g.fillRect(0,0,320,180);};draw();const timer=setInterval(draw,1000/24);r.start(100);await new Promise(x=>setTimeout(x,seconds*1000));
        const done=new Promise(x=>{r.onstop=x;});r.stop();await done;clearInterval(timer);for(const t of stream.getTracks())t.stop();return mvMedia.withDuration(new Blob(chunks,{type:'video/webm'}),seconds*1000);};`);
    const add = (name, files, button) =>
      js(`(async()=>{const r=await navigator.storage.getDirectory(),d=await r.getDirectoryHandle('${name}',{create:true});${files}
      window.showDirectoryPicker=async()=>d;document.querySelector('${button}').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    const svg = `new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="teal"/></svg>'],{type:'image/svg+xml'})`;
    // Clips：封面是图片；一段长音频、三个视频（04 全黑）。Vids：封面取自视频。
    await add(
      'Clips',
      `await mvMedia.write(d,'00.svg',${svg});await mvMedia.write(d,'01 a.wav',mvMedia.wav({seconds:90}));
      await mvMedia.write(d,'02 v.webm',await mvMedia.webm({seconds:3}));await mvMedia.write(d,'03 w.webm',await mvMedia.webm({seconds:3}));
      await mvMedia.write(d,'04 dark.webm',await blackWebm(3));`,
      '#empty [data-act="folder"]',
    );
    await wait(() => js(`bookTitle.textContent==='Clips'`), 'Clips');
    const clips = await js(`book('Clips').id`);
    await js(`Q().play({book:book('Clips'),page:pg('Clips','01 a.wav')})`);
    await wait(() => js('Q().playing()&&el("01 a.wav")?.currentTime>0'), 'the audio plays');

    // 后台：正在播放时不为看不见的含视频的书生成封面。
    await add(
      'Vids',
      `await mvMedia.write(d,'01 c.webm',await mvMedia.webm({seconds:3}));await mvMedia.write(d,'02 d.wav',mvMedia.wav({seconds:1}));`,
      '#bar [data-act="folder"]',
    );
    await wait(() => js(`bookTitle.textContent==='Vids'`), 'Vids');
    const vids = await js(`book('Vids').id`);
    await delay(4500);
    assert.equal(await js('Q().playing()'), true);
    assert.deepEqual(
      await js(
        `(async()=>[!!book('Vids').fp?.thumb,!!(await rec('${vids}:cover')),!!(await rec('${vids}:vt:01 c.webm'))])()`,
      ),
      [false, false, false],
      'No background cover while something plays',
    );
    await js(`openBook('Clips')`);
    await wait(() => js(`bookTitle.textContent==='Clips'`), 'back to Clips');

    // 指向的：画中画列表里悬停视频项，正在播放也立即生成画面，生成中是占位，完成后就地换上。
    await gesture('mvCtx.deck.entry(mvCtx.media.target())');
    await wait(() => js('!!rowOf("02 v.webm")'), 'the play list in picture-in-picture');
    await wait(() => js(`D().querySelector('.deck-side')?.classList.contains('revealed')`), 'the list is shown');
    assert.equal(await js(`rec('${clips}:vt:02 v.webm').then(r=>!!r)`), false);
    await js('over("02 v.webm")');
    await wait(() => js(`!!D().querySelector('.fc:popover-open .fc-thumb')`), 'the file card');
    await wait(() => js('cardImg()?.complete&&cardImg().naturalWidth>0'), 'the frame comes while the audio plays');
    assert.equal(await js('Q().playing()'), true, 'Still playing');
    assert.ok(await js(`(async()=>!!(await rec('${clips}:vt:02 v.webm'))?.blob)()`), 'The frame is kept');
    await shot('thumbkeep-card');
    // 作废的请求（指针移走）没开始就丢掉，不截帧。
    assert.equal(
      await js(
        `(async()=>{const c=new AbortController(),p=mvCtx.frames.want(book('Clips'),pg('Clips','03 w.webm'),c.signal);c.abort();try{await p;return 'done';}catch(e){return e.name;}})()`,
      ),
      'AbortError',
    );
    await delay(1500);
    assert.equal(await js(`rec('${clips}:vt:03 w.webm').then(r=>!!r)`), false, 'A cancelled request grabs nothing');
    await js(
      `D().querySelector('.deck-list').dispatchEvent(new (W().PointerEvent)('pointerleave',{pointerType:'mouse'}))`,
    );

    // 可见的：缩略图栏里的视频正在播放时也生成，两张之间至少隔约 1.5 秒。
    const g0 = await js('grabs.length');
    await js(`document.querySelector('#bar [data-act="preview"]').click()`);
    await wait(() => js(`!!document.querySelector('#preview .page[data-name="02 v.webm"]')`), 'the strip');
    await js('preview.scrollTop=preview.scrollHeight');
    await wait(
      () => js(`stripFrame('03 w.webm')?.naturalWidth>0&&stripFrame('04 dark.webm')?.naturalWidth>0`),
      'strip frames while playing',
    );
    assert.equal(await js('Q().playing()'), true, 'Still playing');
    const gaps = await js(`grabs.slice(${g0}).map((t,i,a)=>i?t-a[i-1]:null).slice(1)`);
    assert.equal(gaps.length, 1, 'Two new grabs (02 is stored)');
    assert.ok(gaps[0] >= 1400, 'A gap between two grabs while playing: ' + gaps[0]);

    // 播放位置的画面：视频暂停时把当前画面存为它的小图，缩略图栏、详情框随之换上。
    await js(`Q().play({book:book('Clips'),page:pg('Clips','02 v.webm')})`);
    await wait(() => js('track()==="02 v.webm"&&el("02 v.webm")?.currentTime>1.6'), 'the video plays');
    await js('Q().toggle()');
    await wait(() => js(`(async()=>!!(await rec('${clips}:vp:02 v.webm')))()`), 'position frame saved');
    const vp = await js(
      `(async()=>{const r=await rec('${clips}:vp:02 v.webm');return {t:r.t,stamp:r.stamp,at:r.at,w:r.w,now:el('02 v.webm').currentTime};})()`,
    );
    assert.ok(Math.abs(vp.t - vp.now) < 0.3 && vp.t > 1.5, 'At the paused position: ' + JSON.stringify(vp));
    assert.match(vp.stamp, /^\d+:\d+$/);
    assert.equal(vp.w, 320);
    await wait(
      async () => (await js(`stripFrame('02 v.webm')?.src`)) === (await js(`thumbUrl('${clips}:vp:02 v.webm')`)),
      'the strip shows the position frame',
    );
    assert.equal(
      await js(`mvCtx.frames.cached(book('Clips'),pg('Clips','02 v.webm')).then(t=>t.url)`),
      await js(`thumbUrl('${clips}:vp:02 v.webm')`),
      'The position frame comes first',
    );
    await js('over("02 v.webm")');
    await wait(
      async () => (await js(`cardImg()?.src`)) === (await js(`thumbUrl('${clips}:vp:02 v.webm')`)),
      'the file card shows the position frame',
    );
    await js(
      `D().querySelector('.deck-list').dispatchEvent(new (W().PointerEvent)('pointerleave',{pointerType:'mouse'}))`,
    );
    // 30 秒内再暂停不再写入。
    await js('Q().toggle()');
    await wait(() => js('Q().playing()&&el("02 v.webm").currentTime<2.6'), 'plays again');
    await delay(300);
    await js('Q().playing()&&Q().toggle()');
    await delay(1200);
    assert.equal(await js(`rec('${clips}:vp:02 v.webm').then(r=>r.at)`), vp.at, 'No second write within 30 s');
    // 切到别的曲目时（原曲目还在播放）存下原曲目的画面；接近纯黑的画面不存。
    await js(`Q().play({book:book('Clips'),page:pg('Clips','03 w.webm')})`);
    await wait(() => js('track()==="03 w.webm"&&el("03 w.webm")?.currentTime>1.2&&Q().playing()'), '03 plays');
    await js(`Q().play({book:book('Clips'),page:pg('Clips','04 dark.webm')})`);
    await wait(() => js(`(async()=>!!(await rec('${clips}:vp:03 w.webm')))()`), 'saved on switching tracks');
    await wait(() => js('track()==="04 dark.webm"&&el("04 dark.webm")?.currentTime>1.2'), 'the black video plays');
    await js('Q().toggle()');
    await delay(1500);
    assert.equal(await js(`rec('${clips}:vp:04 dark.webm').then(r=>!!r)`), false, 'A near-black frame is not kept');
    assert.ok(await js(`stripFrame('04 dark.webm')?.naturalWidth>0`), 'The black video keeps its frame');

    // 后台：没有媒体在播放时补上看不见的书的封面（视频片长约 10% 处），持久化。
    assert.equal(await js('Q().playing()'), false);
    await wait(() => js(`!!book('Vids').fp?.thumb`), 'the background cover');
    const fp = await js(`book('Vids').fp`);
    assert.deepEqual([fp.pic, fp.src], ['01 c.webm', 'auto'], 'Cover from the video');
    const cover = await js(`rec('${vids}:cover').then(r=>r.blob.size)`);
    assert.ok(cover > 0);
    // 封面不随播放位置变。
    await js(`Q().play({book:book('Vids'),page:pg('Vids','01 c.webm')})`);
    await wait(() => js('track()==="01 c.webm"&&el("01 c.webm")?.currentTime>1.4'), 'Vids plays');
    await js('Q().toggle()');
    await wait(() => js(`(async()=>!!(await rec('${vids}:vp:01 c.webm')))()`), 'position frame of Vids');
    await delay(1500);
    assert.deepEqual(
      [await js(`book('Vids').fp.src`), await js(`rec('${vids}:cover').then(r=>r.blob.size)`)],
      ['auto', cover],
      'The cover does not follow the play position',
    );

    // 中键：正文里的视频在画中画里打开并播放（窗口没开就打开），主窗口不滚动；不触发中键自动滚动。
    await js(
      `window.__md=[];document.addEventListener('mousedown',e=>{if(e.button===1)__md.push(e.defaultPrevented);})`,
    );
    const middle = async (x, y) => {
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await cdp('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        button: 'middle',
        buttons: 4,
        clickCount: 1,
        x,
        y,
      });
      await cdp('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        button: 'middle',
        buttons: 0,
        clickCount: 1,
        x,
        y,
      });
    };
    const mid = (sel) =>
      js(
        `(()=>{const r=${sel}.getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+Math.min(r.height/2,80))];})()`,
      );
    await js('mvCtx.deck.close()');
    await wait(() => js('!W()'), 'picture-in-picture closed');
    await js(`openBook('Clips')`);
    await wait(() => js(`bookTitle.textContent==='Clips'`), 'Clips again');
    await js(`mvCtx.view.jump({i:2,f:0.5})`);
    await wait(() => js(`!!reader.querySelector('.page[data-name="02 v.webm"]')`), 'the video page');
    await delay(400);
    const top = await js('reader.scrollTop');
    const [vx, vy] = await mid(`reader.querySelector('.page[data-name="02 v.webm"]')`);
    await middle(vx, vy);
    await wait(
      () => js('!!W()&&track()==="02 v.webm"&&Q().playing()&&mvCtx.media.stage.where()==="out"'),
      'plays in picture-in-picture',
    );
    assert.equal(await js('Q().track().by'), 'user');
    assert.equal(await js('reader.scrollTop'), top, 'The main window does not scroll');
    assert.deepEqual(await js('__md'), [true], 'No middle-click auto-scroll on media');
    // 图片上照旧（不接手）。
    await js(`(()=>{const n=reader.querySelector('.page[data-name="00.svg"]');n&&n.scrollIntoView();})()`);
    await delay(300);
    const [ix, iy] = await mid(`reader.querySelector('.page[data-name="00.svg"]')`);
    await middle(ix, iy);
    await delay(300);
    assert.deepEqual(await js('[__md.at(-1),track()]'), [false, '02 v.webm'], 'Images are left alone');
    // 缩略图栏：已开着的画中画直接换成它。
    await wait(() => js(`!!document.querySelector('#preview .page[data-name="03 w.webm"]')`), 'strip tile');
    const [sx, sy] = await mid(`document.querySelector('#preview .page[data-name="03 w.webm"]')`);
    await middle(sx, sy);
    await wait(
      () => js('track()==="03 w.webm"&&Q().playing()&&mvCtx.media.stage.where()==="out"'),
      'strip: plays in picture-in-picture',
    );
    // 全屏缩略图：不关闭。
    await js('reader.focus()');
    await key('v');
    await wait(
      () => js(`document.querySelector('#overview').open&&!!document.querySelector('#overview .ov-item[data-i="4"]')`),
      'full-screen thumbnails',
    );
    await delay(400);
    const [ox, oy] = await mid(`document.querySelector('#overview .ov-item[data-i="4"]')`);
    await middle(ox, oy);
    await wait(() => js('track()==="04 dark.webm"&&Q().playing()'), 'full-screen thumbnails: plays');
    assert.equal(await js(`document.querySelector('#overview').open`), true, 'Full-screen thumbnails stay open');
    assert.equal(await js('__md.at(-1)'), true);
    await js('Q().toggle()');

    // 过期后封面照常显示（后台生成的封面已持久化）。
    await js(
      `(async()=>{const r=await navigator.storage.getDirectory();await r.removeEntry('Vids',{recursive:true});})()`,
    );
    await js(`document.querySelector('#overview').close?.()`);
    await js('barTitle.click()');
    await wait(() => js('shelf.open'), 'shelf');
    await js(`document.querySelector('#shelf [data-act="refresh"]').click()`);
    await delay(50);
    await wait(() => js(`!document.querySelector('#shelf [data-act="refresh"]').disabled`), 'refreshed');
    await wait(() => js(`document.querySelector('[data-view="expired"] .count').textContent==='1'`), 'Vids expired');
    await js(`document.querySelector('[data-view="expired"]').click()`);
    await wait(
      () =>
        js(
          `document.querySelector('#books .book .pick[aria-label="Vids"]')?.closest('.book').querySelector('.cover img')?.naturalWidth>0`,
        ),
      'the expired book keeps its cover',
    );
    await shot('thumbkeep-expired');
    return 'frames: pointed (now, while playing; cancelled requests dropped), visible (while playing, spaced), background covers only when quiet; position frames on pause / switch (not dark, not twice in 30 s) shown in the strip and file card, covers unchanged and kept when expired; middle click plays in picture-in-picture from the reader, strip and full-screen thumbnails';
  },
);
