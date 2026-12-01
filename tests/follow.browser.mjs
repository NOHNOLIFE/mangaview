// 跟随（src/media/follow.mjs、src/ui/names.mjs locateName）：播放列表换曲目时，原曲目正在眼前（阅读焦点或中线在视窗内、没有被折叠）且正文已停稳 1 秒，
// 正文就滑到新曲目并居中、落焦（必要时切书）；刚滚动过的等停稳再跟（期间又滚动就不跟），对着曲目明确操作过的立即跟；连续切换一路跟着（跟随自己的滑动不算动）；自动滚动运行中不跟随；
// 播放器模式里不动正文，进入时在眼前的、退出时落到当前曲目，否则回到进入前的位置；文件名按钮与播放列表项的「定位」定位一次（播放器模式里先退出）。
// 没有开关、没有偏好。
// 独立临时配置 + OPFS 测试数据；音频、视频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
const t = await openBrowser({ name: 'follow', autoplay: true, media: true, lang: 'en-US', open: false });
const { cdp, js, wait, settled, tap } = t;
try {
  await cdp('Page.navigate', { url: t.origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  const svg = `const svg=(w,h,c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});`;
  const addBook = (name, files, button) =>
    js(`(async()=>{const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle('${name}',{create:true});${svg}
    ${files}
    window.showDirectoryPicker=async()=>d;document.querySelector('${button}').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  // Alpha：图、音频、高图、视频、音频、图。Beta：图、音频。
  await addBook(
    'Alpha',
    `await mvMedia.write(d,'01.svg',svg(600,900,'teal'));await mvMedia.write(d,'02 song.wav',mvMedia.wav({seconds:30}));
    await mvMedia.write(d,'03.svg',svg(600,2000,'#345'));await mvMedia.write(d,'04 clip.webm',await mvMedia.webm({seconds:4,width:320,height:180}));
    await mvMedia.write(d,'05 b.wav',mvMedia.wav({seconds:30,freq:660}));await mvMedia.write(d,'06.svg',svg(600,900,'#543'));`,
    '#empty [data-act="folder"]',
  );
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha');
  await addBook(
    'Beta',
    `await mvMedia.write(d,'01.svg',svg(600,900,'#355'));await mvMedia.write(d,'02 tune.wav',mvMedia.wav({seconds:30,freq:550}));await mvMedia.write(d,'03.svg',svg(600,2000,'#366'));`,
    '#bar [data-act="folder"]',
  );
  await wait(() => js(`bookTitle.textContent==='Beta'`), 'Beta');
  await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.track=()=>mvCtx.media.queue.track()?.page.name??null;
    window.itemOf=(title,name)=>mvCtx.media.queue.items().find(x=>x.book.title===title&&x.page.name===name);
    window.open=async t=>{const s=await import('./src/reader/session.mjs'),{books}=await import('./src/core/books.mjs');s.select([...books.values()].find(b=>b.title===t));};
    window.toPage=async name=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
      const want=n.offsetTop+n.offsetHeight/2-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight/2-reader.clientHeight/2-want)<1)return true;}
      reader.scrollTop=want;await frame();}return false;};
    window.locates=0;{const q=mvCtx.media.queue,orig=q.locate;q.locate=(...a)=>{locates++;return orig(...a);};}`);
  const centred = (name) =>
    js(
      `(()=>{const n=node(${JSON.stringify(name)});return !!n&&!mvCtx.motion.sliding&&Math.abs(n.offsetTop+n.offsetHeight/2-reader.scrollTop-reader.clientHeight/2)<2;})()`,
    );
  const playing = () => js('mvCtx.media.queue.playing()');
  // 正文已停稳（跟随的门槛：除定位自己的滑动之外 1 秒没动过）。
  const still = () => wait(() => js(`mvCtx.motion.calm('locate')>=1000`), 'the reader has been still for a second');
  const top = () => js('reader.scrollTop');

  // ---- 没有开关、没有偏好。
  assert.deepEqual(
    await js(
      `import('./src/core/prefs.mjs').then(m=>[m.runtime.has('follow'),Object.keys(mvCtx.media.follow).sort().join()])`,
    ),
    [false, 'bind,locate'],
    'No switch and no setting',
  );

  await js(`open('Alpha')`);
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha');
  await js(`document.querySelector('#controlbar [data-id="mode-mixed"]')?.click()`);
  assert.ok(await js(`toPage('02 song.wav')`));
  await tap('#reader .page[data-name="02 song.wav"] .mv-head');
  await wait(() => js(`track()==='02 song.wav'&&mvCtx.media.queue.playing()`), 'the song plays');
  await js(`mvCtx.media.queue.toggle()`); // 暂停：之后的切换保持暂停
  await wait(async () => !(await playing()), 'paused');

  // ---- 原曲目不在眼前（用户在看别处）：换曲目正文不动。
  assert.ok(await js(`toPage('06.svg')`));
  await still();
  const away = await top();
  await js(`locates=0;mvCtx.media.queue.next()`);
  await wait(() => js(`track()==='04 clip.webm'`), 'next track');
  await settled();
  assert.deepEqual(await js('[locates,reader.scrollTop]'), [0, away], 'Looking elsewhere: the reader does not move');

  // ---- 在眼前、已停稳：跟到新曲目并居中、落焦；只定位，不改变播放状态。
  assert.ok(await js(`toPage('04 clip.webm')`));
  await still();
  await js(`mvCtx.media.queue.next()`);
  await wait(() => centred('05 b.wav'), 'follows to the next track');
  assert.deepEqual(
    await js('[track(),mvCtx.media.queue.playing(),mvCtx.media.focus()?.page.name]'),
    ['05 b.wav', false, '05 b.wav'],
    'Only locates: still paused, the reading focus lands on it',
  );
  // 连续切换：上一次跟随的滑动不算动，一路跟着（05 → 02 → 04，列表首尾相接）。
  await js(`mvCtx.media.queue.next();mvCtx.media.queue.next()`);
  await wait(() => js(`track()==='04 clip.webm'`), 'two steps on');
  await wait(() => centred('04 clip.webm'), 'a second switch during the slide keeps following');

  // ---- 刚滚动过（还没停稳 1 秒）：自己换的曲目（这里是点列表项，播完接续同一条路）先不跟，等正文停稳满 1 秒再跟。
  await still();
  assert.equal(
    await js(
      `(async()=>{reader.scrollTop+=3;await frame();locates=0;mvCtx.media.queue.play(itemOf('Alpha','05 b.wav'));return locates;})()`,
    ),
    0,
    'Scrolled within the last second: not yet',
  );
  await wait(() => centred('05 b.wav'), 'follows once the reader has been still for a second');
  await wait(() => playing(), 'the next one plays');
  await js(`mvCtx.media.queue.toggle()`);
  await wait(async () => !(await playing()), 'paused');
  // 等的这段时间里又滚动了：用户在翻别处，不跟。
  await still();
  await js(
    `(async()=>{reader.scrollTop+=3;await frame();locates=0;mvCtx.media.queue.play(itemOf('Alpha','04 clip.webm'));await frame();reader.scrollTop+=3;})()`,
  );
  await wait(() => js(`track()==='04 clip.webm'&&mvCtx.media.queue.playing()`), 'another track right after scrolling');
  await js(`mvCtx.media.queue.toggle()`);
  await still();
  await settled();
  assert.deepEqual(
    [await js('locates'), await centred('04 clip.webm')],
    [0, false],
    'Scrolled again while waiting: no following',
  );
  // 刚滚动过，但随后对着它明确操作过：不用等，立即跟。上一个 / 下一个本身就是这样的操作；
  assert.ok(await js(`toPage('04 clip.webm')`));
  await js(`(async()=>{reader.scrollTop+=3;await frame();mvCtx.media.queue.next();})()`);
  await wait(() => centred('05 b.wav'), 'previous / next right after scrolling follows at once');
  // 点它播放 / 暂停之后换的曲目也一样（很短的曲目刚点开就播完的情形）；
  await js(
    `(async()=>{reader.scrollTop+=3;await frame();mvCtx.media.press(mvCtx.media.target().player);mvCtx.media.queue.play(itemOf('Alpha','04 clip.webm'));})()`,
  );
  await wait(() => centred('04 clip.webm'), 'a switch right after pressing the track follows at once');
  await wait(() => playing(), 'the clip plays');
  await js(`mvCtx.media.queue.toggle()`);
  await wait(async () => !(await playing()), 'paused');
  // 点进度条跨到另一个文件（合并进度条的跳转，ctx.media.merge.seek）同样立即跟，保持暂停。
  await js(
    `(async()=>{reader.scrollTop+=3;await frame();mvCtx.media.merge.seek({book:mvCtx.current,page:itemOf('Alpha','05 b.wav').page},1);})()`,
  );
  await wait(() => centred('05 b.wav'), 'seeking across files on the merged bar follows at once');
  assert.deepEqual(await js('[track(),mvCtx.media.queue.playing()]'), ['05 b.wav', false], 'Still paused');

  // ---- 自动播放开始的视频（by 为 'auto'）播完：与手动开始的一样按播放列表接续，正文跟到下一个（音频、视频的跟随没有区别）。
  assert.ok(await js(`toPage('04 clip.webm')`));
  await js(`mvCtx.media.queue.play(itemOf('Alpha','04 clip.webm'))`);
  await wait(() => js(`track()==='04 clip.webm'&&mvCtx.media.queue.playing()`), 'the clip plays');
  await js(
    `(()=>{const p=mvCtx.media.track();p.by='auto';if(isFinite(p.el.duration))p.el.currentTime=Math.max(p.el.currentTime,p.el.duration-0.5);})()`,
  );
  await wait(() => js(`track()==='05 b.wav'`), 'an autoplayed video moves on when it ends');
  await wait(() => centred('05 b.wav'), 'and the reader follows');
  assert.equal(await js(`mvCtx.media.queue.track().by`), 'user', 'What follows is ordinary background play');
  await wait(() => playing(), 'the next one plays');
  await js(`mvCtx.media.queue.toggle()`);
  await wait(async () => !(await playing()), 'paused');

  // ---- 自动滚动运行中：不跟随。
  let cur = await js('track()');
  assert.ok(await js(`toPage(${JSON.stringify(cur)})`));
  await still();
  await js(
    `window.running0=Object.getOwnPropertyDescriptor(mvCtx.transport,'running');Object.defineProperty(mvCtx.transport,'running',{get:()=>true,configurable:true});locates=0`,
  );
  await js(`mvCtx.media.queue.next()`);
  await wait(async () => (await js('track()')) !== cur, 'next while auto-scroll runs');
  await settled();
  assert.equal(await js('locates'), 0, 'Auto-scroll running: no following');
  await js(`Object.defineProperty(mvCtx.transport,'running',running0)`);

  // ---- 被折叠的曲目不算在眼前：图片模式折叠了媒体，它的折叠行在视窗中央也不跟。
  await js(`document.querySelector('#controlbar [data-id="mode-comic"]')?.click()||mvCtx.transport.setMode('comic')`);
  await wait(() => js(`mvCtx.transport.mode==='comic'&&!!reader.querySelector('.fold-row')`), 'image mode');
  cur = await js('track()');
  await js(`mvCtx.media.queue.locate()`); // 落在它的折叠行上
  await wait(
    () =>
      js(
        `(()=>{const r=[...reader.querySelectorAll('.fold-row')].map(e=>e.getBoundingClientRect()),c=innerHeight/2;return !mvCtx.motion.sliding&&r.some(b=>b.top<=c+40&&b.bottom>=c-40);})()`,
      ),
    'the fold row of the folded track is at the centre',
  );
  await still();
  await js(`locates=0;mvCtx.media.queue.next()`);
  await wait(async () => (await js('track()')) !== cur, 'next in image mode');
  await settled();
  assert.equal(await js('locates'), 0, 'A folded track is not in front of the reader');
  await js(`mvCtx.transport.setMode('mixed')`);
  await wait(() => js(`mvCtx.transport.mode==='mixed'`), 'mixed mode');

  // ---- 跨书：列表里追加另一本书，在眼前时换到它的项：切书并居中。
  assert.ok(await js(`toPage('04 clip.webm')`));
  await still();
  await js(
    `import('./src/core/books.mjs').then(({books})=>mvCtx.media.queue.addBook([...books.values()].find(b=>b.title==='Beta')))`,
  );
  await wait(() => js(`!!itemOf('Beta','02 tune.wav')`), 'Beta is in the list');
  await js(`mvCtx.media.queue.play(itemOf('Beta','02 tune.wav'))`);
  await wait(() => js(`bookTitle.textContent==='Beta'`), 'switches the book');
  await wait(() => centred('02 tune.wav'), 'and lands on the track in the other book');
  await js(`mvCtx.media.queue.toggle()`);
  await wait(async () => !(await playing()), 'paused again');

  // ---- 播放器模式：换曲目不动正文；进入时曲目在眼前，退出时落到当前曲目（这里还切回了它所在的书）。
  await js(`locates=0;mvCtx.deck.enter()`);
  await wait(() => js('mvCtx.deck.on'), 'player mode');
  await js(`mvCtx.media.queue.next()`); // 列表末项之后回到第一项（Alpha 的 02 song）
  await wait(() => js(`track()==='02 song.wav'`), 'next in player mode');
  await settled();
  assert.deepEqual(await js('[locates,bookTitle.textContent]'), [0, 'Beta'], 'Player mode: the reader stays');
  await js(`mvCtx.deck.exit()`);
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'leaving opens the book of the track');
  await wait(() => centred('02 song.wav'), 'and lands on it');
  // 进入时曲目不在眼前：退出后回到进入前的位置。
  assert.ok(await js(`toPage('06.svg')`));
  const before = await top();
  await js(`locates=0;mvCtx.deck.enter()`);
  await wait(() => js('mvCtx.deck.on'), 'player mode again');
  await js(`mvCtx.media.queue.next()`);
  await wait(() => js(`track()==='04 clip.webm'`), 'next');
  await js(`mvCtx.deck.exit()`);
  await wait(() => js('!mvCtx.deck.on'), 'left');
  await settled();
  assert.deepEqual(
    [await js('locates'), Math.abs((await top()) - before) < 2],
    [0, true],
    'Not in front on entering: back where the reader was',
  );
  // 播放器里的文件名按钮、播放列表项的「定位」：退出播放器模式并定位。
  await js(`mvCtx.deck.enter()`);
  await wait(() => js(`!!document.querySelector('#deckLayer .deck-name > .name-btn')`), 'the title row');
  assert.equal(
    await js(`document.querySelector('#deckLayer .deck-name > .name-btn').title`),
    'Locate\n04 clip.webm',
    'The title of the name button',
  );
  await js(`document.querySelector('#deckLayer .deck-name > .name-btn').click()`);
  await wait(() => js('!mvCtx.deck.on'), 'the name button leaves player mode');
  await wait(() => centred('04 clip.webm'), 'and locates the track');
  await js(`mvCtx.deck.enter()`);
  await wait(() => js('mvCtx.deck.on'), 'player mode once more');
  await js(`mvCtx.media.follow.locate(itemOf('Alpha','05 b.wav'))`); // 列表项的「定位」调用的就是它（decklist.mjs）
  await wait(() => js('!mvCtx.deck.on'), 'locating an item leaves player mode');
  await wait(() => centred('05 b.wav'), 'and locates that item');
  assert.equal(await js('track()'), '04 clip.webm', 'Locating does not change the track');

  // ---- 文件名按钮（文件行、媒体功能面板头部）：只有文件名，提示「定位」加完整路径；点击把正文定位到它，不改变播放状态。
  await js('reader.focus()');
  if (await js('controlbar.hidden')) {
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 't',
      code: 'KeyT',
      windowsVirtualKeyCode: 84,
      text: 't',
    });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 't', code: 'KeyT', windowsVirtualKeyCode: 84 });
  }
  await wait(() => js(`!controlbar.hidden&&!controlbar.getAnimations().length`), 'control bar');
  {
    const [x, y] = await js(
      `(()=>{const r=document.querySelector('#filebar .fb-play').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await wait(() => js(`!!document.querySelector('.mp:popover-open')`), 'media panel');
  }
  const ns = await js(
    `[...document.querySelectorAll('#filebar .fb-name .name-btn,.mp .mp-name')].map(b=>({tag:b.tagName,pressed:b.hasAttribute('aria-pressed'),title:b.title,text:b.textContent}))`,
  );
  assert.equal(ns.length, 2, 'The file bar and the media panel each have the name button');
  assert.ok(
    ns.every((n) => n.tag === 'BUTTON' && !n.pressed && n.title === 'Locate\n04 clip.webm'),
    JSON.stringify(ns),
  );
  await js(`document.querySelector('#filebar .fb-name .name-btn').click()`);
  await wait(() => centred('04 clip.webm'), 'the name button locates the file');
  assert.deepEqual(await js('[track(),mvCtx.media.queue.playing()]'), ['04 clip.webm', false], 'Only locates');

  t.pass(
    'follow: no switch and no setting; a list switch follows to the new track when the old one is in front of the reader and the reader has been still for a second (only locating, also across books and through quick switches), not when looking elsewhere, while auto-scroll runs or for a folded track; right after scrolling it waits for the reader to be still (and gives up if it scrolls again), unless the track was pressed, stepped or seeked since; a video started by autoplay moves on and is followed like any other; player mode leaves the reader alone and lands on the current track on leaving only if the track was in front on entering; the name buttons and the list locate once and leave player mode',
  );
} finally {
  await t.close();
}
