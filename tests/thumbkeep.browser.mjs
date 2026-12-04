// 视频的小图与封面（reader/thumbs.ts 的 ctx.frames、shelf/covercache.ts 的 sweepFrames）：
// - 截帧分三档：播放器面板列表的详情框（指向的）正在播放也立即生成、作废的请求不做；缩略图栏（可见的）正在播放也生成、两张之间留间隔；
//   看不见的含视频的书的封面（后台）只在没有媒体播放时生成；
// - 视频的图定下来就不再变：暂停、切换曲目不写播放位置的画面（:vp: 已取消），新增更早的书签也不换；「设置为视频的图」以播放器的当前画面换掉它，
//   默认封面取自它的书封面跟着换；过期后封面与视频的图都保留、照常显示；启动后空闲时删掉旧版本留下的 :vp: 记录；
// 独立临时配置 + OPFS 测试数据，音频、视频由 tests/media-fixtures.mjs 现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'thumbkeep', size: '1000,1000', media: true, autoplay: true, lang: 'en-US' },
  async ({ js, wait, delay, cdp, shot }) => {
    // 记下截帧（应用自己打开视频文件，preload 为 auto、不在文档里）的时刻。
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.grabs=[];const d=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
      Object.defineProperty(HTMLMediaElement.prototype,'src',{get(){return d.get.call(this);},set(v){if(v&&this.preload==='auto'&&!this.isConnected)window.grabs.push(performance.now());d.set.call(this,v);},configurable:true});`,
    });
    await cdp('Page.reload');
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    await js(`localStorage.setItem('mv2:deckPin',JSON.stringify('all'))`);
    await js(`window.store=()=>import('./src/core/store.ts');
      window.rec=k=>store().then(({storage})=>storage().thumbs.get(k));
      window.book=t=>[...mvCtx.books.values()].find(b=>b.title===t);
      window.pg=(t,n)=>book(t).pages.find(p=>p.name===n);
      window.Q=()=>mvCtx.media.queue;
      window.track=()=>Q().track()?.page.name??null;
      window.W=()=>window;window.D=()=>window.box??null;
      window.rowOf=n=>[...(D()?.querySelectorAll('.deck-item')??[])].find(r=>r.item.page.name===n)??null;
      window.over=n=>rowOf(n).dispatchEvent(new (W().PointerEvent)('pointerover',{bubbles:true,pointerType:'mouse'}));
      window.cardImg=()=>document.querySelector('.fc:popover-open .fc-thumb > img.fc-frame');
      window.stripFrame=n=>document.querySelector('#preview .page[data-name="'+CSS.escape(n)+'"] .mv-tile>img.mv-frame');
      window.el=n=>mvCtx.player.list().find(p=>p.page.name===n)?.el??null;
      window.openBook=async t=>{const s=await import('./src/reader/session.ts');s.select(book(t));};
      window.thumbUrl=k=>import('./src/reader/thumbs.ts').then(m=>m.getThumb(k)).then(t=>t?.url??null);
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

    // 指向的：播放器面板的列表里悬停视频项，正在播放也立即生成画面，生成中是占位，完成后就地换上。
    await js(
      `window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:480px;height:540px;z-index:50';document.body.append(box);window.view=mvCtx.deck.mount(box);`,
    );
    await wait(() => js('!!rowOf("02 v.webm")'), 'the play list in the player');
    await wait(() => js(`D().querySelector('.deck-side')?.classList.contains('revealed')`), 'the list is shown');
    assert.equal(await js(`rec('${clips}:vt:02 v.webm').then(r=>!!r)`), false);
    await js('over("02 v.webm")');
    await wait(() => js(`!!document.querySelector('.fc:popover-open .fc-thumb')`), 'the file card');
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

    // 视频的图不随播放位置变（已取消播放位置的画面 :vp:）：暂停、切到别的曲目都不写，缩略图栏照旧是视频的图。
    await js(`Q().play({book:book('Clips'),page:pg('Clips','02 v.webm')})`);
    await wait(() => js('track()==="02 v.webm"&&el("02 v.webm")?.currentTime>1.6'), 'the video plays');
    await js('Q().toggle()');
    await js(`Q().play({book:book('Clips'),page:pg('Clips','03 w.webm')})`);
    await wait(() => js('track()==="03 w.webm"&&el("03 w.webm")?.currentTime>1.2&&Q().playing()'), '03 plays');
    await js('Q().toggle()');
    await delay(1500);
    assert.deepEqual(
      await js(`store().then(({storage})=>storage().thumbs.getAllKeys()).then(k=>k.filter(x=>x.includes(':vp:')))`),
      [],
      'No play-position frames',
    );
    assert.equal(
      await js(`stripFrame('02 v.webm')?.src`),
      await js(`thumbUrl('${clips}:vt:02 v.webm')`),
      'The strip keeps the video thumbnail',
    );
    assert.equal(
      await js(`mvCtx.frames.cached(book('Clips'),pg('Clips','02 v.webm')).then(t=>t.url)`),
      await js(`thumbUrl('${clips}:vt:02 v.webm')`),
    );

    // 后台：没有媒体在播放时补上看不见的书的封面（视频片长约 10% 处），持久化。
    assert.equal(await js('Q().playing()'), false);
    await wait(() => js(`!!book('Vids').fp?.thumb`), 'the background cover');
    const fp = await js(`book('Vids').fp`);
    assert.deepEqual([fp.pic, fp.src], ['01 c.webm', 'auto'], 'Cover from the video');
    const cover = await js(`rec('${vids}:cover').then(r=>r.blob.size)`);
    assert.ok(cover > 0);
    // 封面、视频的图都不随播放位置变；新增更早的书签也不换（定下来就不再变）。
    const vt0 = await js(
      `rec('${vids}:vt:01 c.webm').then(async r=>({src:r.src,size:r.blob.size,stamp:r.stamp??null}))`,
    );
    assert.deepEqual([vt0.src, vt0.stamp], ['auto', null], 'Fixed records carry no file stamp');
    await js(`openBook('Vids')`);
    await wait(() => js(`bookTitle.textContent==='Vids'`), 'Vids');
    await js(`Q().play({book:book('Vids'),page:pg('Vids','01 c.webm')})`);
    await wait(() => js('track()==="01 c.webm"&&el("01 c.webm")?.currentTime>1.4'), 'Vids plays');
    await js('Q().toggle()');
    await js(
      `(b=>{b.bookmarks.push({id:'early',page:'01 c.webm',t:0.2,created:Date.now()});mvCtx.emit('marks',b);})(book('Vids'))`,
    );
    await delay(1500);
    assert.deepEqual(
      [
        await js(`book('Vids').fp.src`),
        await js(`rec('${vids}:cover').then(r=>r.blob.size)`),
        await js(`rec('${vids}:vt:01 c.webm').then(r=>r.src)`),
      ],
      ['auto', cover, 'auto'],
      'Neither the play position nor an earlier bookmark changes them',
    );
    // 「设置为视频的图」：以播放器的当前画面写入这个视频的图；默认封面取自它的书封面跟着换；完成后提示。
    await js('notice.textContent=""');
    await js(`mvCtx.actions.setVideoArt(mvCtx.player.list().find(p=>p.page.name==='01 c.webm'))`);
    await wait(() => js(`rec('${vids}:vt:01 c.webm').then(r=>/^set@\\d+$/.test(r.src))`), 'video thumbnail set');
    const vt1 = await js(`rec('${vids}:vt:01 c.webm').then(r=>({src:r.src,w:r.w,stamp:r.stamp??null}))`);
    assert.deepEqual([vt1.w, vt1.stamp], [320, null]);
    await wait(() => js(`book('Vids').fp.src===${JSON.stringify(vt1.src)}`), 'the default cover follows');
    assert.notEqual(await js(`rec('${vids}:cover').then(r=>r.blob.size)`), cover, 'A new cover picture');
    await wait(() => js(`notice.textContent==='Video thumbnail set'`), 'notice');
    // 音频不能设置视频的图。
    assert.equal(await js(`mvCtx.canSetVideoArt(mvCtx.player.list().find(p=>p.page.name==='01 c.webm'))`), true);
    await js(`Q().play({book:book('Vids'),page:pg('Vids','02 d.wav')})`);
    await wait(() => js('track()==="02 d.wav"'), 'the audio is the track');
    assert.equal(
      await js(`mvCtx.canSetVideoArt(mvCtx.player.list().find(p=>p.page.name==='02 d.wav'))`),
      false,
      'Audio has no video thumbnail',
    );
    await js('Q().playing()&&Q().toggle()');

    await js('view.destroy();box.remove()');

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
    assert.deepEqual(
      [!!(await js(`rec('${vids}:cover')`)), await js(`rec('${vids}:vt:01 c.webm').then(r=>r?.src??null)`)],
      [true, vt1.src],
      'An expired book keeps its cover and video thumbnail',
    );

    // 旧版本留下的播放位置的画面（:vp:）：启动后空闲时删掉，视频的图不动。
    await js(
      `rec('${clips}:vt:02 v.webm').then(r=>store().then(({storage})=>storage().thumbs.put('${clips}:vp:02 v.webm',{blob:r.blob,w:r.w,h:r.h,stamp:'1:1',t:1,at:1})))`,
    );
    await cdp('Page.reload');
    await wait(() => js('!!window.mvCtx&&!window.rec'), 'reloaded');
    await js(`window.rec=k=>import('./src/core/store.ts').then(({storage})=>storage().thumbs.get(k));`);
    await wait(() => js(`rec('${clips}:vp:02 v.webm').then(r=>!r)`), 'old play-position frames are removed', 20000);
    assert.ok(await js(`rec('${clips}:vt:02 v.webm').then(r=>!!r?.blob)`), 'The video thumbnail stays');
    return 'frames: pointed (now, while playing; cancelled requests dropped), visible (while playing, spaced), background covers only when quiet; video thumbnails fixed (no play-position frames, not changed by an earlier bookmark), set as video thumbnail (the default cover follows), covers and video thumbnails kept when expired, old :vp: records removed after start';
  },
);
