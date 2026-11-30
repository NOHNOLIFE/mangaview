// 跟随（src/media/follow.mjs、src/ui/names.mjs followName）：开着时当前曲目每次变化主窗口自动跳到它所在的页并居中（必要时切书），打开的那一刻也跳一次，
// 只定位、不改变播放状态与当前曲目；自动滚动运行中、自动播放与 W / S 开始的曲目、视频全屏时不跟随；曲目所在的页被折叠时落在折叠行上；
// 设置类偏好（默认关、记住、别的窗口改动只更新状态而不跳、登记在偏好里供「还原默认设置」重置）；文件名按钮（图钉）的状态与提示随它变化，三处共用。
// 独立临时配置 + OPFS 测试数据；音频、视频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
const t = await openBrowser({ name: 'follow', autoplay: true, media: true, lang: 'en-US', open: false });
const { cdp, js, wait, settled, tap } = t;
try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('mv2:autoplay','false');` });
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
      `(()=>{const n=node(${JSON.stringify(name)});return !!n&&Math.abs(n.offsetTop+n.offsetHeight/2-reader.scrollTop-reader.clientHeight/2)<2;})()`,
    );
  const follow = () => js('mvCtx.media.follow.on');
  const playing = () => js('mvCtx.media.queue.playing()');

  // ---- 偏好：运行时类（各窗口独立）、默认关、登记在偏好里（还原默认设置会重置）；没写过存储。
  assert.deepEqual(
    await js(
      `import('./src/core/prefs.mjs').then(m=>[m.runtime.has('follow'),m.defaults.get('follow'),m.synced.has('follow'),(v=>v===undefined?null:JSON.stringify(v))(JSON.parse(localStorage.getItem('mv2:play')||'{}').follow)])`,
    ),
    [true, false, false, null],
    'A per-window setting, off by default',
  );
  assert.equal(await follow(), false);

  // ---- 关着：曲目变化主窗口不动。
  await js(`open('Alpha')`);
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha');
  await js(`document.querySelector('#controlbar [data-id="mode-mixed"]')?.click()`);
  assert.ok(await js(`toPage('02 song.wav')`));
  await tap('#reader .page[data-name="02 song.wav"] .mv-head');
  await wait(() => js(`track()==='02 song.wav'&&mvCtx.media.queue.playing()`), 'the song plays');
  await js(`mvCtx.media.queue.toggle()`); // 暂停：之后的切换保持暂停
  await wait(async () => !(await playing()), 'paused');
  await js(`reader.scrollTop=0`);
  await js(`mvCtx.media.queue.next()`);
  await wait(() => js(`track()==='04 clip.webm'`), 'next track');
  await settled();
  assert.deepEqual(await js('[locates,reader.scrollTop]'), [0, 0], 'Off: the reader does not move');

  // ---- 打开的那一刻跳一次：到当前曲目所在的页并居中；只定位，不改变播放状态与当前曲目。
  await js(`mvCtx.media.follow.toggle()`);
  assert.equal(await follow(), true);
  assert.equal(
    await js(`(v=>v===undefined?null:JSON.stringify(v))(JSON.parse(localStorage.getItem('mv2:play')||'{}').follow)`),
    'true',
    'Remembered',
  );
  await wait(() => centred('04 clip.webm'), 'turning it on jumps to the track');
  assert.deepEqual(
    await js('[track(),mvCtx.media.queue.playing()]'),
    ['04 clip.webm', false],
    'Only locates: same track, still paused',
  );
  assert.equal(await js('mvCtx.media.focus()?.page.name'), '04 clip.webm', 'Lands the reading focus on it');

  // ---- 开着：每次变化都跟着（上一个 / 下一个、点列表项）。
  await js(`mvCtx.media.queue.next()`);
  await wait(() => centred('05 b.wav'), 'next');
  await js(`reader.scrollTop=0`);
  await js(`mvCtx.media.queue.play(itemOf('Alpha','02 song.wav'))`);
  await wait(() => centred('02 song.wav'), 'playing a list item (here the first)');
  assert.equal(await playing(), true, 'Playing is not touched by following: it was started by the list item itself');
  await js(`mvCtx.media.queue.toggle()`);
  // 跨书：列表里追加另一本书，接着到它的项：切书并居中。
  await js(
    `import('./src/core/books.mjs').then(({books})=>mvCtx.media.queue.addBook([...books.values()].find(b=>b.title==='Beta')))`,
  );
  await wait(() => js(`!!itemOf('Beta','02 tune.wav')`), 'Beta is in the list');
  await js(`mvCtx.media.queue.play(itemOf('Beta','02 tune.wav'))`);
  await wait(() => js(`bookTitle.textContent==='Beta'`), 'switches the book');
  await wait(() => centred('02 tune.wav'), 'and lands on the track in the other book');
  await js(`mvCtx.media.queue.toggle()`);

  // ---- 不跟随的情形：自动滚动运行中、自动播放与 W / S 开始的曲目（spy 看 locate 的调用次数）。
  await js(`open('Alpha')`);
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'back to Alpha');
  await js(`mvCtx.media.queue.play(itemOf('Alpha','02 song.wav'))`);
  await wait(() => centred('02 song.wav'), 'the song again');
  await js(`mvCtx.media.queue.toggle();locates=0`);
  await js(
    `window.running0=Object.getOwnPropertyDescriptor(mvCtx.transport,'running');Object.defineProperty(mvCtx.transport,'running',{get:()=>true,configurable:true})`,
  );
  await js(`mvCtx.media.queue.next()`);
  await wait(() => js(`track()==='04 clip.webm'`), 'next while auto-scroll runs');
  await settled();
  assert.equal(await js('locates'), 0, 'Auto-scroll running: no following');
  await js(`Object.defineProperty(mvCtx.transport,'running',running0)`);
  for (const by of ['auto', 'walk']) {
    await js(`mvCtx.media.track().by='${by}';mvCtx.emit('media','track')`);
    assert.equal(await js('locates'), 0, by + ': the page is already where the reader is, no following');
  }
  await js(`mvCtx.media.track().by='user';mvCtx.emit('media','track')`);
  await wait(() => js('locates===1'), 'a user-started track follows');
  await js('locates=0');

  // ---- 播放器模式（ctx.deck.on）：正文被盖住，曲目变化不滚动；退出（'media', 'deck'）时定位一次。
  await js(
    `window.deck0=Object.getOwnPropertyDescriptor(mvCtx.deck,'on');Object.defineProperty(mvCtx.deck,'on',{get:()=>true,configurable:true});reader.scrollTop=0;locates=0`,
  );
  await js(`mvCtx.media.queue.next()`);
  await wait(() => js(`track()==='05 b.wav'`), 'next in player mode');
  await settled();
  assert.deepEqual(await js('[locates,reader.scrollTop]'), [0, 0], 'Player mode: the reader does not follow');
  await js(`Object.defineProperty(mvCtx.deck,'on',{get:()=>false,configurable:true});mvCtx.emit('media','deck')`);
  await wait(() => js('locates===1'), 'leaving player mode locates the track once');
  await js(`Object.defineProperty(mvCtx.deck,'on',deck0)`);
  await js(`mvCtx.media.queue.prev()`);
  await wait(() => js(`track()==='04 clip.webm'&&locates===2`), 'back to the clip');
  await js('locates=0');

  // ---- 曲目所在的页被折叠时落在它的折叠行上：图片模式折叠了媒体，跟随不改模式。
  await js(`document.querySelector('#controlbar [data-id="mode-comic"]')?.click()||mvCtx.transport.setMode('comic')`);
  await wait(() => js(`mvCtx.transport.mode==='comic'`), 'image mode');
  await js(`reader.scrollTop=0`);
  await js(`mvCtx.media.queue.next()`);
  await wait(() => js(`track()==='05 b.wav'`), 'next in image mode');
  await wait(
    () =>
      js(
        `(()=>{const r=[...reader.querySelectorAll('.fold-row')].map(e=>e.getBoundingClientRect()),c=innerHeight/2;return r.some(b=>b.top<=c+40&&b.bottom>=c-40);})()`,
      ),
    'the fold row of the folded track is at the centre',
  );
  assert.equal(await js('mvCtx.transport.mode'), 'comic', 'The mode is not changed');
  await js(`mvCtx.transport.setMode('mixed')`);

  // ---- 别的窗口写入存档：本窗口不理会；本窗口关掉后不再跟随。
  await js(`mvCtx.media.follow.toggle()`); // 关
  assert.equal(await follow(), false);
  await js('locates=0;reader.scrollTop=0');
  await js(
    `(()=>{const v='{"follow":true}';localStorage.setItem('mv2:play',v);dispatchEvent(new StorageEvent('storage',{key:'mv2:play',newValue:v,storageArea:localStorage}));})()`,
  );
  await settled();
  assert.deepEqual(
    await js('[mvCtx.media.follow.on,locates,reader.scrollTop]'),
    [false, 0, 0],
    'Another window is ignored',
  );

  // ---- 文件名按钮（文件行、媒体功能面板头部、画中画标题行是同一个）：图钉 + 文件名，aria-pressed 与提示随偏好变化，开着时图钉是强调色。
  await js(`toPage('04 clip.webm')`);
  await js(`mvCtx.media.queue.play(itemOf('Alpha','04 clip.webm'))`);
  await wait(() => centred('04 clip.webm'));
  await js(`mvCtx.media.queue.toggle()`);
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
  const names = () =>
    js(
      `[...document.querySelectorAll('#filebar .fb-name .name-btn,.mp .mp-name')].map(b=>({tag:b.tagName,pressed:b.getAttribute('aria-pressed'),title:b.title,pin:!!b.querySelector('.follow-pin'),color:getComputedStyle(b.querySelector('.follow-pin')).color,text:b.textContent}))`,
    );
  let ns = await names();
  assert.equal(ns.length, 2, 'The file bar and the media panel each have the name button');
  assert.ok(
    ns.every((n) => n.tag === 'BUTTON' && n.pressed === 'false' && n.pin && n.title === 'Follow: off\n04 clip.webm'),
    JSON.stringify(ns),
  );
  const off = ns[0].color;
  await js(`mvCtx.media.follow.set(true)`);
  ns = await names();
  assert.ok(
    ns.every((n) => n.pressed === 'true' && n.title === 'Follow: on\n04 clip.webm' && n.color !== off),
    'On: ' + JSON.stringify(ns),
  );
  await js(`mvCtx.media.follow.set(false)`);

  t.pass(
    'follow: off by default and remembered per window; turning it on jumps to the current track (only locating: same track, same play state), every track change follows (next, list item, across books), not while auto-scroll runs or for autoplay / W S tracks, player mode does not follow and locates once on leaving, a folded track lands on its fold row without changing the mode, another window is ignored, the name buttons show the state',
  );
} finally {
  await t.close();
}
