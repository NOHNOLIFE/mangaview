// 阅读焦点（media/track.ts，规则见 core/selection.ts）：落焦动作（上一个 / 下一个媒体的定位、全屏缩略图跳到媒体、点击媒体、
// 点文件名定位、书签跳转）把它设到目标页，视窗没有再动（正文重排的校正不算动）就保持，滚动后是视窗中线所在的页；不随悬停改变；
// 只在未选中的视频、音频上显示（.mv-focus：大播放键反向填充，强调色实底、深色三角）；空格播放它；书签作用于它；自动播放、自动滚动的起步按它；变化时派发 'focus'。
// 独立临时配置 + OPFS 里现场生成的图片、音频、视频，不读取用户数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'readingfocus', media: true, autoplay: true, lang: 'en-US' },
  async ({ js, wait, delay, cdp, tap, move, key, shot }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    // 书首、书尾各是一个音频（无法居中），中间是高图、视频、音频。
    await js(`(async()=>{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('Focus',{create:true});
      const svg=(w,h,c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});
      const v=await mvMedia.webm({seconds:3,width:320,height:180});
      await mvMedia.write(root,'01 head.wav',mvMedia.wav({seconds:8}));await mvMedia.write(root,'02.svg',svg(600,1200,'teal'));
      await mvMedia.write(root,'03 clip.webm',v);await mvMedia.write(root,'04.svg',svg(600,1200,'#345'));
      await mvMedia.write(root,'05 song.wav',mvMedia.wav({seconds:8}));await mvMedia.write(root,'06.svg',svg(600,1600,'#543'));
      await mvMedia.write(root,'07 tail.wav',mvMedia.wav({seconds:8}));
      window.showDirectoryPicker=async()=>root;document.querySelector('[data-act="folder"]').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`mvCtx.current?.pages.length===7&&mvCtx.view.panes[0].starts.length===8`), 'the book is open');
    await js(`window.focusEvents=0;mvCtx.on('media',k=>{if(k==='focus')focusEvents++;});
      window.node=n=>document.querySelector('#reader .page[data-name="'+n+'"]');
      window.focusName=()=>mvCtx.media.focus()?.page.name??null;
      window.marked=()=>[...document.querySelectorAll('#reader .mv-focus')].map(n=>n.dataset.name);
      // 大播放键的颜色有过渡（淡入延迟约 80 ms）：读过渡的终点
      window.big=n=>{const e=node(n).querySelector('.mv-big');e.getAnimations().forEach(a=>a.finish());return getComputedStyle(e).backgroundColor;};
      window.fade=n=>{const s=getComputedStyle(node(n).querySelector('.mv-big'));return [s.transitionDelay.split(',').some(x=>parseFloat(x)>=0.05),s.transitionDuration.split(',').some(x=>Math.abs(parseFloat(x)-0.12)<0.01)];};
      window.el=n=>mvCtx.player.list().find(p=>p.page.name===n)?.el;
      window.toPage=(n,f=0.5)=>{const b=mvCtx.current,i=b.pages.findIndex(p=>p.name===n),s=mvCtx.view.panes[0].starts;mvCtx.view.top=s[i]+(s[i+1]-s[i])*f-reader.clientHeight/2;return i>=0;};`);
    const ACCENT = 'rgb(255, 122, 89)';
    const settle = () => js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await js('reader.focus()');

    // ---- 书首：视窗中线在图片上，阅读焦点是它；没有页节点带 .mv-focus。
    await settle();
    assert.equal(await js('focusName()'), '02.svg', 'Opened at the head: the image at the centre line');
    assert.deepEqual(await js('marked()'), [], 'Nothing shown on an image');
    assert.equal(await js('mvCtx.media.run.first()'), null, 'Focus on an image: auto-scroll starts by scrolling');

    // ---- 上一个媒体的定位：落到书首无法居中的音频，焦点是它（不是视窗中线所在的图片），强调色三角，派发 'focus'。
    const ev0 = await js('focusEvents');
    await js('mvCtx.media.step(-1)');
    await settle();
    assert.deepEqual(
      await js(`[mvCtx.view.top,mvCtx.view.position().i,focusName(),marked(),big('01 head.wav')]`),
      [0, 1, '01 head.wav', ['01 head.wav'], ACCENT],
      'Landed on the head audio that cannot be centred',
    );
    assert.ok((await js('focusEvents')) > ev0, "'focus' event dispatched");
    assert.deepEqual(
      await js(`fade('01 head.wav')`),
      [true, true],
      'Fades in after a short delay (not a one-frame flash)',
    );
    assert.equal(await js('mvCtx.media.run.first()?.name'), '01 head.wav', 'Auto-scroll would start with it');
    assert.equal(await js(`mvCtx.media.target()?.page.name`), '01 head.wav', 'No track: the current file is the focus');
    await shot('readingfocus-head');
    // 书签作用于焦点：长按 F 加在书首的音频上（视窗中线在图片上）。
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'f',
      code: 'KeyF',
      windowsVirtualKeyCode: 70,
      text: 'f',
    });
    await delay(800);
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 });
    await wait(() => js(`mvCtx.current.bookmarks.length===1`), 'bookmark added');
    assert.deepEqual(
      await js(`mvCtx.current.bookmarks.map(b=>[b.page,typeof b.t])`),
      [['01 head.wav', 'number']],
      'The bookmark goes to the focused audio, not the image at the centre',
    );
    // 空格播放焦点：它成为当前曲目（选中后不再显示强调色三角）。
    await key(' ', { code: 'Space' });
    await wait(
      () => js(`mvCtx.media.track()?.page.name==='01 head.wav'&&!el('01 head.wav').paused`),
      'Space plays the focus',
    );
    assert.equal(await js(`node('01 head.wav').classList.contains('selected')`), true);
    assert.notEqual(await js(`big('01 head.wav')`), ACCENT, 'The track has no accent triangle');
    await key(' ', { code: 'Space' });
    await wait(() => js(`el('01 head.wav').paused`), 'Space pauses it');

    // ---- 滚动后焦点是视窗中线所在的页；落焦后视窗动过即作废。
    await js(`toPage('03 clip.webm',0.2)`);
    await settle();
    await wait(() => js(`focusName()==='03 clip.webm'`), 'scrolled: the centre page');
    assert.deepEqual(
      await js('[marked(),big("03 clip.webm")]'),
      [['03 clip.webm'], ACCENT],
      'The centre video shows it',
    );
    // 视频在视窗里但中线在图片上：不是焦点；指针悬停在视频上也不改变焦点。
    await js(`toPage('04.svg',0.2)`);
    await settle();
    assert.deepEqual(await js('[focusName(),marked()]'), ['04.svg', []]);
    {
      const [x, y] = await js(
        `(r=>[r.left+r.width/2,Math.max(r.top,0)+(Math.min(r.bottom,innerHeight)-Math.max(r.top,0))/2])(node('03 clip.webm').getBoundingClientRect())`,
      );
      assert.ok(y > 0 && y < 450, 'The clip is visible above the centre line: ' + y);
      await move(x, y);
      await delay(400);
      assert.deepEqual(await js('[focusName(),marked()]'), ['04.svg', []], 'Hovering a video does not move the focus');
      await move(5, 5);
    }
    // 空格：焦点是图片，作用于暂停的当前曲目（书首的音频）。
    await key(' ', { code: 'Space' });
    await wait(() => js(`!el('01 head.wav').paused`), 'focus on an image: Space resumes the track');
    await key(' ', { code: 'Space' });
    await wait(() => js(`el('01 head.wav').paused`), 'paused');

    // ---- 点击媒体：播放 / 暂停它并落焦，即使它不在视窗中线上。
    await js(`toPage('05 song.wav',-1.2)`);
    await settle();
    const notCentre = await js('focusName()');
    assert.notEqual(notCentre, '05 song.wav');
    await wait(
      () =>
        js(
          `(r=>r.top>=0&&r.bottom<=innerHeight)(node('05 song.wav').querySelector('.mv-head').getBoundingClientRect())`,
        ),
      'the song card is in view',
    );
    await tap('#reader .page[data-name="05 song.wav"] .mv-head');
    await wait(() => js(`mvCtx.media.track()?.page.name==='05 song.wav'&&!el('05 song.wav').paused`), 'click plays it');
    assert.equal(await js('focusName()'), '05 song.wav', 'Clicking lands on it');
    await key(' ', { code: 'Space' });
    await wait(() => js(`el('05 song.wav').paused`), 'Space pauses the clicked media');

    // ---- 全屏缩略图跳到书尾的音频（无法居中）：落焦；正文重排的校正不算动，焦点保持；之后滚动即换成中线所在的页。
    await key('v');
    await wait(
      () => js(`!!document.querySelector('dialog.overview[open] .ov-item[data-i="6"]')`),
      'full-screen thumbnails',
    );
    await delay(300);
    await tap('.ov-item[data-i="6"]');
    await wait(() => js(`!document.querySelector('dialog.overview[open]')`), 'closed');
    // 滑到书尾约 200 ms，与全屏缩略图的关闭动画差不多同时结束：等滑动结束再看落点
    await wait(() => js('!mvCtx.motion.sliding'), 'the slide ends');
    await settle();
    assert.deepEqual(
      await js(`[Math.abs(mvCtx.view.top-mvCtx.view.max)<1,mvCtx.view.position().i,focusName(),marked()]`),
      [true, 5, '07 tail.wav', ['07 tail.wav']],
      'Landed on the tail audio from the full-screen thumbnails',
    );
    const top0 = await js('mvCtx.view.top');
    await js(`mvCtx.view.sized(mvCtx.current.pages[1],600,1500)`); // 上方的图变高：正文重排，位置校正到新的书尾
    await settle();
    assert.ok((await js('mvCtx.view.top')) > top0 + 100, 'The reflow moved the scroll position');
    assert.equal(await js('focusName()'), '07 tail.wav', 'A reflow correction is not a move');
    await js('mvCtx.view.top-=60');
    await settle();
    await wait(() => js(`focusName()==='06.svg'`), 'scrolled after the landing: the centre page');
    assert.deepEqual(await js('marked()'), [], 'The mark leaves the tail audio');

    // ---- 点文件名定位（播放列表的定位）：落焦。
    await js(`mvCtx.media.queue.locate({book:mvCtx.current,page:mvCtx.current.pages[2]})`);
    await wait(() => js(`focusName()==='03 clip.webm'`), 'locate lands on the clip');

    // ---- 书签跳转：落焦到书签所在的媒体、定位到书签时间，暂停的保持暂停、当前曲目不变。
    await js('mvCtx.view.top=mvCtx.view.max/2');
    await settle();
    await key('f');
    await wait(() => js(`focusName()==='01 head.wav'`), 'bookmark jump lands on the head audio');
    await settle();
    assert.deepEqual(
      await js(`[mvCtx.media.track()?.page.name,el('01 head.wav')?.paused??true,marked()]`),
      ['05 song.wav', true, ['01 head.wav']],
      'The track stays, the head audio is paused and shows the focus',
    );

    // ---- 页节点回收后再回来：只有焦点所在的一个节点带 .mv-focus。
    await js(`toPage('07 tail.wav')`);
    await settle();
    await js(`toPage('03 clip.webm')`);
    await settle();
    await wait(() => js(`marked().join()==='03 clip.webm'`), 'only the focused node is marked');

    // ---- 自动播放按焦点：视频在视窗里但焦点是图片时不播放；焦点是视频时播放。
    await js(`mvCtx.put('autoplay',true)`);
    await js(`mvClearQueue()`);
    await wait(() => js('!mvCtx.media.track()'), 'no track');
    await js(`toPage('02.svg',0.75)`);
    await settle();
    await delay(700);
    assert.equal(await js('focusName()'), '02.svg');
    assert.equal(await js(`el('03 clip.webm')?.paused??true`), true, 'No autoplay when the focus is an image');
    await js(`toPage('03 clip.webm')`);
    await wait(() => js(`el('03 clip.webm')&&!el('03 clip.webm').paused`), 'autoplay plays the focused video');
    await js(`el('03 clip.webm').pause()`);
    return 'reading focus: centre page by default, landing on media that cannot be centred (previous media, full-screen thumbnails), kept through a reflow correction, replaced by the centre page after scrolling, click / locate / bookmark jump land on it, never follows the pointer, accent triangle only on the unselected focused media, one marked node after recycling, Space plays the focus else the track, bookmarks go to the focus, auto-scroll first and autoplay follow it, focus events';
  },
);
