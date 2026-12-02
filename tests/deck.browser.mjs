// 播放器面板（media/deckview.mjs 及其装配的 decklist / deckfav / deckmerge / deckkeys）：把面板装进主文档里的普通容器，
// 把当前曲目的画面经 stage.take 搬进去，直接测面板本身（进入 / 退出播放器模式见 deckmode.browser.mjs）；窗口里的按键用合成事件派发到容器。
// 框架同 tests/background.browser.mjs；独立临时配置 + OPFS 测试数据，音频、视频由 tests/media-fixtures.mjs 现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';

const t = await openBrowser({ name: 'deck', autoplay: true, media: true, lang: 'en-US', open: false });
const { cdp, js, wait, delay, shot, origin } = t;
try {
  const key = async (key, code, vk, opts = {}) => {
    const text = key.length === 1 ? key : undefined;
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text, ...opts });
    if (!opts.hold) await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  };

  const gesture = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  await cdp('Page.navigate', { url: origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  const svg = `const svg=(w,h,c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});`;
  const addBook = (name, files, button) =>
    js(`(async()=>{const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle('${name}',{create:true});${svg}
    ${files}
    window.showDirectoryPicker=async()=>d;document.querySelector('${button}').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  // Alpha：图、长音频、高图、视频、音频、图。Beta：图、音频。Many：300 个极短的音频（长列表）。
  await addBook(
    'Alpha',
    `await mvMedia.write(d,'01.svg',svg(600,900,'teal'));await mvMedia.write(d,'02 song.wav',mvMedia.wav({seconds:30}));
    await mvMedia.write(d,'03.svg',svg(600,2000,'#345'));await mvMedia.write(d,'04 clip.webm',await mvMedia.webm({seconds:4,width:320,height:180}));
    await mvMedia.write(d,'05 b.wav',mvMedia.wav({seconds:20,freq:660}));await mvMedia.write(d,'06.svg',svg(600,900,'#543'));`,
    '#empty [data-act="folder"]',
  );
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha');
  await addBook(
    'Beta',
    `await mvMedia.write(d,'01.svg',svg(600,900,'#355'));await mvMedia.write(d,'02 tune.wav',mvMedia.wav({seconds:20,freq:550}));`,
    '#bar [data-act="folder"]',
  );
  await wait(() => js(`bookTitle.textContent==='Beta'`), 'Beta');
  await addBook(
    'Many',
    `const w=mvMedia.wav({seconds:0.2});for(let i=0;i<300;i++)await mvMedia.write(d,'m'+String(i).padStart(3,'0')+'.wav',w);`,
    '#bar [data-act="folder"]',
  );
  await wait(() => js(`bookTitle.textContent==='Many'`), 'Many');
  await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.P=name=>mvCtx.player.list().find(p=>p.page.name===name)??null;
    window.elOf=name=>P(name)?.el??null;
    window.track=()=>mvCtx.media.queue.track()?.page.name??null;
    window.openBook=async t=>{const s=await import('./src/reader/session.mjs'),{books}=await import('./src/core/books.mjs');s.select([...books.values()].find(b=>b.title===t));};
    window.toPage=async name=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
      const want=n.offsetTop+n.offsetHeight/2-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight/2-reader.clientHeight/2-want)<1)return true;}
      reader.scrollTop=want;await frame();}return false;};
    window.loads=0;window.watchLoads=name=>{loads=0;elOf(name).addEventListener('loadstart',()=>loads++);};
    window.W=()=>window;window.D=()=>document;
    window.pq=s=>window.box?.querySelector(s)??null;
    window.rows=()=>[...(window.box?.querySelectorAll('.deck-item')??[])].sort((a,b)=>a.dataset.i-b.dataset.i);
    window.rowOf=name=>rows().find(r=>r.item.page.name===name)??null;
    window.pkey=(key,code,type='keydown',o={})=>box.dispatchEvent(new KeyboardEvent(type,{key,code,bubbles:true,cancelable:true,...o}));`);
  const click = async (x, y) => {
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x, y });
  };
  const tap = async (sel) => {
    const [x, y] = await js(
      `(()=>{const r=${sel.startsWith('document') ? sel : 'document.querySelector(' + JSON.stringify(sel) + ')'}.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );
    await click(x, y);
  };
  // 面板的截图（MV_SHOTS）：整页截图，面板在左上角的容器里。
  const shotDeck = (name) => shot(name);

  // ---- 面板装进主文档里的普通容器（播放器模式里它盖满窗口，见 deckmode.browser.mjs）；没有当前曲目时是一句说明。
  await js(`openBook('Alpha')`);
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha');
  assert.ok(await js(`toPage('01.svg')`));
  const top0 = await js('reader.scrollTop');
  // Shift+Q / E / ; / '（播放列表的上一个 / 下一个媒体）：没有当前曲目时没有效果：不按页序去找、不定位、不调音量。
  const vol0 = await js('mvCtx.media.volume');
  await js('reader.focus()');
  await key('E', 'KeyE', 69, { modifiers: 8 });
  await key('"', 'Quote', 222, { modifiers: 8 });
  await key(':', 'Semicolon', 186, { modifiers: 8 });
  await delay(150);
  assert.deepEqual(
    await js(`[reader.scrollTop,track(),mvCtx.media.volume]`),
    [top0, null, vol0],
    "Shift+E / Shift+' / Shift+; without a track do nothing",
  );
  // 退出播放器模式由 media/deck.mjs 提供（ctx.deck.exit）：这里用替身记录调用。
  await js(
    `window.__exits=0;mvCtx.deck.exit=()=>{__exits++;};window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:480px;height:540px;z-index:50';document.body.append(box);window.view=mvCtx.deck.mount(box);`,
  );
  await wait(
    () => js(`!!pq('.deck')&&pq('.deck-idle')?.textContent.includes('Nothing is playing')`),
    'panel with the hint',
  );
  assert.deepEqual(
    await js(
      `[!!document.querySelector('svg.sprite #i-deck'),getComputedStyle(pq('.deck')).backgroundColor!=='rgba(0, 0, 0, 0)',reader.scrollTop,track()]`,
    ),
    [true, true, top0, null],
    'Styles and icons from the page; the reader does not move; no track',
  );
  // 「退出播放器模式」：按钮行最右、「固定」之后的按钮；Esc 与 Z 同样（没有弹出层开着时）。
  assert.deepEqual(await js(`[...pq('.deck-marks').querySelectorAll('[data-id]')].map(b=>b.dataset.id)`), [
    'bookmark',
    'section',
    'pin',
    'exit',
  ]);
  await js(`pq('.deck-tools [data-id="exit"]').click()`);
  await js(`pkey('Escape','Escape')`);
  await js(`pkey('z','KeyZ')`);
  assert.equal(await js('__exits'), 3, 'The button, Esc and Z each exit once');

  // ---- 列表项：点击只播放，正文不滚动；当前曲目的画面在面板里。
  assert.ok(await js(`toPage('02 song.wav')`));
  // （容器盖在阅读区上，不点页面，直接经播放列表的接口开始播放）
  await js(
    `(()=>{const b=mvCtx.current;mvCtx.media.queue.play({book:b,page:b.pages.find(p=>p.name==='02 song.wav')});})()`,
  );
  await wait(() => js(`track()==='02 song.wav'&&!elOf('02 song.wav').paused`), 'song plays');
  await js(`mvCtx.media.stage.take(pq('.deck-screen'))`);
  await wait(
    () =>
      js(
        `!!pq('.deck-screen .mv-screen.audio>audio')&&pq('.deck-idle').hidden&&pq('.deck-name').textContent==='02 song'`,
      ),
    'song in the panel',
  );
  assert.deepEqual(
    await js(
      `[!!pq('.deck-art.mv-art'),rows().map(r=>r.textContent),rowOf('02 song.wav').classList.contains('current')]`,
    ),
    [true, ['02 song', '04 clip', '05 b'], true],
    'The art, the name and the list',
  );
  // 播放速率与字幕（媒体功能面板的同一个组件 / 控件）：速率随播放设置变，点按钮回到 1.0；没有字幕文件时字幕按钮变暗。
  const rateBtn = `pq('.deck-tools [data-id="rate"]')`;
  assert.deepEqual(
    await js(
      `[${rateBtn}.textContent,pq('.deck-tools [data-id="subs"]').disabled,pq('.deck-tools [data-id="subs"]').dataset.control]`,
    ),
    ['1.0', true, 'subs'],
  );
  await js('mvCtx.transport.setPlayRate(1.5)');
  await wait(() => js(`${rateBtn}.textContent==='1.5'`), 'the rate button follows the setting');
  await js(`${rateBtn}.click()`);
  await wait(() => js(`${rateBtn}.textContent==='1.0'&&mvCtx.transport.playRate===1`), 'a click goes back to 1.0');
  await shotDeck('deck-panel-audio');
  const top1 = await js('reader.scrollTop');
  await js(`rowOf('05 b.wav').click()`);
  await wait(() => js(`track()==='05 b.wav'&&!elOf('05 b.wav').paused`), 'the row plays');
  await wait(() => js(`!!pq('.deck-screen .mv-screen.audio>audio')`), 'the new track shows in the panel');
  assert.deepEqual(
    await js(`[reader.scrollTop,bookTitle.textContent]`),
    [top1, 'Alpha'],
    'The reading view does not move',
  );

  // ---- 每项的「定位」：正文跳到它所在的页（必要时切书），不播放、不改变当前曲目；按钮只在悬停 / 选中的项上显示，位置固定。
  await js(`openBook('Beta')`);
  await wait(() => js(`bookTitle.textContent==='Beta'`), 'Beta');
  const rel = `(()=>{const r=rowOf('02 song.wav'),b=r.querySelector('[data-id="locate"]'),x=b.getBoundingClientRect(),y=r.getBoundingClientRect();return [getComputedStyle(b).visibility,[x.left-y.left,x.top-y.top,x.width].map(Math.round).join()];})()`;
  const r0 = await js(rel);
  await js(
    `rowOf('02 song.wav').dispatchEvent(new (W().PointerEvent)('pointerover',{bubbles:true,pointerType:'mouse'}))`,
  );
  const r1 = await js(rel);
  assert.deepEqual(
    [r0[0], r1[0], r0[1] === r1[1]],
    ['hidden', 'visible', true],
    'Row buttons show on hover in place ' + r0[1] + r1[1],
  );
  // 悬停显示文件详情框，不设 title。列表完全显示（.revealed）之前不弹；
  // 淡入结束时指针仍在该项上，这时补弹（不需要再移动指针）。
  await delay(300);
  assert.deepEqual(
    await js(`[pq('.deck-side').classList.contains('revealed'),!!D().querySelector('.fc:popover-open')]`),
    [false, false],
    'No file card before the list is fully shown',
  );
  await js(
    `pq('.deck').dispatchEvent(new (W().PointerEvent)('pointermove',{bubbles:true,pointerType:'mouse',clientX:box.getBoundingClientRect().right-2,clientY:box.getBoundingClientRect().top+40}))`,
  );
  await wait(() => js(`pq('.deck-side').classList.contains('revealed')`), 'the list is fully shown');
  await wait(() => js(`!!D().querySelector('.fc:popover-open')`), 'file card');
  assert.deepEqual(
    await js(`[D().querySelector('.fc:popover-open .fc-name').textContent,rowOf('02 song.wav').title]`),
    ['02 song.wav', ''],
  );
  await js(`pq('.deck').dispatchEvent(new (W().PointerEvent)('pointerleave',{pointerType:'mouse'}))`);
  await js(`rowOf('02 song.wav').querySelector('[data-id="locate"]').click()`);
  await wait(() => js(`bookTitle.textContent==='Alpha'&&!!node('02 song.wav')`), 'locate switches the book');
  await wait(
    () =>
      js(
        `(()=>{const n=node('02 song.wav');return Math.abs(n.offsetTop+n.offsetHeight/2-reader.scrollTop-reader.clientHeight/2)<2;})()`,
      ),
    'locate centres the file',
  );
  assert.deepEqual(await js(`[track(),!elOf('05 b.wav').paused]`), ['05 b.wav', true], 'Locating does not play');
  // 标题行的文件名（按钮，与文件栏、媒体功能面板同一个定位按钮）：点击把正文定位到当前曲目；title 是「定位」加完整路径；没有图钉、没有单独的「定位」按钮。
  assert.deepEqual(
    await js(
      `(()=>{const b=pq('.deck-name > .name-btn'),s=W().getComputedStyle(b);return [b.tagName,b.title,s.cursor,s.userSelect,b.textContent,!!pq('[data-id="locate"]:not(.deck-ib)')];})()`,
    ),
    ['BUTTON', 'Locate\n05 b.wav', 'pointer', 'none', '05 b', false],
    'The name is the locate button',
  );
  assert.deepEqual(
    await js(`(b=>[b.hasAttribute('aria-pressed'),!!b.querySelector('svg')])(pq('.deck-name > .name-btn'))`),
    [false, false],
  );
  await js(`pq('.deck-name > .name-btn').click()`); // 播放器模式里先退出再定位，见 follow.browser.mjs
  await wait(
    () =>
      js(
        `(()=>{const n=node('05 b.wav');return !!n&&Math.abs(n.offsetTop+n.offsetHeight/2-reader.scrollTop-reader.clientHeight/2)<2;})()`,
      ),
    'the name button locates the current track',
  );
  assert.deepEqual(await js(`[track(),!elOf('05 b.wav').paused]`), ['05 b.wav', true], 'Only locates');

  // ---- 上一个 / 下一个（保持显示位置）；移除别的项、移除当前曲目（接着播下一项）、移除最后一项（停止）。
  await js(`pq('.deck-tools [data-id="prev"]').click()`);
  await wait(() => js(`track()==='04 clip.webm'&&!!pq('.deck-screen video')`), 'previous, still in the window');
  await js(`pq('.deck-tools [data-id="next"]').click()`);
  await wait(() => js(`track()==='05 b.wav'`), 'next');
  await js(`rowOf('02 song.wav').querySelector('[data-id="remove"]').click()`);
  await wait(() => js(`rows().map(r=>r.textContent).join()==='04 clip,05 b'`), 'removed from the list');
  assert.equal(await js('track()'), '05 b.wav', 'Removing another row keeps the track');
  await js(`rowOf('05 b.wav').querySelector('[data-id="remove"]').click()`);
  await wait(
    () => js(`track()==='04 clip.webm'&&rows().map(r=>r.textContent).join()==='04 clip'`),
    'removing the track plays the next',
  );
  await js(`rowOf('04 clip.webm').querySelector('[data-id="remove"]').click()`);
  await wait(() => js(`track()===null&&rows().length===0`), 'removing the last item stops');
  await wait(
    () => js(`!pq('.deck-idle').hidden&&pq('.deck-idle').textContent.includes('Nothing is playing')`),
    'the hint again',
  );
  assert.deepEqual(
    await js(`[...['prev','next','play'].map(id=>pq('[data-id="'+id+'"]').disabled),!!pq('.deck-name .name-btn')]`),
    [true, true, true, false],
    'Track buttons disabled without a track; no name',
  );
  assert.equal(await js(`!!pq('[data-id="stop"]')||!!pq('[data-id="shuffle"]')`), false, 'No stop or shuffle button');

  // ---- 循环范围、过滤：与播放设置同步（面板上的按钮、本窗口的接口）。过滤的音频、视频、只含书签在「过滤」的弹出层里，
  // 有任何过滤生效时「过滤」显示为按下。
  const look = () =>
    js(
      `[(()=>{const b=pq('.deck-tools [data-id="scope"]');return b.dataset.value+':'+b.querySelector('use').getAttribute('href')+':'+b.getAttribute('aria-label');})(),
        ...['audio','video','marked'].map(id=>pq('.deck-pop [data-id="'+id+'"]').getAttribute('aria-pressed')),pq('.deck-listtools [data-id="filter"]').getAttribute('aria-pressed')]`,
    );
  assert.deepEqual(await look(), ['list:#i-loop-book:Loop: play list', 'false', 'false', 'false', 'false']);
  await js(`pq('.deck-tools [data-id="scope"]').click()`);
  await js(`pq('.deck-pop [data-id="audio"]').click()`);
  assert.deepEqual(await look(), ['books:#i-loop-books:Loop: across books', 'true', 'false', 'false', 'true']);
  await js(`mvCtx.media.queue.setScope('file');mvCtx.media.queue.setTypes([])`);
  await wait(
    async () => (await look()).join() === 'file:#i-loop-file:Loop: single file,false,false,false,false',
    'follows the API',
  );
  await js(`mvCtx.media.queue.setTypes([]);mvCtx.media.queue.setMarked(false)`);
  await wait(async () => (await look()).at(-1) === 'false', 'no filter');
  // 「过滤」悬停即在正上方弹出二级按钮；点二级按钮不收起；移开收起。
  const filterBtn = `pq('.deck-listtools [data-id="filter"]')`;
  await js(`${filterBtn}.dispatchEvent(new (W().PointerEvent)('pointerenter',{pointerType:'mouse'}))`);
  await wait(() => js(`!!D().querySelector('.deck-pop:popover-open')`), 'the filter pop opens on hover');
  assert.deepEqual(
    await js(
      `(()=>{const p=pq('.deck-pop:popover-open').getBoundingClientRect(),b=${filterBtn}.getBoundingClientRect();return [p.bottom<=b.top,[...pq('.deck-pop:popover-open').children].map(x=>x.getAttribute('aria-label')+':'+x.querySelector('use').getAttribute('href'))];})()`,
    ),
    [true, ['Type: audio:#i-music', 'Type: video:#i-film', 'Only files with bookmarks:#i-bookmark']],
    'Above the button: audio, video, only with bookmarks',
  );
  await js(`pq('.deck-pop [data-id="marked"]').click()`);
  await shotDeck('deck-window-filter');
  assert.deepEqual(
    await js(
      `[mvCtx.media.queue.marked,${filterBtn}.getAttribute('aria-pressed'),!!D().querySelector('.deck-pop:popover-open')]`,
    ),
    [true, 'true', true],
    'Only with bookmarks: the filter shows pressed, the pop stays',
  );
  await js(`pq('.deck-pop [data-id="marked"]').click()`);
  assert.equal(await js(`${filterBtn}.getAttribute('aria-pressed')`), 'false');
  await js(`${filterBtn}.dispatchEvent(new (W().PointerEvent)('pointerleave',{pointerType:'mouse'}))`);
  await wait(() => js(`!D().querySelector('.deck-pop:popover-open')`), 'the pop closes when the pointer leaves');

  // ---- 面板的按键：空格播放 / 暂停，← → 点按 2 秒，↑ ↓ 选中、Enter 播放，Q / E 音量；处理过的不再冒泡到快捷键。
  assert.ok(await js(`toPage('02 song.wav')`));
  await js(
    `(()=>{const b=mvCtx.current;mvCtx.media.queue.play({book:b,page:b.pages.find(p=>p.name==='02 song.wav')});})()`,
  );
  await wait(
    () => js(`track()==='02 song.wav'&&!elOf('02 song.wav').paused&&elOf('02 song.wav').currentTime>0.3`),
    'song',
  );
  await js(`mvCtx.media.stage.take(pq('.deck-screen'))`);
  await wait(() => js(`!!pq('.deck-screen audio')`), 'song in the window');
  await js(`pkey(' ','Space')`);
  await wait(() => js(`elOf('02 song.wav').paused`), 'Space pauses');
  assert.equal(
    await js(`document.querySelector('#controlbar [data-id="play"]').getAttribute('aria-pressed')`),
    'false',
    'Space in the panel does not start auto-scroll',
  );
  const c0 = await js(`elOf('02 song.wav').currentTime`);
  await js(`pkey('ArrowRight','ArrowRight');pkey('ArrowRight','ArrowRight','keyup')`);
  await wait(() => js(`Math.abs(elOf('02 song.wav').currentTime-(${c0}+2))<0.3`), '→ taps 2 s forward');
  await js(`pkey('a','KeyA');pkey('a','KeyA','keyup')`);
  await wait(() => js(`Math.abs(elOf('02 song.wav').currentTime-${c0})<0.3`), 'A taps 2 s back');
  // 按住递增（与长按 A / D 同一份逻辑）：按住一秒多走得比 2 秒远。
  await js(`pkey('d','KeyD')`);
  await delay(1300);
  await js(`pkey('d','KeyD','keyup')`);
  assert.ok((await js(`elOf('02 song.wav').currentTime`)) - c0 > 4, 'Holding speeds up');
  await js(`pkey(' ','Space')`);
  await wait(() => js(`!elOf('02 song.wav').paused`), 'Space plays');
  const vol = await js('mvCtx.media.volume');
  await js(`pkey('q','KeyQ')`);
  assert.ok(Math.abs((await js('mvCtx.media.volume')) - (vol - 0.05)) < 0.001, 'Q: volume down');
  assert.deepEqual(
    await js(
      `[pq('.deck-stage>.mv-hud').hidden,pq('.deck-stage>.mv-hud .mv-hud-bar').hidden,document.querySelector('body>.mv-hud').hidden]`,
    ),
    [false, false, true],
    'Volume hint with its bar in the panel, not in the reading view',
  );
  await js(`pkey('e','KeyE')`);
  assert.ok(Math.abs((await js('mvCtx.media.volume')) - vol) < 0.001, 'E: volume up');
  await js(`pkey('ArrowDown','ArrowDown')`);
  await wait(() => js(`rowOf('04 clip.webm').classList.contains('sel')`), '↓ selects the next row');
  await js(`pkey('ArrowDown','ArrowDown');pkey('ArrowUp','ArrowUp');pkey('Enter','Enter')`);
  await wait(() => js(`track()==='04 clip.webm'&&!elOf('04 clip.webm').paused`), 'Enter plays the selected row');
  // Shift+Q / Shift+; 上一个、Shift+E / Shift+' 下一个媒体（播放列表，与总控栏的上一个 / 下一个同一个动作）：保持播放或暂停，
  // 正文不滚动、不定位，不调音量；按住（repeat）不连续切换。阅读界面与面板里都可用。
  const vol1 = await js('mvCtx.media.volume');
  await js(`pkey('Q','KeyQ','keydown',{shiftKey:true})`);
  await wait(
    () => js(`track()==='02 song.wav'&&!elOf('02 song.wav').paused`),
    'Shift+Q in the panel: previous, still playing',
  );
  await js(`pkey(' ','Space')`);
  await wait(() => js(`elOf('02 song.wav').paused`), 'paused');
  await js(`pkey('"','Quote','keydown',{shiftKey:true})`);
  await wait(() => js(`track()==='04 clip.webm'`), "Shift+' in the panel: next");
  await delay(150);
  assert.equal(await js(`elOf('04 clip.webm').paused`), true, 'Stays paused');
  await js(`pkey('"','Quote','keydown',{shiftKey:true,repeat:true})`);
  await delay(150);
  assert.equal(await js('track()'), '04 clip.webm', 'Holding does not repeat');
  await js(`pkey(' ','Space')`);
  await wait(() => js(`!elOf('04 clip.webm').paused`), 'plays again');
  await js('reader.focus()');
  await key('E', 'KeyE', 69, { modifiers: 8 });
  await wait(
    () => js(`track()==='05 b.wav'&&!elOf('05 b.wav').paused`),
    'Shift+E in the reading view: next, still playing',
  );
  await key(':', 'Semicolon', 186, { modifiers: 8 });
  await wait(
    () => js(`track()==='04 clip.webm'&&!elOf('04 clip.webm').paused`),
    'Shift+; in the reading view: previous',
  );
  await key('E', 'KeyE', 69, { modifiers: 8, autoRepeat: true, hold: true });
  await delay(150);
  await cdp('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'E',
    code: 'KeyE',
    windowsVirtualKeyCode: 69,
    modifiers: 8,
  });
  assert.deepEqual(
    await js(`[track(),mvCtx.media.volume]`),
    ['04 clip.webm', vol1],
    'Held keys do not repeat; the volume is untouched', // 正文跟不跟过去的规则见 follow.browser.mjs
  );
  // 按钮行的音量按钮（紧挨在「合并进度条」右边）：与总控栏的是同一个组件（同样的小面板：静音、滑杆、四个档位），；
  // 按钮上滚轮逐档、提示在面板里；点击静音 / 取消静音，图标与全应用的静音状态同步（媒体功能面板里的静音键同一个状态）。按钮行右端是「添加书签」「标记范围」「固定」「退出播放器模式」（书签按钮与文件栏同一个组件），标题行右端是过滤、两个整理按钮与收藏列表。
  const volBtn = `pq('.deck-tools [data-id="volume"]')`;
  assert.deepEqual(
    await js(
      `[[...D().querySelectorAll('.deck-tools .deck-marks [data-id]')].map(b=>b.dataset.id),[...D().querySelectorAll('.deck-head [data-id]')].map(b=>b.dataset.id),${volBtn}.className,${volBtn}.previousElementSibling.dataset.id]`,
    ),
    [
      ['bookmark', 'section', 'pin', 'exit'],
      ['filter', 'sortBooks', 'sortFiles', 'fav'],
      'cb-btn cb-dial keep-pop cb-volume deck-vol',
      'subs',
    ],
    'The volume right of the subtitles button; the button row ends with the bookmark buttons, pin and exit; the title row with the list buttons',
  );
  const v0 = await js('mvCtx.media.volume');
  await js(`${volBtn}.dispatchEvent(new (W().WheelEvent)('wheel',{deltaY:-100,bubbles:true,cancelable:true}))`);
  assert.ok(Math.abs((await js('mvCtx.media.volume')) - Math.min(1, v0 + 0.05)) < 0.001, 'Wheel on the button');
  await js(`${volBtn}.dispatchEvent(new (W().WheelEvent)('wheel',{deltaY:100,bubbles:true,cancelable:true}))`);
  assert.ok(Math.abs((await js('mvCtx.media.volume')) - Math.min(1, v0 + 0.05) + 0.05) < 0.001, 'Wheel down');
  assert.deepEqual(
    await js(
      `[pq('.deck-stage>.mv-hud').hidden,pq('.deck-stage>.mv-hud .mv-hud-bar').hidden,document.querySelector('body>.mv-hud').hidden]`,
    ),
    [false, false, true],
    'The button hints in the panel',
  );
  await js(`${volBtn}.click()`);
  assert.deepEqual(
    await js(
      `[mvCtx.media.muted,${volBtn}.getAttribute('aria-pressed'),${volBtn}.querySelector('use').getAttribute('href'),'#i-'+mvCtx.media.volIcon()]`,
    ),
    [true, 'true', '#i-volume-x', '#i-volume-x'],
    'A click mutes, the icon in step with the shared mute state',
  );
  await js(`${volBtn}.click()`);
  assert.equal(await js('mvCtx.media.muted'), false);
  await js(`${volBtn}.dispatchEvent(new (W().PointerEvent)('pointerenter',{pointerType:'mouse'}))`);
  await wait(() => js(`!!D().querySelector('.dial-pop:popover-open')`), 'volume panel');
  assert.deepEqual(
    await js(
      `(()=>{const p=D().querySelector('.dial-pop:popover-open'),r=p.getBoundingClientRect(),b=${volBtn}.getBoundingClientRect();
        return [!!p.querySelector('.dial-mute'),!!p.querySelector('input.dial-range'),p.querySelectorAll('.dial-preset').length,r.bottom<=b.top,r.left>=0&&r.right<=W().innerWidth,W().getComputedStyle(p).display];})()`,
    ),
    [true, true, 4, true, true, 'grid'],
    'The same panel as on the control bar, above the button',
  );
  await shotDeck('deck-window-volume');
  await js(`D().querySelector('.dial-pop .dial-preset[data-value="50"]').click()`);
  assert.equal(await js('mvCtx.media.volume'), 0.5, 'Presets work in the panel');
  await js(`${volBtn}.dispatchEvent(new (W().PointerEvent)('pointerleave',{pointerType:'mouse'}))`);
  await js(
    `D().querySelector('.dial-pop').dispatchEvent(new (W().PointerEvent)('pointerleave',{pointerType:'mouse'}))`,
  );
  await wait(() => js(`!D().querySelector('.dial-pop:popover-open')`), 'the panel folds away');
  await js(`mvCtx.media.setVolume(${v0})`);
  // 面板里屏蔽系统右键菜单（输入框除外）。
  assert.deepEqual(
    await js(`(()=>{const ev=el=>!el.dispatchEvent(new (W().MouseEvent)('contextmenu',{bubbles:true,cancelable:true}));
      const i=D().createElement('input');pq('.deck-head').append(i);const r=[ev(pq('.deck-stage')),ev(pq('.deck-name')),ev(pq('.deck-list')),ev(i)];i.remove();return r;})()`),
    [true, true, true, false],
    'No context menu in the panel except in inputs',
  );

  // ---- 列表项：书签标记位（缩略图的书签角标同一画法：书签图标，没有数量；没有书签是类型图标）、跨多本书时的书名小标题（也占一行）、被过滤的项弱化、当前曲目高亮。
  await js(
    `(async()=>{const {books}=await import('./src/core/books.mjs');const b=[...books.values()].find(b=>b.title==='Alpha');window.oldMarks=b.bookmarks;
      b.bookmarks=[{id:'pm1',page:'05 b.wav',t:0.5,created:1,name:'x'},{id:'pm3',page:'05 b.wav',t:1.5,created:4,name:'w'},{id:'pm2',page:'02 song.wav',t:0.2,created:2,name:'y',end:{page:'02 song.wav',t:1,created:3,name:'z'}}];
      (await import('./src/core/events.mjs')).emit('marks',b);})()`,
  );
  await wait(() => js(`rowOf('05 b.wav')?.querySelector('.deck-mk').dataset.marks==='mark'`), 'bookmark marks');
  const mk = () =>
    js(
      `['02 song.wav','04 clip.webm','05 b.wav'].map(n=>{const m=rowOf(n).querySelector('.deck-mk'),k=m.querySelector('.mk'),x=rowOf(n).querySelector('.mid-name').getBoundingClientRect();
        return [k?[...k.querySelectorAll('svg')].map(s=>s.querySelector('use').getAttribute('href')+(s.classList.contains('sec')?':sec':'')).join()+(k.querySelector('b')?'#'+k.querySelector('b').textContent:''):'',
          k?W().getComputedStyle(k.querySelector('svg')).color:'',Math.round(x.left-rowOf(n).getBoundingClientRect().left),k?W().getComputedStyle(k).backgroundColor:''];})`,
    );
  const marks = await mk();
  assert.deepEqual(
    marks.map((m) => m[0]),
    ['#i-bookmark', '', '#i-bookmark'],
    'The thumbnail badge without a count: the bookmark icon however many (no section colour in the list)',
  );
  // 有书签标记的行不显示类型图标；没有标记的行在同一个位置显示类型图标。
  assert.deepEqual(
    await js(
      `['02 song.wav','04 clip.webm','05 b.wav'].map(n=>{const r=rowOf(n),m=r.querySelector('.deck-mk');return [...r.querySelectorAll('.deck-mk>svg.i, :scope>svg.i')].map(s=>s.querySelector('use').getAttribute('href')).join()+'|'+m.classList.contains('marked');})`,
    ),
    ['|true', '#i-film|false', '|true'],
    'A type icon only on rows without a mark',
  );
  assert.equal(marks[0][1], marks[2][1], 'One colour for every bookmark badge');
  assert.equal(marks[2][3], 'rgba(10, 10, 12, 0.85)', 'The badge style (bookmarks.css) in the panel');
  assert.equal(new Set(marks.map((m) => m[2])).size, 1, 'Names line up with or without a mark');
  // 缩略图栏上的书签角标（栏停靠、该页在窗口里才有格子）：停靠后滚到那一页再比。
  await js(`document.body.classList.contains('docked')||document.querySelector('#bar [data-act="preview"]').click()`);
  await wait(() => js(`!!mvCtx.view.panes[1].el.clientHeight`), 'the strip is docked');
  await js(
    `(()=>{preview.dispatchEvent(new WheelEvent('wheel'));const s=mvCtx.view.panes[1].starts,i=mvCtx.current.pages.findIndex(p=>p.name==='05 b.wav');preview.scrollTop=Math.max(0,s[i]-40);})()`,
  );
  await wait(
    () => js(`!!document.querySelector('#preview .page[data-name="05 b.wav"]>.t-bl use')`),
    'the badge on the strip page',
  );
  assert.equal(
    await js(
      `rowOf('05 b.wav').querySelector('.mk use').getAttribute('href')===document.querySelector('#preview .page[data-name="05 b.wav"]>.t-bl use').getAttribute('href')&&!rowOf('05 b.wav').querySelector('.mk b')`,
    ),
    true,
    'The same bookmark icon as on the thumbnail, without the count',
  );
  const over = (n) =>
    js(`rowOf('${n}').dispatchEvent(new (W().PointerEvent)('pointerover',{bubbles:true,pointerType:'mouse'}))`);
  // 「定位」「移除」叠在行的右端：文件名占满到行尾（不为按钮让出宽度），两个按钮紧挨、底色接近不透明。
  await over('05 b.wav');
  assert.deepEqual(
    await js(
      `(()=>{const r=rowOf('05 b.wav'),R=r.getBoundingClientRect(),n=r.querySelector('.mid-name').getBoundingClientRect(),a=r.querySelector('.deck-acts'),l=a.querySelector('[data-id="locate"]').getBoundingClientRect(),x=a.querySelector('[data-id="remove"]').getBoundingClientRect();
        return [Math.round(R.right-n.right)<=6,W().getComputedStyle(a).position,W().getComputedStyle(a).visibility,Math.round(x.left-l.right),Math.round(l.width),Math.round(R.right-x.right)<=4,W().getComputedStyle(a).backgroundImage.includes('gradient')];})()`,
    ),
    [true, 'absolute', 'visible', 0, 24, true, true],
    'Row buttons float over the right end of the row',
  );
  // 跨书：追加 Beta（不播放、不改当前曲目），每本书的项前一行书名小标题。
  const pos = (sel) => `Math.round(new (W().DOMMatrix)(W().getComputedStyle(${sel}).transform).m42/32)`;
  assert.equal(
    await js(
      `(async()=>{const {books}=await import('./src/core/books.mjs');return mvCtx.media.queue.addBook([...books.values()].find(b=>b.title==='Beta'));})()`,
    ),
    1,
  );
  await wait(() => js(`D().querySelectorAll('.deck-group').length===2`), 'book headings');
  assert.deepEqual(
    await js(
      `[[...D().querySelectorAll('.deck-group')].map(g=>${pos('g')}+':'+g.textContent),['02 song.wav','04 clip.webm','05 b.wav','02 tune.wav'].map(n=>${pos('rowOf(n)')}),rows().length,track()]`,
    ),
    [['0:Alpha', '4:Beta'], [1, 2, 3, 5], 4, '04 clip.webm'],
    'A heading row before each book',
  );
  // 被过滤的项弱化（仍可点），非当前项用正文颜色，当前曲目是强调色。
  const color = (n) => `W().getComputedStyle(rowOf('${n}')).color`;
  const plain = await js(color('05 b.wav'));
  await js(`mvCtx.media.queue.setTypes(['video'])`);
  await wait(() => js(`rowOf('05 b.wav').classList.contains('filtered')`), 'filtered');
  assert.deepEqual(
    await js(`[${color('05 b.wav')},${color('04 clip.webm')},rowOf('04 clip.webm').classList.contains('current')]`),
    ['rgb(109, 110, 120)', 'rgb(255, 154, 127)', true],
  );
  assert.equal(plain, 'rgb(237, 237, 240)', 'Other rows read clearly');
  await js(`mvCtx.media.queue.setTypes([])`);
  // 详情框带缩略图（只有播放器面板的列表）：音频是它的图，视频是缩略图栏的同一张画面（没有就在空闲时生成）。
  await js(`mvCtx.media.queue.playing()&&mvCtx.media.queue.toggle()`);
  await wait(() => js(`!mvCtx.media.queue.playing()`), 'paused');
  await over('05 b.wav');
  await wait(() => js(`!!D().querySelector('.fc:popover-open .fc-thumb > .mv-art')`), 'audio art in the card');
  await over('04 clip.webm');
  await wait(
    () => js(`!!D().querySelector('.fc:popover-open .fc-thumb > img.fc-frame')?.complete`),
    'video frame in the card',
  );
  assert.equal(await js(`D().querySelector('.fc:popover-open .fc-name').textContent`), '04 clip.webm');
  await shotDeck('deck-window-card');
  await js(
    `D().querySelector('.deck-list').dispatchEvent(new (W().PointerEvent)('pointerleave',{pointerType:'mouse'}))`,
  );

  // ---- 收藏列表：标题行右端的按钮打开菜单；「保存当前列表」就地输入名称（默认名），已收藏的列表点击即载入并播放，可就地改名、删除。
  const favBtn = `pq('.deck-listtools [data-id="fav"]')`,
    menuOpen = `!!D().querySelector('.deck-menu:popover-open')`;
  assert.deepEqual(
    await js(
      `[...D().querySelectorAll('.deck-tools .deck-marks [data-id]')].map(b=>b.dataset.id+':'+b.getAttribute('aria-label').replace(/\\d+%/,'N%'))`,
    ),
    ['bookmark:Add bookmark', 'section:Mark range', 'pin:Pinned: controls', 'exit:Exit player mode'],
    'Right end of the button row: the two bookmark buttons, the pin (saying its current mode) and exit',
  );
  await js(`${favBtn}.click()`);
  await wait(() => js(menuOpen), 'favorites menu');
  assert.deepEqual(
    await js(
      `(()=>{const m=pq('.deck-menu'),r=m.getBoundingClientRect();return [pq('.pp-add').getAttribute('aria-label'),pq('.pp-add').textContent,pq('.pp-add').disabled,pq('.pp-empty')?.textContent,r.left>=0&&r.top>=0&&r.right<=W().innerWidth&&r.bottom<=W().innerHeight];})()`,
    ),
    ['Save the current list', '', false, 'No saved lists yet', true],
  );
  // 头部一行三个纯图标按钮：保存（占满剩余宽度、高 36px、主要操作的样式）、空白列表、退出收藏列表（32px 方形）。
  assert.deepEqual(
    await js(
      `[...pq('.pp-top').children].map(b=>{const r=b.getBoundingClientRect();return [b.querySelector('use').getAttribute('href'),b.textContent,Math.round(r.height),b.title===b.getAttribute('aria-label'),b.disabled];})`,
    ),
    [
      ['#i-plus', '', 36, true, false],
      ['#i-blank', '', 32, true, false],
      ['#i-exit', '', 32, true, true],
    ],
    'Three icon buttons in the menu head',
  );
  assert.deepEqual(
    await js(
      `(()=>{const [a,b,l]=[...pq('.pp-top').children].map(x=>x.getBoundingClientRect()),h=pq('.pp-top').getBoundingClientRect();return [Math.round(b.width),Math.round(l.width),Math.round(l.right)===Math.round(h.right),a.width>b.width*3,W().getComputedStyle(pq('.pp-add')).backgroundColor!=='rgba(0, 0, 0, 0)'];})()`,
    ),
    [32, 32, true, true, true],
    'Save fills the rest of the row in the primary style',
  );
  await js(`pq('.pp-add').click()`);
  await wait(() => js(`D().activeElement===pq('.pp-name input')`), 'name input');
  assert.equal(await js(`pq('.pp-name input').value`), 'Alpha and more (2 books)', 'Default name');
  await js(`pq('.pp-name input').value='Mix';pq('.pp-name').requestSubmit()`);
  await wait(() => js(`D().querySelectorAll('.pp-row').length===1`), 'saved');
  await shotDeck('deck-window-menu');
  assert.deepEqual(
    await js(
      `[pq('.pp-row strong').textContent,pq('.pp-row small').textContent,JSON.stringify(mvCtx.media.queue.favorites.list().map(f=>[f.name,f.count]))]`,
    ),
    ['Mix', '4 files', '[["Mix",4]]'],
  );
  // 预设行为一致：保存后停留在这个收藏上（按钮为强调色、提示写明收藏名，菜单里那一项打勾、按下）。
  const favState = () =>
    js(
      `(()=>{const b=${favBtn},r=pq('.pp-row');return [b.classList.contains('on'),b.classList.contains('modified'),b.getAttribute('aria-label'),b.title===b.getAttribute('aria-label'),r?r.classList.contains('on'):null,r?r.querySelector('.pp-apply').getAttribute('aria-pressed'):null,r?r.querySelector('.pp-apply use').getAttribute('href'):null,r?r.querySelector('small').textContent:null,!!pq('.pp-update')];})()`,
    );
  assert.deepEqual(
    await favState(),
    [true, false, 'Saved list: Mix', true, true, 'true', '#i-check', '4 files', false],
    'Saving stays on the new saved list',
  );
  // 列表被改动（移除）：标出「已修改」（按钮带圆点、提示与那一项注明），那一项多一个「用当前列表更新」。
  await js(`rowOf('05 b.wav').querySelector('[data-id="remove"]').click()`);
  await wait(() => js(`rows().length===3&&${favBtn}.classList.contains('modified')`), 'removed: modified');
  const openMenu = async () => {
    if (!(await js(menuOpen))) await js(`${favBtn}.click()`);
    await wait(() => js(menuOpen), 'favorites menu open');
  };
  await openMenu();
  assert.deepEqual(
    await favState(),
    [true, true, 'Saved list: Mix (modified)', true, true, 'true', '#i-check', 'modified · 4 files', true],
    'Changing the list marks it modified',
  );
  await shotDeck('deck-window-menu-modified');
  // 载入：列表换成收藏的内容，从第一项开始播放，菜单收起；不再是「已修改」。
  await js(`pq('.pp-apply').click()`);
  await wait(
    () => js(`track()==='02 song.wav'&&mvCtx.media.queue.playing()&&rows().length===4&&!(${menuOpen})`),
    'loading plays the saved list',
  );
  assert.deepEqual((await favState()).slice(0, 3), [true, false, 'Saved list: Mix'], 'Loaded: not modified');
  // 追加也算改动；「用当前列表更新」把收藏换成当前列表，之后不再是「已修改」。
  await js(`rowOf('05 b.wav').querySelector('[data-id="remove"]').click()`);
  await wait(() => js(`rows().length===3&&${favBtn}.classList.contains('modified')`), 'modified again');
  await openMenu();
  await wait(() => js(`!!pq('.pp-update')`), 'update button');
  assert.equal(await js(`pq('.pp-update').getAttribute('aria-label')`), 'Update with the current list');
  await js(`pq('.pp-update').click()`);
  await wait(() => js(`!pq('.pp-update')`), 'updated');
  assert.deepEqual(
    await favState(),
    [true, false, 'Saved list: Mix', true, true, 'true', '#i-check', '3 files', false],
    'Updated with the current list',
  );
  assert.equal(await js(`JSON.stringify(mvCtx.media.queue.favorites.list().map(f=>[f.name,f.count]))`), '[["Mix",3]]');
  await js(
    `(async()=>{const {books}=await import('./src/core/books.mjs');mvCtx.media.queue.addBook([...books.values()].find(b=>b.title==='Alpha'));})()`,
  );
  await wait(() => js(`rows().length===4&&${favBtn}.classList.contains('modified')`), 'adding a book modifies it');
  // 「退出收藏列表」（「保存当前列表」右侧）：有当前收藏时可用；点击后脱离（按钮不再高亮、菜单里没有打勾项），
  // 播放列表与播放状态原样不动，菜单保持打开；没有当前收藏时置灰。
  await openMenu();
  const leaveBtn = `pq('.pp-top .pp-leave')`,
    listNow = `JSON.stringify([mvCtx.media.queue.items().map(x=>x.page.name),track(),mvCtx.media.queue.playing()])`;
  await wait(() => js(`!!${leaveBtn}&&!${leaveBtn}.disabled`), 'leave enabled');
  assert.deepEqual(
    await js(
      `[${leaveBtn}.getAttribute('aria-label'),${leaveBtn}.querySelector('use').getAttribute('href'),(()=>{const a=pq('.pp-add').getBoundingClientRect(),b=pq('.pp-blank').getBoundingClientRect(),l=${leaveBtn}.getBoundingClientRect();return Math.abs((a.top+a.bottom)/2-(l.top+l.bottom)/2)<1&&b.left>=a.right-0.5&&l.left>=b.right-0.5;})()]`,
    ),
    ['Leave the saved list (keep the current play list)', '#i-exit', true],
    'Right of "Save the current list" and "Blank list"',
  );
  await shotDeck('deck-window-menu-leave');
  const listBefore = await js(listNow);
  await js(`${leaveBtn}.click()`);
  await wait(() => js(`!${favBtn}.classList.contains('on')`), 'left the saved list');
  assert.deepEqual(
    await js(
      `[${menuOpen},mvCtx.media.queue.favorites.current(),!!pq('.pp-row.on,.pp-apply[aria-pressed="true"]'),pq('.pp-row .pp-apply use').getAttribute('href'),${leaveBtn}.disabled,${favBtn}.classList.contains('modified'),${favBtn}.getAttribute('aria-label')]`,
    ),
    [true, null, false, '#i-star', true, false, 'Saved play lists'],
    'Left: nothing ticked, the button is not highlighted, the menu stays open',
  );
  assert.equal(await js(listNow), listBefore, 'The play list and playback are untouched');
  assert.equal(await js('mvCtx.media.queue.favorites.leave()'), false, 'Nothing to leave');
  // 再次载入：停留在它上面（菜单收起）。
  await js(`pq('.pp-apply').click()`);
  await wait(() => js(`${favBtn}.classList.contains('on')&&!(${menuOpen})`), 'loaded again, menu closed');
  // 列表被整体替换（播放不在列表里的别的书）：脱离当前收藏。
  await js(
    `(async()=>{const {books}=await import('./src/core/books.mjs');const b=[...books.values()].find(b=>b.title==='Many');mvCtx.media.queue.play({book:b,page:b.pages[0]});})()`,
  );
  await wait(
    () => js(`mvCtx.media.queue.items().length===300&&!${favBtn}.classList.contains('on')`),
    'replaced: no current saved list',
  );
  await js(`mvCtx.media.queue.playing()&&mvCtx.media.queue.toggle()`);
  assert.deepEqual(
    [await js(`${favBtn}.getAttribute('aria-label')`), await js(`mvCtx.media.queue.favorites.current()`)],
    ['Saved play lists', null],
  );
  // 改名（就地编辑）、删除。
  await js(`${favBtn}.click()`);
  await wait(() => js(menuOpen), 'menu again');
  await js(`pq('.pp-row [aria-label="Rename"]').click()`);
  await wait(() => js(`pq('.pp-name input')?.value==='Mix'`), 'rename in place');
  await js(`pq('.pp-name input').value='Mix 2';pq('.pp-name').requestSubmit()`);
  await wait(() => js(`pq('.pp-row strong')?.textContent==='Mix 2'`), 'renamed');
  assert.equal(await js(`mvCtx.media.queue.favorites.list()[0].name`), 'Mix 2');
  await js(`pq('.pp-row [aria-label="Delete"]').click()`);
  await wait(() => js(`!pq('.pp-row')&&!!pq('.pp-empty')`), 'deleted');
  assert.equal(await js(`mvCtx.media.queue.favorites.list().length`), 0);
  await js(`${favBtn}.click()`);
  await wait(() => js(`!(${menuOpen})`), 'the button closes the menu');

  // ---- 长列表：只渲染可视范围；装好时滚到当前曲目。
  await js(`openBook('Many')`);
  await wait(() => js(`bookTitle.textContent==='Many'`), 'Many');
  await js(`(()=>{const b=mvCtx.current;mvCtx.media.queue.play({book:b,page:b.pages[250]});})()`);
  await wait(() => js(`track()==='m250.wav'`), 'm250');
  // 300 项只渲染可视范围附近的几十行。
  await wait(() => js(`rows().length>0`), 'rows');
  assert.ok((await js('rows().length')) < 50, 'Only the visible rows are rendered');
  // 另装一个容器：装好时滚到当前曲目，滚动时跟着换行。
  await js('view.destroy();box.remove()');
  await js(
    `window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:420px;height:520px;z-index:50';document.body.append(box);window.view=mvCtx.deck.mount(box);`,
  );
  await js('view.ready.then(frame).then(frame)');
  const brow = (name) => `[...box.querySelectorAll('.deck-item')].find(r=>r.item.page.name==='${name}')`;
  const long = await js(
    `(()=>{const l=box.querySelector('.deck-list'),r=${brow('m250.wav')}?.getBoundingClientRect(),b=l.getBoundingClientRect();return {items:mvCtx.media.queue.items().length,rendered:box.querySelectorAll('.deck-item').length,inView:!!r&&r.top>=b.top-1&&r.bottom<=b.bottom+1,mid:!!r&&Math.abs(r.top+r.height/2-b.top-b.height/2)<=16,height:box.querySelector('.deck-rows').offsetHeight};})()`,
  );
  assert.ok(
    long.items === 300 && long.rendered < 50 && long.inView && long.mid && long.height === 300 * 32,
    JSON.stringify(long),
  );
  await shot('deck-panel-long');
  await js(`box.querySelector('.deck-list').scrollTop=0`);
  await wait(() => js(`!!${brow('m000.wav')}&&!${brow('m250.wav')}`), 'rows follow the scroll');
  await js(`view.destroy();box.remove()`);

  // ---- 布局：自上而下：内容区、标题行、操作面板；播放列表在右侧，默认收起。
  await js(`openBook('Alpha')`);
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha again');
  assert.ok(await js(`toPage('04 clip.webm')`));
  await tap('#reader .page[data-name="04 clip.webm"]');
  await wait(() => js(`track()==='04 clip.webm'&&!elOf('04 clip.webm').paused`), 'clip');
  await js(
    `window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:480px;height:480px;z-index:50;outline:1px solid red';document.body.append(box);window.view=mvCtx.deck.mount(box);mvCtx.media.stage.take(view.screen);`,
  );
  await js('view.ready.then(frame).then(frame)');
  const bq = (s) => `box.querySelector('${s}')`;
  const geo = () =>
    js(`(async()=>{await frame();await frame();const R=s=>{const r=box.querySelector(s).getBoundingClientRect();return [r.left-8,r.top-8,r.width,r.height].map(Math.round);};
      const st=s=>getComputedStyle(box.querySelector(s));
      return {stage:R('.deck-stage'),head:R('.deck-head'),line:R('.deck-line'),tools:R('.deck-tools'),dock:R('.deck-bar'),side:R('.deck-side'),
        sideOn:st('.deck-side').visibility==='visible',dockOn:st('.deck-bar').visibility==='visible',sideDocked:st('.deck-side').position!=='absolute'};})()`);
  let g = await geo();
  // 「固定」三段（一个按钮循环切换，按钮写当前段）：默认「底部固定」——功能栏常显在底部（占满宽度），列表收起，内容区在功能栏以上。
  const pinOf = () => js(`${bq('.deck-pin')}.dataset.value`);
  const setPin = async (m) => {
    for (let i = 0; i < 3 && (await pinOf()) !== m; i++) await js(`${bq('.deck-pin')}.click()`);
    assert.equal(await pinOf(), m, 'Pin mode ' + m);
  };
  const pinLook = () =>
    js(
      `[${bq('.deck-pin')}.dataset.value,${bq('.deck-pin')}.getAttribute('aria-label'),${bq('.deck-pin')}.title,${bq('.deck-pin use')}.getAttribute('href'),localStorage.getItem('mv2:deckPin')]`,
    );
  assert.deepEqual(
    [g.dockOn, g.sideOn, g.sideDocked, g.dock[1] + g.dock[3], g.stage[3] === g.dock[1], g.stage[2], g.dock[2]],
    [true, false, false, 480, true, 480, 480],
    'Controls pinned by default, the list folded ' + JSON.stringify(g),
  );
  assert.deepEqual(await pinLook(), ['bar', 'Pinned: controls', 'Pinned: controls', '#i-pin-bar', null]);
  assert.deepEqual(await js(`[...${bq('.deck-tools')}.querySelectorAll('[data-id]')].map(b=>b.dataset.id)`), [
    'prev',
    'next',
    'scope',
    'merge',
    'rate',
    'subs',
    'volume',
    'bookmark',
    'section',
    'pin',
    'exit',
  ]);
  assert.equal(
    await js(`!!${bq('.deck-bar [data-id="locate"]')}||!!${bq('[data-id="list"]')}||!!${bq('[data-id="dock"]')}`),
    false,
  );
  const move = (x, y) => cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8 + x, y: 8 + y });
  // 三行共用同一个左右内边距：播放键与左边对齐；时间、「收藏列表」、「退出播放器模式」与右边对齐；文件名在行的正中；按钮行的中组（含音量）在行内居中；
  // 标题行的按钮比按钮行的小一号，离上缘都是内边距；按钮行的「固定」「退出播放器模式」与播放键同一规格；音量与按钮行的按钮同一规格，紧挨在合并进度条按钮右边。
  const align = () =>
    js(`(()=>{const R=s=>box.querySelector(s).getBoundingClientRect(),d=R('.deck-bar'),h=R('.deck-head'),n=R('.deck-name .name-btn'),p=R('.deck-pin'),ex=R('.deck-tools [data-id="exit"]'),bk=R('.deck-tools [data-id="bookmark"]'),pl=R('.deck-play'),pv=R('.deck-tools [data-id="prev"]'),fv=R('.deck-listtools [data-id="fav"]'),fl=R('.deck-listtools [data-id="filter"]'),sf=R('.deck-listtools [data-id="sortFiles"]'),tm=R('.deck-time'),sc=R('.deck-tools [data-id="subs"]');
      const vb=R('.deck-vol');
      const r=Math.round;return {left:[r(pl.left-d.left)],right:[d.right-tm.right,d.right-fv.right,d.right-ex.right].map(r),favTop:r(fv.top-d.top),fav:[r(fv.width),r(fv.height)],btn:[r(pl.width),r(pv.width),r(p.width),r(ex.width)],
        nameMid:Math.abs((n.left+n.right)/2-(h.left+h.right)/2)<1.5,gapRight:r(fv.left-sf.right),groups:bk.left-vb.right>8,bottom:r(d.bottom-ex.bottom),
        midCentred:Math.abs((pv.left+vb.right)/2-(d.left+d.right)/2)<1.5,vol:[r(vb.width),r(vb.height),r(vb.left-sc.right),r(vb.top-sc.top)]};})()`);
  let a = await align();
  assert.deepEqual(
    a,
    {
      left: [8],
      right: [8, 8, 8],
      favTop: 8,
      fav: [24, 24],
      btn: [32, 32, 32, 32],
      nameMid: true,
      gapRight: 2,
      groups: true,
      bottom: 8,
      midCentred: false, // 默认 480px 宽放不下居中的排法（中组 7 个、右组 4 个约 540px），改为从左排起
      vol: [32, 32, 2, 0],
    },
    'One padding for the three rows',
  );
  await shot('deck-panel-pin-bar');
  // 功能栏的高度范围内靠近右缘不弹出列表（功能栏最右的按钮点得到）；在上部靠近右缘才弹出，只盖住功能栏以上的部分。
  await move(470, 470);
  await delay(500);
  g = await geo();
  assert.deepEqual([g.dockOn, g.sideOn], [true, false], 'The right edge next to the controls does not open the list');
  await move(470, 200);
  await wait(async () => (await geo()).sideOn, 'the list floats out at the right edge');
  g = await geo();
  assert.deepEqual(
    [g.stage[2], g.side[0] + g.side[2], g.side[2], g.side[1], g.side[3], g.sideDocked, g.dockOn],
    [480, 480, 220, 0, g.stage[3], false, true],
    'The list floats over the content above the pinned controls ' + JSON.stringify(g),
  );
  // 「已完全显示」（.revealed）在淡入结束之后才成立。
  await wait(() => js(`${bq('.deck-side')}.classList.contains('revealed')`), 'revealed after the fade');
  await shot('deck-panel-list-peek');
  // 列表已浮出时，指针在列表上移动不收起。
  await move(360, 300);
  await delay(500);
  assert.ok((await geo()).sideOn, 'Stays while the pointer is on it');
  await move(100, 200);
  await wait(async () => !(await geo()).sideOn, 'folds away when the pointer leaves');
  assert.equal(await js(`${bq('.deck-side')}.classList.contains('revealed')`), false, 'Not revealed once it folds');
  // 「底部和播放列表固定」：功能栏横向占满面板底部，列表停靠在右侧、只占功能栏以上的高度（内容区在它左边）；状态记住。普通容器里不调整窗口大小。
  await js(
    `window.__resized=0;window.resizeBy=(()=>{const f=window.resizeBy;return (...a)=>{__resized++;return f.apply(window,a);};})()`,
  );
  await js(`${bq('.deck-pin')}.click()`);
  await wait(async () => (await geo()).sideDocked, 'both pinned');
  g = await geo();
  assert.deepEqual(
    [
      g.sideOn,
      g.dockOn,
      g.side[2],
      g.side[0] + g.side[2],
      g.side[3] === g.stage[3] && g.side[1] === 0,
      g.stage[2] + g.side[2],
      g.dock[2],
      g.head[1] === g.stage[3],
      g.line[1] === g.head[1] + g.head[3],
      g.tools[1] === g.line[1] + g.line[3],
      g.dock[1] + g.dock[3],
    ],
    [true, true, 220, 480, true, 480, 480, true, true, true, 480],
    'Both pinned: the controls across the bottom, the list docked on the right above them ' + JSON.stringify(g),
  );
  assert.deepEqual(await pinLook(), [
    'all',
    'Pinned: controls and play list',
    'Pinned: controls and play list',
    '#i-pin-all',
    '"all"',
  ]);
  assert.deepEqual(
    await js(`[__resized,${bq('.deck-side')}.classList.contains('revealed')]`),
    [0, true],
    'No window resizing in a plain container; docked counts as revealed',
  );
  a = await align();
  assert.deepEqual(
    [a.left, a.right, a.favTop, a.nameMid, a.midCentred],
    [[8], [8, 8, 8], 8, true, false],
    'Pinned rows line up too',
  );
  // 放得下时（约 600px 以上）中组在行内居中。
  await js(`box.style.width='620px'`);
  await wait(async () => (await align()).midCentred, 'the middle group centred when wide enough');
  await js(`box.style.width='480px'`);
  await wait(async () => !(await align()).midCentred, 'back to 480px');
  await shot('deck-panel-pinned');
  // 「全部隐藏」：两者都收起，内容区占满；指针在功能栏上时功能栏保持浮出，移开淡出。
  await move(100, 100);
  await js(`${bq('.deck-pin')}.click()`);
  await move(100, 110);
  await wait(async () => !(await geo()).dockOn, 'all hidden: the controls fade out');
  g = await geo();
  assert.deepEqual(
    [g.stage[3], g.stage[2], g.sideOn, (await pinLook()).join()],
    [480, 480, false, 'none,All hidden,All hidden,#i-pin-none,"none"'],
    'The content fills the panel',
  );
  // 指针移到下部：功能栏浮出（停留后淡入）。
  await move(100, 470);
  await wait(async () => (await geo()).dockOn, 'up again');
  g = await geo();
  assert.deepEqual([g.dock[1] + g.dock[3], g.dock[1] > g.stage[1], g.stage[3]], [480, true, 480], 'Over the content');
  assert.equal(
    await js(`getComputedStyle(box.querySelector('.deck')).getPropertyValue('--dock-h')`),
    g.dock[3] + 'px',
    'Subtitles make room for the floating controls',
  );
  await shot('deck-panel-dock-peek');
  await move(100, 420);
  await delay(100);
  assert.ok((await geo()).dockOn, 'Stays while the pointer is on it');
  await move(100, 100);
  await wait(async () => !(await geo()).dockOn, 'fades out when the pointer leaves');
  // 快速划过不弹出（停留延迟）。
  await move(100, 470);
  await move(100, 100);
  await delay(300);
  assert.equal((await geo()).dockOn, false, 'Passing over quickly does not pop it up');
  // 右缘浮出的列表在「全部隐藏」时占满面板的高度。
  await move(470, 200);
  await wait(async () => (await geo()).sideOn, 'the list floats out over the whole panel');
  g = await geo();
  assert.deepEqual([g.side[1], g.side[3], g.sideDocked], [0, 480, false]);
  await move(100, 200);
  await wait(async () => !(await geo()).sideOn, 'and folds away');
  await move(100, 470);
  await wait(async () => (await geo()).dockOn, 'up once more');
  // 再按一次回到「底部固定」（循环）。
  await js(`${bq('.deck-pin')}.click()`);
  g = await geo();
  assert.deepEqual(
    [g.dockOn, g.dock[1] === g.stage[3], g.sideDocked, await pinOf()],
    [true, true, false, 'bar'],
    'Back to the first mode',
  );

  // ---- 内容区上横向拖动即快进 / 快退当前曲目（与阅读界面同一套换算），提示显示在面板自己的浮层里。
  await js(`(()=>{const q=mvCtx.media.queue;q.play(q.items().find(i=>i.page.name==='04 clip.webm'));})()`);
  await wait(() => js(`track()==='04 clip.webm'&&mvCtx.media.queue.playing()`), 'the clip is the track');
  await js(`mvCtx.media.queue.toggle()`);
  await wait(() => js(`elOf('04 clip.webm').paused`), 'paused');
  await js(`elOf('04 clip.webm').currentTime=1`);
  await wait(() => js(`Math.abs(elOf('04 clip.webm').currentTime-1)<0.05`), 'at 1 s');
  await cdp('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    button: 'left',
    buttons: 1,
    clickCount: 1,
    x: 8 + 100,
    y: 8 + 150,
  });
  for (let x = 100; x <= 180; x += 20)
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: 8 + x, y: 8 + 151 });
  await wait(() => js(`!${bq('.deck-stage>.mv-hud')}.hidden`), 'hint in the panel');
  assert.deepEqual(
    await js(`[${bq('.deck-stage>.mv-hud')}.textContent,document.querySelector('body>.mv-hud').hidden]`),
    ['0:03', true],
    'The hint shows in the panel, not in the reading view',
  );
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    button: 'left',
    buttons: 0,
    clickCount: 1,
    x: 8 + 180,
    y: 8 + 151,
  });
  await wait(() => js(`Math.abs(elOf('04 clip.webm').currentTime-3)<0.3`), 'dragging seeks');
  assert.equal(await js(`elOf('04 clip.webm').paused`), true, 'Dragging does not count as a click');
  // 回到开头再继续播放：短片不会在后面的步骤里播完、接续到下一项。
  await js(`elOf('04 clip.webm').currentTime=0`);
  await js(`mvCtx.media.queue.toggle()`);

  // ---- 不溢出：各种尺寸（固定 / 不固定的列表）；很窄时固定的列表也不停靠，很矮时依次收起按钮行、标题行。
  // 弹出层（popover，在 top layer、按窗口夹住位置，ui/hoverpop.mjs）不算在内。
  const fit = (w, h) =>
    js(`(async()=>{box.style.width='${w}px';box.style.height='${h}px';await frame();await frame();const b=box.getBoundingClientRect(),out=[];
      for(const el of box.querySelectorAll('*')){const r=el.getBoundingClientRect();if(!r.width&&!r.height)continue;if(el.closest('.deck-rows')&&!el.closest('.deck-list'))continue;if(el.closest('[popover]'))continue;
        const clip=el.closest('.deck-list');const c=clip&&el!==clip?clip.getBoundingClientRect():b;
        if(r.left<c.left-0.5||r.right>c.right+0.5||(!clip||el===clip)&&(r.top<c.top-0.5||r.bottom>c.bottom+0.5))out.push(el.className.baseVal??el.className);}
      const st=s=>getComputedStyle(box.querySelector(s));
      return {out:[...new Set(out)],docked:st('.deck-side').position!=='absolute',tools:st('.deck-tools').display!=='none',head:st('.deck-head').display!=='none'};})()`);
  for (const mode of ['none', 'bar', 'all']) {
    await setPin(mode);
    for (const [w, h] of [
      [480, 480],
      [420, 300],
      [300, 240],
      [240, 160],
      [200, 120],
      [160, 90],
      [600, 900],
    ]) {
      const f = await fit(w, h);
      assert.deepEqual(f.out, [], 'Nothing sticks out at ' + w + '×' + h + ' (' + mode + ')');
      assert.equal(f.docked, mode === 'all' && w >= 420, 'Docked list at ' + w + ' (' + mode + ')');
      assert.deepEqual([f.tools, f.head], [h > 200, h > 140], 'Rows fold away at ' + w + '×' + h);
    }
  }
  await shot('deck-panel-600x900');
  // ---- 列表宽度：拖动左边缘的手柄调节（停靠与浮出共用一个宽度，记住）；停靠时拖不到让内容区少于最小宽度（不会因此变成浮出）；
  // 聚焦手柄后 ← → 每次 16px。
  await js(`box.style.width='480px';box.style.height='480px'`);
  await js('frame().then(frame)');
  g = await geo();
  assert.deepEqual([g.sideDocked, g.side[2]], [true, 220], 'Docked at the default width');
  const gripAt = () =>
    js(
      `(()=>{const r=${bq('.deck-grip')}.getBoundingClientRect(),s=${bq('.deck-side')}.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2,s.right];})()`,
    );
  const dragGrip = async (toX) => {
    const [x, y] = await gripAt();
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, x, y });
    for (const f of [0.3, 0.7, 1])
      await cdp('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        button: 'left',
        buttons: 1,
        x: x + (toX - x) * f,
        y,
      });
    await cdp('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      button: 'left',
      buttons: 0,
      clickCount: 1,
      x: toX,
      y,
    });
  };
  let [gx, , sideRight] = await gripAt();
  assert.deepEqual(
    await js(
      `[${bq('.deck-grip')}.getAttribute('role'),getComputedStyle(${bq('.deck-grip')}).cursor,${bq('.deck-grip')}.getAttribute('aria-label')]`,
    ),
    ['separator', 'col-resize', 'Play list width'],
  );
  await dragGrip(sideRight - 260);
  g = await geo();
  assert.deepEqual(
    [g.side[2], g.stage[2], g.dock[2], g.sideDocked, await js(`localStorage.getItem('mv2:deckSide')`)],
    [260, 220, 480, true, '260'],
    'Dragging the edge widens the docked list, the content gives way ' + JSON.stringify(g),
  );
  [gx, , sideRight] = await gripAt();
  await dragGrip(gx - 150);
  g = await geo();
  assert.deepEqual([g.side[2], g.stage[2], g.sideDocked], [280, 200, true], 'Docked: the content keeps its minimum');
  await shot('deck-panel-wide-list');
  await js(
    `${bq('.deck-grip')}.focus();${bq('.deck-grip')}.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))`,
  );
  g = await geo();
  assert.deepEqual(
    [g.side[2], await js(`localStorage.getItem('mv2:deckSide')`)],
    [264, '280'],
    '→ narrows it by 16px; only saved once the key is released',
  );
  await js(`${bq('.deck-grip')}.dispatchEvent(new KeyboardEvent('keyup',{key:'ArrowRight',bubbles:true}))`);
  assert.equal(await js(`localStorage.getItem('mv2:deckSide')`), '264', 'Saved on key up');
  // 浮出时用同一个宽度。
  await js(`${bq('.deck-grip')}.blur();${bq('.deck-pin')}.click()`);
  await move(470, 200);
  await wait(async () => (await geo()).sideOn, 'the list floats out');
  g = await geo();
  assert.deepEqual([g.sideDocked, g.side[2], g.stage[2]], [false, 264, 480], 'The floating list has the same width');
  await move(100, 200);
  await wait(async () => !(await geo()).sideOn, 'folds away');
  await setPin('all');
  await wait(async () => (await geo()).sideDocked, 'pinned again');
  [gx, , sideRight] = await gripAt();
  await dragGrip(sideRight - 220);
  assert.deepEqual([(await geo()).side[2], await js(`localStorage.getItem('mv2:deckSide')`)], [220, '220']);
  await setPin('none');
  await js(`view.destroy();box.remove()`);
  assert.equal(
    await js(`!!node('04 clip.webm').querySelector(':scope>video')`),
    true,
    'Unmounting brings the picture back',
  );

  // ---- 应用窗口里（mount 的 resize 选项为真）切换「固定」：在点击里调用 window.resizeBy 使画面大小不变（core/deck.mjs pinResize：功能栏固定 / 浮出时高度加减功能栏高），
  // 等窗口的 resize（或超时）再切换布局；被拒绝时照常切换、不报错。无头标签页里窗口大小不受控，这里用替身只断言调用与退回路径。现在处于「全部隐藏」。
  await js(
    `window.__rz=[];window.resizeBy=(dw,dh)=>{__rz.push([dw,dh,pq('.deck-bar').offsetHeight]);setTimeout(()=>window.dispatchEvent(new Event('resize')),0);};window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:480px;height:480px;z-index:50';document.body.append(box);window.view=mvCtx.deck.mount(box, {resize:true});`,
  );
  await js('frame().then(frame)');
  const isPinned = (dock, list) =>
    js(`pq('.deck').classList.contains('pinned')===${dock}&&pq('.deck').classList.contains('list-pinned')===${list}`);
  assert.ok(await isPinned(false, false), 'All hidden');
  await js(`pq('.deck-pin').click()`);
  await wait(() => isPinned(true, false), 'controls pinned after the window resized');
  const rz = await js('__rz');
  assert.equal(rz.length, 1, 'resizeBy once');
  assert.deepEqual(rz[0].slice(0, 2), [0, rz[0][2]], 'Grows by the controls');
  await js(`window.resizeBy=()=>{throw new DOMException('no','NotAllowedError');}`);
  await js(`pq('.deck-pin').click()`);
  await wait(() => isPinned(true, true), 'both pinned without resizing');
  await js(`delete window.resizeBy;view.destroy();box.remove()`);

  // ---- 书架：含视频、音频的书的卡片上直接有「添加到播放列表」：追加整本书（不替换、不播放），提示追加了多少项（都已在列表里时也提示）。
  await addBook('Pics', `await mvMedia.write(d,'01.svg',svg(600,900,'#456'));`, '#bar [data-act="folder"]');
  await wait(() => js(`bookTitle.textContent==='Pics'`), 'Pics');
  await js(`openBook('Alpha')`);
  await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha for the shelf');
  assert.ok(await js(`toPage('02 song.wav')`));
  await tap('#reader .page[data-name="02 song.wav"] .mv-head');
  await wait(() => js(`track()==='02 song.wav'`), 'song for the shelf');
  await js('reader.focus()');
  await key('b', 'KeyB', 66);
  await wait(() => js('shelf.open'), 'shelf');
  await js(
    `window.cardOf=t=>[...document.querySelectorAll('#books .book')].find(c=>c.querySelector('.pick')?.getAttribute('aria-label')===t)`,
  );
  const cardOf = (t) => `cardOf('${t}')`;
  await wait(() => js(`!!${cardOf('Beta')}&&!!${cardOf('Pics')}`), 'cards');
  await delay(400); // 打开书架时的滚动停下后，悬停才生效
  // 「添加到播放列表」在卡片「更多」菜单里（卡片上只有 TR 的五个按钮）；只有含视频或音频的书才有。
  assert.deepEqual(
    await js(
      `['Alpha','Beta','Many','Pics'].map(t=>__hover(cardOf(t))).map(c=>{const m=c.querySelector('.actions .more');m.click();return !!cardMenu.querySelector('[role=menuitem] use[href="#i-list-plus"]')})`,
    ),
    [true, true, true, false],
    'Only books with video or audio',
  );
  assert.deepEqual(
    await js(
      `(()=>{const c=__hover(cardOf('Beta')),n=c.querySelector('.actions').children.length;c.querySelector('.actions .more').click();const it=[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.querySelector('use[href="#i-list-plus"]'));return [it.textContent,n]})()`,
    ),
    ['Add to the play list', 5],
    'A menu item; the card keeps its five buttons',
  );
  const before = await js(`mvCtx.media.queue.items().map(i=>i.page.name).join()`);
  const addBeta = `(()=>{__hover(cardOf('Beta')).querySelector('.actions .more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.querySelector('use[href="#i-list-plus"]')).click()})()`;
  await js(addBeta);
  await wait(() => js(`notice.textContent==='Added 1 files to the play list'`), 'added');
  assert.deepEqual(
    await js(`[mvCtx.media.queue.items().map(i=>i.page.name).join(),track(),shelf.open]`),
    [before + ',02 tune.wav', '02 song.wav', true],
    'Appended; nothing else changes',
  );
  await js(addBeta);
  await wait(() => js(`notice.textContent==='Already in the play list'`), 'already there');
  await key('Escape', 'Escape', 27);
  await wait(() => js('!shelf.open'), 'shelf closed');

  t.pass(
    'player panel in a container: the title row (the pin and exit buttons; Esc and Z exit), the empty hint, the picture and name in the panel, playback speed and subtitles buttons, list play / locate / remove (the last one stops), no stop or shuffle, scope / filters with the filter pop, no fold mode button, keys in the panel, the volume button (the same component as on the control bar: wheel, mute, panel, hints in the panel), no context menu, bookmark marks (icon only, in place of the type icon), book headings, dimmed filtered rows, file card with a thumbnail, saved lists (save with the default name, stay on it, modified, update, leave keeping the list, detach on replacing, load, rename, delete), virtual list, layout (title row, buttons centred when wide enough; three pin modes on a cycle button: controls pinned by default with the list floating above them, both pinned with the list docked above the controls, all floating), resizing the app window when pinning, sideways drag seeking in the panel, nothing sticks out at any size, list width by dragging its edge, the add-to-list item in the shelf card menu',
  );
} finally {
  await t.close();
}
