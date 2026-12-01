// 阅读界面的播放（media/shell.mjs、track.mjs、driver.mjs）：视频全屏跟随当前曲目（含别的书里的视频），当前文件不随滚动、切书改变
// （暂停的当前曲目仍是文件栏、长按 D 作用的对象，阅读焦点是图片时也是空格的对象；空格播放阅读焦点所在的视频、音频；没有当前曲目时跟随视窗中心），字幕字号。
// 独立临时配置 + OPFS 测试数据；音频、视频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';

const t = await openBrowser({ name: 'playback', autoplay: true, media: true, lang: 'en-US', open: false });
const { cdp, js, wait, delay, shot, origin } = t;
try {
  const key = async (key, code, vk, opts = {}) => {
    const text = key.length === 1 ? key : undefined;
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text, ...opts });
    if (!opts.hold) await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  };

  await cdp('Page.navigate', { url: origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  const svg = `const svg=(w,h,c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});`;
  const addBook = (name, files, button) =>
    js(`(async()=>{const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle('${name}',{create:true});${svg}
    ${files}
    window.showDirectoryPicker=async()=>d;document.querySelector('${button}').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  // Alpha：图、视频、高图、视频、音频、很高的图、视频（排在最后，测试前段从不进入视窗）。Beta：图、视频。
  await addBook(
    'Alpha',
    `const v=await mvMedia.webm({seconds:6,width:320,height:180});
    await mvMedia.write(d,'01.svg',svg(600,900,'teal'));await mvMedia.write(d,'02 clip.webm',v);
    await mvMedia.write(d,'03.svg',svg(600,2000,'#345'));await mvMedia.write(d,'04 film.webm',v);
    await mvMedia.write(d,'05 song.wav',mvMedia.wav({seconds:12}));await mvMedia.write(d,'06.svg',svg(600,4000,'#543'));
    await mvMedia.write(d,'07 late.webm',v);window.clipBlob=v;`,
    '#empty [data-act="folder"]',
  );
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha');
  await addBook(
    'Beta',
    `await mvMedia.write(d,'01.svg',svg(600,900,'#355'));await mvMedia.write(d,'02 other.webm',window.clipBlob);`,
    '#bar [data-act="folder"]',
  );
  await wait(() => js(`bookTitle.textContent==='Beta'`), 'Beta');
  await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.P=name=>mvCtx.player.list().find(p=>p.page.name===name)??null;
    window.elOf=name=>P(name)?.el??null;
    window.on=()=>[...document.querySelectorAll('video,audio')].filter(m=>!m.paused);
    window.track=()=>mvCtx.media.queue.track()?.page.name??null;
    window.bookOf=async t=>{const {books}=await import('./src/core/books.mjs');return [...books.values()].find(b=>b.title===t);};
    window.open=async t=>{const s=await import('./src/reader/session.mjs');s.select(await bookOf(t));};
    window.toPage=async name=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
      const want=n.offsetTop+n.offsetHeight/2-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight/2-reader.clientHeight/2-want)<1)return true;}
      reader.scrollTop=want;await frame();}return false;};
    window.fsCalls=0;(()=>{let fs=null;Object.defineProperty(Document.prototype,'fullscreenElement',{get:()=>fs,configurable:true});
      const change=()=>document.dispatchEvent(new Event('fullscreenchange'));
      Element.prototype.requestFullscreen=function(){fs=this;fsCalls++;setTimeout(change);return Promise.resolve();};
      Document.prototype.exitFullscreen=function(){fs=null;setTimeout(change);return Promise.resolve();};})();
    window.full=()=>document.querySelector('.page.media.mv-full');
    window.covers=n=>{const r=n.getBoundingClientRect(),e=document.elementFromPoint(innerWidth/2,innerHeight/3);return n.contains(e)&&r.width>=innerWidth-1&&r.height>=innerHeight-1;};`);
  const B = (id) => `document.querySelector('#controlbar [data-id="${id}"]')`;
  const running = async () => (await js(`${B('play')}.getAttribute('aria-pressed')`)) === 'true';
  const showBar = async () => {
    await wait(() => js(`!controlbar.classList.contains('leaving')`), 'fade finished');
    if (await js('controlbar.hidden')) await key('t', 'KeyT', 84);
    await wait(() => js(`!controlbar.hidden&&!controlbar.getAnimations().length`), 'control bar shown');
    await js('frame()');
  };
  const fbName = () => js(`filebar.querySelector('.fb-name')?.textContent??''`);
  const click = async (x, y) => {
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x, y });
  };
  const tap = async (sel) => {
    const [x, y] = await js(
      `(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.left+r.width/2,r.top+Math.min(r.height/2,200)];})()`,
    );
    await click(x, y);
  };
  const page = (name) => '#reader .page[data-name="' + name + '"]';
  const playing = (name) =>
    wait(() => js(`track()===${JSON.stringify(name)}&&!elOf(${JSON.stringify(name)}).paused`), name + ' plays');

  // ---- B1 全屏跟随当前曲目：下一项是视频时全屏画面换成它（不重新请求页面全屏），是音频时退出全屏。
  await js(`open('Alpha')`);
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha again');
  await js(`${B('mode-mixed')}.click()`);
  assert.ok(await js(`toPage('01.svg')`));
  const top0 = await js('reader.scrollTop');
  assert.ok(await js(`toPage('02 clip.webm')`));
  await tap(page('02 clip.webm'));
  await playing('02 clip.webm');
  await js(`toPage('01.svg')`);
  await js(`mvCtx.media.fullscreen(P('02 clip.webm'))`);
  await wait(() => js(`full()===node('02 clip.webm')&&covers(full())`), 'clip fullscreen');
  await js(`mvCtx.media.queue.next()`);
  await wait(
    () => js(`track()==='04 film.webm'&&full()?.dataset.name==='04 film.webm'&&covers(full())`),
    'fullscreen follows to the next video',
  );
  assert.deepEqual(
    await js(
      `[document.querySelectorAll('.page.media.mv-full').length,full().contains(elOf('04 film.webm')),document.body.classList.contains('mv-fullvideo'),fsCalls,!!document.fullscreenElement]`,
    ),
    [1, true, true, 1, true],
    'Only the new video is fullscreen; the page fullscreen was not requested again',
  );
  await js(`mvCtx.media.queue.next()`);
  await wait(
    () => js(`track()==='05 song.wav'&&!full()&&!document.body.classList.contains('mv-fullvideo')`),
    'audio: fullscreen ends',
  );
  await wait(() => js(`!document.fullscreenElement`), 'page fullscreen left');
  await wait(() => js(`Math.abs(reader.scrollTop-${top0})<2`), 'back at the reading position');
  // 进入全屏时视频正在眼前：期间换了曲目，退出后正文落到当前曲目所在的页（follow.mjs）。
  assert.ok(await js(`toPage('02 clip.webm')`));
  await js(`mvCtx.media.queue.play({book:mvCtx.current,page:mvCtx.current.pages[1]})`);
  await playing('02 clip.webm');
  await js(`mvCtx.media.fullscreen(P('02 clip.webm'))`);
  await wait(() => js(`full()===node('02 clip.webm')`), 'fullscreen from the page in front');
  await js(`mvCtx.media.queue.next()`);
  await wait(() => js(`track()==='04 film.webm'&&full()?.dataset.name==='04 film.webm'`), 'the next video');
  await js(`mvCtx.media.queue.next()`);
  await wait(() => js(`track()==='05 song.wav'&&!full()`), 'audio: fullscreen ends again');
  await wait(
    () =>
      js(
        `(()=>{const n=node('05 song.wav');return !!n&&!mvCtx.motion.sliding&&mvCtx.media.focus()?.page.name==='05 song.wav'&&Math.abs(n.offsetTop+n.offsetHeight/2-reader.scrollTop-reader.clientHeight/2)<2;})()`,
      ),
    'the reader lands on the current track',
  );
  await js(`toPage('01.svg')`); // 之后的全屏从看着别处时进入
  // 别的书里的视频：临时挂到阅读区里铺满显示，不切书；点击它播放 / 暂停（不翻屏）；退出后回到停放处、继续播放。
  await js(`mvCtx.media.queue.play({book:mvCtx.current,page:mvCtx.current.pages[1]})`);
  await playing('02 clip.webm');
  await js(`mvCtx.media.fullscreen(P('02 clip.webm'))`);
  await wait(() => js(`full()===node('02 clip.webm')`), 'clip fullscreen again');
  await js(`(async()=>{const b=await bookOf('Beta');mvCtx.media.queue.play({book:b,page:b.pages[1]});})()`);
  await wait(
    () => js(`track()==='02 other.webm'&&!!full()&&full().contains(elOf('02 other.webm'))&&covers(full())`),
    'a video from another book fills the screen',
  );
  assert.deepEqual(
    await js(`[bookTitle.textContent,full().parentNode===reader,full().classList.contains('selected'),fsCalls]`),
    ['Alpha', true, true, 3],
    'Shown on top of the reader; the book is not switched',
  );
  await playing('02 other.webm');
  {
    const [x, y] = await js(`[innerWidth*0.7,innerHeight/3]`);
    const before = await js('reader.scrollTop');
    await click(x, y);
    await wait(() => js(`elOf('02 other.webm').paused`), 'a click on it pauses it');
    assert.deepEqual(await js(`[!!full(),reader.scrollTop]`), [true, before], 'Still fullscreen, no page turn');
    await click(x, y);
    await playing('02 other.webm');
  }
  await js(`mvCtx.media.fullscreen(P('02 other.webm'))`);
  await wait(() => js(`!full()&&!document.fullscreenElement`), 'left');
  assert.deepEqual(
    await js(
      `[elOf('02 other.webm').parentNode.id,!elOf('02 other.webm').paused,reader.querySelectorAll(':scope>.page').length,bookTitle.textContent]`,
    ),
    ['mv-park', true, 0, 'Alpha'],
    'Leaving: parked again, still playing, nothing left over in the reader',
  );

  // ---- B3 当前文件不随滚动、切书改变：暂停的当前曲目滚出视窗、视窗中心是别的媒体、切到别的书时，文件栏、空格、长按 D 仍作用于它；
  // 没有当前曲目时文件栏跟随视窗中心，空格在图片上开始自动滚动。
  assert.ok(await js(`toPage('05 song.wav')`));
  await tap(page('05 song.wav') + ' .mv-head');
  await playing('05 song.wav');
  await js(`toPage('01.svg')`);
  await showBar();
  await wait(async () => (await fbName()) === '05 song', 'a playing track stays in the file bar');
  await js('reader.focus()');
  await key(' ', 'Space', 32);
  await wait(() => js(`elOf('05 song.wav').paused`), 'Space pauses the track shown in the file bar');
  assert.ok(await js(`toPage('04 film.webm')`));
  await delay(300);
  assert.deepEqual(
    [await js(`[mvCtx.media.target()?.page.name,track()]`), await fbName()],
    [['05 song.wav', '05 song.wav'], '05 song'],
    'Paused, another media at the centre: still the current file',
  );
  const t5 = await js(`elOf('05 song.wav').currentTime`);
  await key('d', 'KeyD', 68, { hold: true });
  await delay(900);
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
  assert.ok((await js(`elOf('05 song.wav').currentTime`)) > t5 + 0.5, 'Hold D seeks the paused track');
  // 阅读焦点是视窗中心未选中的视频（强调色三角）：空格播放它，它成为当前曲目，原来暂停的当前曲目不动。
  await wait(() => js(`mvCtx.media.focus()?.page.name==='04 film.webm'`), 'the centre video is the reading focus');
  await key(' ', 'Space', 32);
  await playing('04 film.webm');
  assert.deepEqual(
    await js(`[track(),elOf('05 song.wav').paused]`),
    ['04 film.webm', true],
    'Space plays the reading focus, not the paused track',
  );
  await key(' ', 'Space', 32);
  await wait(() => js(`elOf('04 film.webm').paused`), 'Space pauses it');
  // 阅读焦点是图片：空格作用于当前曲目（暂停中的也一样）。
  assert.ok(await js(`toPage('05 song.wav')`));
  await delay(200);
  await key(' ', 'Space', 32);
  await playing('05 song.wav');
  await key(' ', 'Space', 32);
  await wait(() => js(`elOf('05 song.wav').paused`), 'the song is the track again, paused');
  assert.ok(await js(`toPage('03.svg')`));
  await delay(300);
  await key(' ', 'Space', 32);
  await playing('05 song.wav');
  assert.equal(await js(`elOf('04 film.webm')?.paused??true`), true, 'Focus on an image: Space resumes the track');
  await key(' ', 'Space', 32);
  await wait(() => js(`elOf('05 song.wav').paused`), 'paused again');
  // 切到别的书：仍是它，空格恢复它播放。
  await js(`open('Beta')`);
  await wait(() => js(`bookTitle.textContent==='Beta'`), 'Beta');
  await delay(300);
  assert.deepEqual(
    [await js(`[mvCtx.media.target()?.page.name,mvCtx.media.target()?.book.title]`), await fbName()],
    [['05 song.wav', 'Alpha'], '05 song'],
    'Another book: still the current file',
  );
  await key(' ', 'Space', 32);
  await playing('05 song.wav');
  await key(' ', 'Space', 32);
  await wait(() => js(`elOf('05 song.wav').paused`), 'paused in the other book');
  // 没有当前曲目：文件栏跟随视窗中心。
  await js(`mvClearQueue()`);
  await wait(() => js('track()===null'), 'no track');
  assert.ok(await js(`toPage('02 other.webm')`));
  await wait(async () => (await fbName()) === '02 other', 'no track: the file bar follows the centre page');
  await js(`open('Alpha')`);
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha again');
  assert.ok(await js(`toPage('01.svg')`));
  await wait(async () => (await fbName()) === '01', 'the centre image');
  await js('reader.focus()');
  await js(`${B('mode-comic')}.click()`);
  await key(' ', 'Space', 32);
  await wait(running, 'Space on an image starts auto-scroll');
  await key(' ', 'Space', 32);
  await wait(async () => !(await running()), 'stopped');
  await js(`${B('mode-mixed')}.click()`);

  // ---- 字幕字号：视频（含全屏）与音频卡片比原先的 clamp(16px, 2.8vw, 33px)、clamp(21px, 3.5vw, 51px)、16.5px 大约 20%，音频卡片仍是正好 3 行。
  assert.ok(await js(`toPage('04 film.webm')`));
  const sizes =
    await js(`(()=>{const n=node('04 film.webm'),v=n.querySelector('.mv-subs'),c=document.createElement('div');c.className='mv-cue';c.textContent='x';v.append(c);
    const fv=parseFloat(getComputedStyle(c).fontSize);n.classList.add('mv-full');const ff=parseFloat(getComputedStyle(c).fontSize);n.classList.remove('mv-full');c.remove();
    return {fv,ff,vw:innerWidth/100};})()`);
  const old = { fv: Math.min(33, Math.max(16, 2.8 * sizes.vw)), ff: Math.min(51, Math.max(21, 3.5 * sizes.vw)) };
  for (const k of ['fv', 'ff']) {
    const r = sizes[k] / old[k];
    assert.ok(r >= 1.17 && r <= 1.23, k + ': ' + sizes[k] + ' vs ' + old[k]);
  }
  assert.ok(await js(`toPage('05 song.wav')`));
  const card = await js(
    `(()=>{const s=node('05 song.wav').querySelector('.mv-card>.mv-subs'),cs=getComputedStyle(s);return [parseFloat(cs.fontSize),parseFloat(cs.lineHeight),Math.round(s.getBoundingClientRect().height)];})()`,
  );
  assert.ok(
    card[0] / 16.5 >= 1.17 && card[0] / 16.5 <= 1.23 && card[2] === 4 * card[1],
    'Audio card: ' + JSON.stringify(card),
  );
  t.pass(
    'playback in the reading view: fullscreen follows the current track (next video, audio leaves, a video from another book), the current file stays on a paused track scrolled away or in another book (file bar, Space resumes it, hold D), the centre page only without a track, larger subtitles',
  );
} finally {
  await t.close();
}
