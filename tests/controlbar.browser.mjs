// 总控栏（骨架与控制行）与单个文件的播放面板，以及 ctx.transport：两行骨架与恒定高度、控制行的排布与窄窗口时的收起、位置稳定、禁用规则、
// 速率小面板、偏好的持久化与跨窗口同步、空格与运行状态、面板的状态样式与字幕容器（文件行与媒体功能面板见 filebar / mediapanel 的测试）。
// 独立临时配置 + OPFS 测试数据；视频、音频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
const t = await openBrowser({ name: 'controlbar', autoplay: true, media: true, lang: 'en-US', open: false });
const { cdp, js, wait, delay, shot, move, click, tap } = t;
try {
  const key = async (key, code, vk, opts = {}) => {
    const text = key.length === 1 ? key : undefined;
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text, ...opts });
    if (!opts.hold) await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  };
  const up = (key, code, vk) => cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  const center = async (sel) =>
    js(
      `(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );
  const wide = () =>
    cdp('Emulation.setDeviceMetricsOverride', { width: 800, height: 900, deviceScaleFactor: 1, mobile: false });
  await wide();
  // 记录每次给媒体元素挂源（探测）的是哪一页：验证「播不了的文件不重复探测」「只有可见的媒体持有源」。
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `
    window.srcLog=[];const d=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
    Object.defineProperty(HTMLMediaElement.prototype,'src',{get(){return d.get.call(this);},set(v){window.srcLog.push(this.closest('.page')?.dataset.name);d.set.call(this,v);},configurable:true});`,
  });
  await cdp('Page.navigate', { url: t.origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  const helpers = `window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.el=name=>node(name)?.querySelector('video,audio');
    // 把某页滚到视窗中央（尺寸读到后会重排，重复到稳定为止）。
    window.toPage=async name=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
      const want=n.offsetTop+n.offsetHeight/2-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight/2-reader.clientHeight/2-want)<1)return true;}
      reader.scrollTop=want;await frame();}return false;};`;
  await js(helpers);
  // 一本混排的书：图片、三段音频（并排检查状态是否一眼可辨）、一段视频；另有只有图片的书、子文件夹里有音频的书（文件名只显示最末一段）。
  await js(`(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Deck',{create:true});
    const svg=(w,h,c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});
    await mvMedia.write(dir,'01.svg',svg(600,900,'teal'));
    for(const n of ['02 a.wav','03 b.wav','04 c.wav'])await mvMedia.write(dir,n,mvMedia.wav({seconds:6}));
    await mvMedia.write(dir,'05 clip.webm',await mvMedia.webm({seconds:1.5,width:320,height:180}));
    await mvMedia.write(dir,'06.svg',svg(600,900,'purple'));
    const nest=await (await root.getDirectoryHandle('Nest',{create:true})).getDirectoryHandle('x',{create:true});await mvMedia.write(nest,'07 deep.wav',mvMedia.wav({seconds:3}));await mvMedia.write(await (await root.getDirectoryHandle('Nest')).getDirectoryHandle('y',{create:true}),'08.svg',svg(600,900,'#543'));
    const pics=await root.getDirectoryHandle('Pics',{create:true});for(let i=0;i<4;i++)await mvMedia.write(pics,i+'.svg',svg(600,900,'#345'));
    await mvMedia.write(await root.getDirectoryHandle('Tunes',{create:true}),'t.wav',mvMedia.wav({seconds:2}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js(`bookTitle.textContent==='Deck'`), 'book');
  await js('reader.focus()');
  // 滚动停稳后的自动播放由 media.browser.mjs 覆盖，这里关掉，结果才确定。
  await js(`localStorage.setItem('mv2:autoplay','false')`);
  const H = () => js('innerHeight'),
    W = () => js('innerWidth');
  const wheel = async (sel, deltaY) => {
    const [x, y] = await center(sel);
    await move(x, y);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
  };
  const openBar = async () => {
    if (await js('!controlbar.hidden&&!controlbar.classList.contains("leaving")')) return;
    await move((await W()) / 2, (await H()) / 2);
    await move((await W()) / 2, (await H()) - 3);
    await wait(() => js('!controlbar.hidden'), 'control bar');
    await delay(250); // 等弹出动画结束
  };
  const closeBar = async () => {
    await move((await W()) / 2, 200);
    await wait(() => js('controlbar.hidden'), 'control bar hidden');
  };
  const B = (id) => `document.querySelector('#controlbar [data-id="${id}"]')`;
  const pop = (id) => `document.querySelector('.dial-pop[data-for="${id}"]')`;
  const isOpen = (id) => js(`${pop(id)}.matches(':popover-open')`);
  const pressed = (id) => js(`${B(id)}.getAttribute('aria-pressed')`);
  const disabled = (ids) =>
    js(`${JSON.stringify(ids)}.filter(id=>document.querySelector('#controlbar [data-id="'+id+'"]').disabled)`);
  const label = (id) => js(`${B(id)}.title`);
  // 栏里每个可见控件与分隔线的位置和尺寸（不含弹出层里的）。
  const rects = () =>
    js(
      `JSON.stringify([...controlbar.querySelectorAll('.cb-btn,.cb-sep')].filter(e=>!e.closest('.cb-pop')&&!e.closest('#filebar')&&!e.hidden).map(e=>{const r=e.getBoundingClientRect();return [e.dataset.id||e.className,Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)].join(' ');}))`,
    );
  const playing = () =>
    js(`[...reader.querySelectorAll('video,audio')].filter(m=>!m.paused).map(m=>m.closest('.page').dataset.name)`);
  // 居中，或已到书首 / 书尾无法再居中（影音模式下图片被折叠，内容变短，见 reader/fold.mjs）。
  const centred = (name) =>
    js(
      `(()=>{const n=node(${JSON.stringify(name)});if(!n)return false;const d=n.offsetTop+n.offsetHeight/2-reader.scrollTop-reader.clientHeight/2;return Math.abs(d)<2||(d<0&&reader.scrollTop<1)||(d>0&&reader.scrollTop>=reader.scrollHeight-reader.clientHeight-1);})()`,
    );
  const text = (id) => js(`${B(id)}.textContent`);

  // ---- 布局。总控栏固定两行（文件行 + 控制行，各 44px），总高 BAR_H，阅读区底部居中、离底边 --bar-gap；控制行：最左是圆形的「自动滚动」，其余按钮靠右，中间留空。
  // 总控栏下面不再有状态文字行（书名与进度在顶部名称区，当前媒体的文件名与时间在文件行）。
  await js(
    `window.cbEvents=[];import('./src/core/events.mjs').then(m=>{(m.listeners.controlbar??=[]).push(v=>cbEvents.push(v));return true;})`,
  );
  assert.ok(await js(`toPage('03 b.wav')`));
  await wait(() => js(`el('03 b.wav')?.readyState>=1&&el('02 a.wav')?.readyState>=1`), 'audio loaded');
  await openBar();
  assert.deepEqual(await js('cbEvents'), [true], "Showing dispatches 'controlbar' (true)");
  const BAR_H = 108;
  const geo = () =>
    js(`(()=>{const b=controlbar.getBoundingClientRect(),f=filebar.getBoundingClientRect(),r=controlbar.querySelector('.cb-row').getBoundingClientRect(),p=document.querySelector('#controlbar [data-id="play"]').getBoundingClientRect(),R=reader.getBoundingClientRect(),
      tl=controlbar.querySelector('.cb-tools').getBoundingClientRect(),pin=document.querySelector('#controlbar [data-id="pin"]').getBoundingClientRect();
    return {h:b.height,fileH:f.height,rowH:r.height,fileAbove:f.bottom<=r.top,sameWidth:Math.abs(f.width-r.width)<=1,bottom:Math.round(innerHeight-b.bottom),centre:Math.abs(b.left+b.width/2-(R.left+R.width/2)),
      playLeft:Math.round(p.left-r.left),playSize:[Math.round(p.width),Math.round(p.height)],playRound:getComputedStyle(document.querySelector('#controlbar [data-id="play"]')).borderRadius,pinRight:Math.round(r.right-pin.right),toolsRight:Math.round(r.right-tl.right),
      fits:controlbar.scrollWidth<=controlbar.clientWidth&&controlbar.scrollHeight<=controlbar.clientHeight+0.5&&controlbar.querySelector('.cb-row').scrollWidth<=controlbar.querySelector('.cb-row').clientWidth,
      inside:[...controlbar.querySelectorAll('.cb-row .cb-btn,.cb-row .cb-sep')].filter(e=>!e.closest('.cb-pop')&&!e.hidden).every(e=>{const q=e.getBoundingClientRect();return q.left>=b.left-.5&&q.right<=b.right+.5&&q.top>=b.top-.5&&q.bottom<=b.bottom+.5;})};})()`);
  const g0 = await geo();
  assert.equal(g0.h, BAR_H, 'Two rows, 108px high: ' + JSON.stringify(g0));
  assert.deepEqual([g0.fileH, g0.rowH], [44, 44], 'Both rows are 44px');
  assert.ok(g0.fileAbove && g0.sameWidth, 'The file row above the control row, same width: ' + JSON.stringify(g0));
  assert.ok(g0.bottom === 12 && g0.centre <= 1 && g0.fits && g0.inside, JSON.stringify(g0));
  assert.deepEqual(
    [g0.playSize, g0.playRound, g0.playLeft <= 1, g0.pinRight <= 1],
    [[40, 40], '50%', true, true],
    'The round auto-scroll button at the far left, pin at the far right',
  );
  assert.equal(
    await js(`document.querySelector('#controlbar [data-id="play"]').matches('.cb-round.run')`),
    true,
    'Round primary button',
  );
  const ids = () =>
    js(
      `[...controlbar.querySelector('.cb-row').children].flatMap(e=>e.matches('.cb-tools')?[...e.children]:[e]).filter(e=>!e.matches('.cb-pop')&&!e.hidden).map(e=>e.dataset.id||(e.matches('.cb-sep')?'|':e.className))`,
    );
  assert.deepEqual(
    await ids(),
    [
      'play',
      'scrollRate',
      'mode',
      'sections',
      'single',
      'loop',
      '|',
      'prevBook',
      'toStart',
      'toEnd',
      'nextBook',
      '|',
      'pin',
    ],
    'Auto-scroll at the left; scroll speed, scroll mode, fold mode, single file, loop | previous, start, end, next | pin; no ⋯ while everything fits',
  );
  // 中间留空：自动滚动与右边的按钮之间有一大段空白。
  assert.ok(
    await js(
      `(()=>{const p=document.querySelector('#controlbar [data-id="play"]').getBoundingClientRect(),s=document.querySelector('#controlbar [data-id="scrollRate"]').getBoundingClientRect();return s.left-p.right>100;})()`,
    ),
    'Empty space in the middle',
  );
  // 自动滚动叫「自动滚动」，图标表达自动滚动；运行中换成暂停图标（见下）。
  assert.deepEqual(
    [await js(`${B('play')}.querySelector('use').getAttribute('href')`), await label('play')],
    ['#i-autoscroll', 'Auto-scroll'],
  );
  assert.equal(
    await js('controlbar.querySelectorAll(".cb-info,.cb-pos,.cb-now,.cb-modes").length'),
    0,
    'No status lines',
  );
  assert.equal(await js(`${B('mode')}.dataset.value`), 'mixed', 'Mixed by default');
  assert.equal(
    await js(
      `[...controlbar.querySelectorAll('.cb-btn')].filter(b=>!b.closest('.cb-pop')).every(b=>!b.textContent.trim()||b.matches('.cb-rate'))`,
    ),
    true,
    'Icons only, except the rate number',
  );
  // 速率按钮与其他图标按钮同宽，只显示一位小数（不带「×」，提示里带）。
  assert.deepEqual(
    await js(
      `['scrollRate','mode','sections','single','loop','prevBook','toStart','toEnd','nextBook','pin'].map(id=>Math.round(document.querySelector('#controlbar [data-id="'+id+'"]').getBoundingClientRect().width))`,
    ),
    Array(10).fill(36),
    'Every button 36px wide, the rate button too',
  );
  assert.deepEqual([await text('scrollRate'), await label('scrollRate')], ['1.0', 'Scroll speed 1.0×']);
  assert.equal(
    await js(
      `[...controlbar.querySelectorAll('.cb-btn')].every(b=>b.getAttribute('aria-label')&&(b.matches('.cb-book')?!b.hasAttribute('title'):b.title))`,
    ),
    true,
    'Every button has a tooltip and a name; previous / next book have a name only (their tip is the book card)',
  );
  // 文件行的容器：始终占位（44px），在控制行上方、同宽（内容见 filebar.browser.mjs / mediapanel.browser.mjs）。
  assert.equal(
    await js('filebar.parentElement===controlbar&&filebar.nextElementSibling===controlbar.querySelector(".cb-row")'),
    true,
  );
  await shot('controlbar-800');
  await closeBar();
  assert.deepEqual(await js('cbEvents'), [true, false], "Hiding dispatches 'controlbar' (false)");
  assert.equal(await js('controlbar.contains(filebar)'), true, 'The file bar row hides with the control bar');
  await openBar();

  // ---- 滚动模式：轮换按钮（ui/cycle.mjs）。栏上一个按钮显示当前模式的图标，图标始终是强调色、不用 aria-pressed，提示「滚动模式：混合」；
  // 点击按漫画 → 混合 → 影音轮换；悬停在正上方弹出三个并列的图标（当前的按下），点一个直接切换、不收起；方向键左右逐个切换
  // （两端相接，键盘焦点留在按钮上，不滚动正文、不传到全局按键）。
  {
    const mb = B('mode'),
      mp = `document.querySelector('.cycle-pop[data-for="mode"]')`,
      open = () => js(`${mp}.matches(':popover-open')`);
    const look = () =>
      js(
        `[${mb}.dataset.value,${mb}.querySelector('use').getAttribute('href'),${mb}.title,${mb}.getAttribute('aria-label'),${mb}.hasAttribute('aria-pressed')]`,
      );
    assert.deepEqual(await look(), ['mixed', '#i-mode-mixed', 'Scroll mode: Mixed', 'Scroll mode: Mixed', false]);
    assert.equal(
      await js(`getComputedStyle(${mb}).color`),
      'rgb(255, 122, 89)',
      'The icon is always the accent colour',
    );
    assert.equal(await js(`${mb}.textContent.trim()`), '', 'Icon only');
    const r0 = await js(`JSON.stringify(${mb}.getBoundingClientRect())`);
    await tap('#controlbar [data-id="mode"]');
    assert.deepEqual(
      await look(),
      ['media', '#i-mode-media', 'Scroll mode: Media', 'Scroll mode: Media', false],
      'Click: next',
    );
    await wait(open, 'the states pop up on hover');
    const p = await js(
      `(()=>{const b=${mb}.getBoundingClientRect(),p=${mp}.getBoundingClientRect();return {above:p.bottom<=b.top,centred:Math.abs(p.left+p.width/2-(b.left+b.width/2))<2,
        items:[...${mp}.querySelectorAll('button')].map(i=>[i.dataset.id,i.getAttribute('aria-pressed'),i.title,!!i.querySelector('svg')&&!i.textContent.trim()])};})()`,
    );
    assert.deepEqual(
      p,
      {
        above: true,
        centred: true,
        items: [
          ['mode-comic', 'false', 'Scroll mode: Comic', true],
          ['mode-mixed', 'false', 'Scroll mode: Mixed', true],
          ['mode-media', 'true', 'Scroll mode: Media', true],
        ],
      },
      'All three states side by side right above, the current one pressed',
    );
    await shot('controlbar-mode');
    await tap('#controlbar [data-id="mode-comic"]');
    assert.equal(await js('mvCtx.transport.mode'), 'comic', 'Pick one directly');
    assert.equal(await open(), true, 'Picking does not close the pop-up');
    assert.equal(await js(`${B('mode-comic')}.getAttribute('aria-pressed')`), 'true');
    assert.equal((await look())[1], '#i-mode-comic');
    await js(`${mb}.click()`);
    await js(`${mb}.click()`);
    assert.equal((await look())[0], 'media', 'Comic → mixed → media');
    await js(`${mb}.click()`);
    assert.equal((await look())[0], 'comic', 'Wraps around');
    assert.equal(await js(`JSON.stringify(${mb}.getBoundingClientRect())`), r0, 'The button keeps its place and size');
    await move(...(await center('#controlbar [data-id="play"]')));
    await wait(async () => !(await open()), 'closes when the pointer leaves');
    await js(`${B('mode-mixed')}.click()`);
    await key('Shift', 'ShiftLeft', 16);
    await js(`${mb}.focus()`);
    await wait(open, 'keyboard focus opens it too');
    await js('frame()');
    const top0 = await js('reader.scrollTop');
    await js(`window.leaked=0;window.addEventListener('keydown',e=>e.key.startsWith('Arrow')&&leaked++)`);
    await key('ArrowLeft', 'ArrowLeft', 37);
    assert.equal(await js('mvCtx.transport.mode'), 'comic', 'Arrow left: previous mode');
    assert.equal(await js(`document.activeElement===${mb}`), true, 'Focus stays on the button');
    await key('ArrowLeft', 'ArrowLeft', 37);
    assert.equal(await js('mvCtx.transport.mode'), 'media', 'Wraps around');
    await key('ArrowRight', 'ArrowRight', 39);
    await key('ArrowRight', 'ArrowRight', 39);
    assert.equal(await js('mvCtx.transport.mode'), 'mixed');
    assert.equal(await js(`${B('mode-mixed')}.getAttribute('aria-pressed')`), 'true', 'The open pop-up follows');
    // 切换模式会折叠 / 展开正文（阅读位置所在的页被折叠时落到别的页）：正文的位置只随模式变化而变，与从同一处直接切换同样的模式一致；
    // 方向键本身不传到全局按键（不翻屏、不触发 W / S 的步进）。
    await js('frame()');
    const viaKeys = await js('reader.scrollTop');
    assert.equal(await js('leaked'), 0, 'Arrow keys on the button stay there');
    await js(`reader.scrollTop=${top0}`);
    await js('frame()');
    for (const m of ['comic', 'media', 'comic', 'mixed']) {
      await js(`mvCtx.transport.setMode('${m}')`);
      await js('frame()');
    }
    assert.equal(await js('reader.scrollTop'), viaKeys, 'Arrow keys on the button do not scroll');
    await key('Escape', 'Escape', 27);
    await js('reader.focus()');
  }
  await openBar();

  // ---- 折叠模式（区段的两个开关）：二级按钮（ui/hoverpop.mjs）。两个开关都关时显示区段图标、提示「折叠模式」，悬停、点击（或键盘聚焦）即在正上方弹出
  // 两个纯图标开关（图片折叠模式、影音折叠模式，提示为名称加说明），可多选：选中的按下并在角上带勾，点了不收起；任一开着时一级按钮变成强调色的退出按钮
  // （退出图标、提示「退出折叠模式」），弹出层里多一个「退出」；点一级按钮 = 两个都关（滚动模式不变），悬停仍弹出。按钮的位置、大小不变。
  {
    const sec = B('sections'),
      sp = `document.querySelector('#controlbar .cb-sec-pop')`,
      open = () => js(`${sp}.matches(':popover-open')`),
      state = () => js('[mvCtx.transport.sectionsImage,mvCtx.transport.sectionsMedia]'),
      box = () =>
        js(
          `(()=>{const r=${sec}.getBoundingClientRect();return [r.left,r.top,r.width,r.height].map(Math.round).join();})()`,
        ),
      face = () =>
        js(
          `[${sec}.querySelector('use').getAttribute('href'),${sec}.title,${sec}.classList.contains('exit'),${sec}.hasAttribute('aria-pressed')]`,
        ),
      items = () =>
        js(
          `[...${sp}.querySelectorAll('button')].map(i=>[i.dataset.id,i.textContent.trim(),i.title,i.getAttribute('aria-pressed'),i.hidden,!!i.querySelector('.pick-check')&&getComputedStyle(i.querySelector('.pick-check')).visibility==='visible'])`,
        );
    const r0 = await box();
    assert.deepEqual(await face(), ['#i-sections', 'Fold mode', false, false]);
    const [x, y] = await center('#controlbar [data-id="sections"]');
    await move(x, y);
    await wait(open, 'pops up on hover');
    assert.deepEqual(
      await js(
        `(()=>{const b=${sec}.getBoundingClientRect(),p=${sp}.getBoundingClientRect();return {above:p.bottom<=b.top,centred:Math.abs(p.left+p.width/2-(b.left+b.width/2))<2};})()`,
      ),
      { above: true, centred: true },
      'Right above the button',
    );
    const IMG = 'Image fold mode: fold away images outside the section bookmark ranges',
      MED = 'Audio & video fold mode: fold away audio & video outside the section bookmark ranges',
      EXIT = 'Exit fold mode';
    assert.deepEqual(
      await items(),
      [
        ['secImage', '', IMG, 'false', false, false],
        ['secMedia', '', MED, 'false', false, false],
        ['secExit', '', EXIT, null, true, false],
      ],
      'Two icon-only switches, no exit while both are off',
    );
    await tap('#controlbar [data-id="secImage"]');
    assert.deepEqual(await state(), [true, false], 'Image switch only');
    assert.equal(await open(), true, 'A switch does not close the pop-up');
    assert.deepEqual(
      await items(),
      [
        ['secImage', '', IMG, 'true', false, true],
        ['secMedia', '', MED, 'false', false, false],
        ['secExit', '', EXIT, null, false, false],
      ],
      'Selected: pressed with a check; the exit shows up',
    );
    assert.deepEqual(await face(), ['#i-fold-exit', EXIT, true, false], 'The first-level button becomes the exit');
    await wait(() => js(`getComputedStyle(${sec}).color==='rgb(255, 122, 89)'`), 'accent coloured exit'); // 颜色有过渡
    await shot('controlbar-sections');
    await tap('#controlbar [data-id="secMedia"]');
    assert.deepEqual(await state(), [true, true], 'Both (multiple choice)');
    await tap('#controlbar [data-id="secImage"]');
    assert.deepEqual(await state(), [false, true], 'Each switch on its own');
    await tap('#controlbar [data-id="secExit"]');
    assert.deepEqual([await state(), await js('mvCtx.transport.mode')], [[false, false], 'mixed'], 'Exit: both off');
    assert.deepEqual(await face(), ['#i-sections', 'Fold mode', false, false]);
    await tap('#controlbar [data-id="secMedia"]');
    await js(`mvCtx.transport.setMode('comic')`);
    await tap('#controlbar [data-id="sections"]');
    assert.deepEqual(
      [await state(), await js('mvCtx.transport.mode')],
      [[false, false], 'comic'],
      'Clicking the exit button: both off, the scroll mode stays',
    );
    assert.equal(await open(), true, 'Still pops up on hover');
    await js(`mvCtx.transport.setMode('mixed')`);
    assert.equal(await box(), r0, 'The button keeps its place and size');
    const away = await center('#controlbar [data-id="play"]'); // 指针仍在总控栏上（总控栏不收起）
    await move(...away);
    await wait(async () => !(await open()), 'closes when the pointer leaves');
    await js(`${sec}.click()`);
    assert.equal(await open(), true, 'A click opens it too while both are off');
    await move(x, y);
    await move(...away);
    await wait(async () => !(await open()), 'closed again');
    // 图片区段因排序无效（ctx.marks.sectionable 为假）：图片开关不用原生 disabled，aria-disabled 并变暗；悬停提示写原因
    // （ctx.marks.sectionHint，没有时用同义文案），点击弹出同一句提示、不切换；开着的保持按下。
    await js(
      `(()=>{const m=(mvCtx.marks??={});window.oldMarks=[m.sectionable,m.sectionHint];m.sectionable=()=>false;m.sectionHint=()=>'Sorted by size: no image sections';mvCtx.emit('layout');})()`,
    );
    const img = B('secImage');
    assert.deepEqual(
      await js(
        `[${img}.disabled,${img}.getAttribute('aria-disabled'),${img}.title,+getComputedStyle(${img}).opacity<0.5]`,
      ),
      [false, 'true', 'Image fold mode: Sorted by size: no image sections', true],
      'Greyed out with the reason as its tooltip',
    );
    await js(`notice.textContent='';${img}.click()`);
    assert.deepEqual(
      [await state(), await js('notice.textContent')],
      [[false, false], 'Sorted by size: no image sections'],
      'Clicking explains and does not switch',
    );
    await js(`mvCtx.marks.sectionHint=undefined;mvCtx.transport.setSectionsImage(true)`);
    assert.deepEqual(
      await js(`[${img}.getAttribute('aria-pressed'),${img}.getAttribute('aria-disabled'),${img}.title]`),
      [
        'true',
        'true',
        'Image fold mode: Image section bookmarks and image fold mode only work with “Filename · ascending”',
      ],
      'Kept pressed when on; own wording without sectionHint',
    );
    await js(
      `(()=>{const m=mvCtx.marks;[m.sectionable,m.sectionHint]=oldMarks;mvCtx.transport.setSectionsImage(false);mvCtx.emit('layout');})()`,
    );
    assert.deepEqual(await js(`[${img}.getAttribute('aria-disabled'),${img}.title]`), [null, IMG]);
  }

  // ---- 位置稳定。切换模式、数字位数变化、按钮禁用，所有控件的位置和尺寸不变；右区不随模式禁用，影音模式下滚动速率禁用。
  const base = await rects();
  await js(`${B('mode-comic')}.click()`);
  // 漫画模式：没有按钮被禁用（折叠随时可以退出）。
  assert.deepEqual(
    await disabled(['scrollRate', 'mode', 'sections', 'play', 'single', 'loop', 'pin']),
    [],
    'Comic: nothing greys out; folding can be left',
  );
  assert.equal(await rects(), base, 'Comic mode moves nothing');
  await js(`${B('mode-media')}.click()`);
  assert.deepEqual(await disabled(['scrollRate', 'play', 'loop']), ['scrollRate'], 'Media: scroll speed');
  assert.equal(await rects(), base, 'Media mode moves nothing');
  await js(`${B('mode-mixed')}.click()`);
  assert.deepEqual(await disabled(['scrollRate', 'play', 'loop']), [], 'Mixed: nothing');
  // 循环：一个三态按钮（单文件 / 本书〔默认〕/ 跨书），点击轮换，每态一个图标，提示写明当前态；没有"不循环"。
  const loopState = () =>
    js(`[${B('loop')}.querySelector('use').getAttribute('href'),${B('loop')}.title,${B('loop')}.dataset.loop]`);
  assert.deepEqual(await loopState(), ['#i-loop-book', 'Loop: this book', 'book'], 'Default: this book');
  const loops = [];
  for (let k = 0; k < 3; k++) {
    await js(`${B('loop')}.click()`);
    loops.push(await loopState());
    assert.equal(await rects(), base, 'Switching the loop moves nothing');
  }
  assert.deepEqual(
    loops,
    [
      ['#i-loop-books', 'Loop: across books', 'books'],
      ['#i-loop-file', 'Loop: single file', 'file'],
      ['#i-loop-book', 'Loop: this book', 'book'],
    ],
    'Three states, one icon each',
  );
  assert.equal(await js(`localStorage.getItem('mv2:loopMode')`), '"book"', 'Saved');
  // 滑杆按 0.1 一档：任意位置都落在 0.1 档上，显示一位小数即真实值。
  assert.equal(await js(`${pop('scrollRate')}.querySelector('input').step`), '0.1');
  for (const [v, shown] of [
    [0.2, '0.2'],
    [1.3, '1.3'],
    [4, '4.0'],
  ]) {
    await js(
      `(()=>{const r=${pop('scrollRate')}.querySelector('input');r.value='${v}';r.dispatchEvent(new Event('input'));})()`,
    );
    assert.equal(await text('scrollRate'), shown);
    assert.equal(await rects(), base, 'Rate ' + v + ' moves nothing');
  }
  await js(`${B('scrollRate')}.click()`);
  assert.equal(await text('scrollRate'), '1.0', 'Clicking the number resets to 1.0');
  await js('reader.scrollTop=0');
  await wait(() => js(`${B('toStart')}.disabled`), 'at the start');
  assert.equal(await rects(), base, 'Disabled buttons keep their place');
  assert.ok(await js(`toPage('03 b.wav')`));

  // ---- 速率的小面板：悬停弹出在按钮上方，经过空隙、移到面板上不收起，移开收起；滚轮、方向键直接调整。
  await openBar();
  {
    const [x, y] = await center('#controlbar [data-id="scrollRate"]');
    await move(x, y);
    await wait(() => isOpen('scrollRate'), 'hover opens');
    const p = await js(
      `(()=>{const p=${pop('scrollRate')}.getBoundingClientRect(),b=${B('scrollRate')}.getBoundingClientRect();return {above:p.bottom<=b.top,inside:p.left>=0&&p.right<=innerWidth&&p.top>=0,presets:[...${pop('scrollRate')}.querySelectorAll('.dial-preset')].map(b=>b.textContent),slider:!!${pop('scrollRate')}.querySelector('input[type=range]')};})()`,
    );
    assert.deepEqual(p, { above: true, inside: true, presets: ['0.5×', '1.0×', '1.5×', '2.0×', '3.0×'], slider: true });
    assert.equal(
      await js(
        `(()=>{const p=${pop('scrollRate')}.getBoundingClientRect(),b=${B('scrollRate')}.getBoundingClientRect();return Math.abs(p.left+p.width/2-(b.left+b.width/2))<1&&b.top-p.bottom<=10;})()`,
      ),
      true,
      'Right above the button, centred',
    );
    const [px, py] = await center('.dial-pop[data-for="scrollRate"] .dial-presets');
    await move(x, y - 26); // 经过按钮与面板之间的空隙
    await move(px, py);
    await delay(400);
    assert.equal(await isOpen('scrollRate'), true, 'Stays open over the panel');
    await shot('controlbar-dial');
    await move(x, y - 300);
    await wait(async () => !(await isOpen('scrollRate')), 'leaving closes');
  }
  await openBar();
  await wheel('#controlbar [data-id="scrollRate"]', -100);
  assert.equal(await text('scrollRate'), '1.1', 'Wheel up: 0.1 faster');
  await wheel('#controlbar [data-id="scrollRate"]', 100);
  await wheel('#controlbar [data-id="scrollRate"]', 100);
  assert.equal(await text('scrollRate'), '0.9');
  await wait(() => js(`localStorage.getItem('mv2:scrollRate')==='0.9'`), 'scroll rate saved');
  // 键盘聚焦同样弹出；方向键逐档调整（不滚动正文），Esc 收起。
  await key('Shift', 'ShiftLeft', 16);
  await js(`${B('scrollRate')}.focus()`);
  await wait(() => isOpen('scrollRate'), 'keyboard focus opens');
  await key('ArrowUp', 'ArrowUp', 38);
  assert.equal(await text('scrollRate'), '1.0', 'Arrow up: 0.1 faster');
  const top0 = await js('reader.scrollTop');
  await key('ArrowDown', 'ArrowDown', 40);
  assert.equal(await text('scrollRate'), '0.9');
  assert.equal(await js('reader.scrollTop'), top0, 'Arrow keys on the button do not scroll');
  await key('Escape', 'Escape', 27);
  await wait(async () => !(await isOpen('scrollRate')), 'Esc closes');
  await js(`${B('scrollRate')}.click()`);
  await js('reader.focus()');

  // ---- 播放速率作用于所有媒体（含之后才加载的），变速不变调（调节的界面在媒体功能面板里）。
  await js('mvCtx.transport.setPlayRate(1.5)');
  assert.deepEqual(
    await js(`[...new Set([...reader.querySelectorAll('video,audio')].map(m=>m.playbackRate+','+m.preservesPitch))]`),
    ['1.5,true'],
  );
  assert.ok(await js(`toPage('05 clip.webm')`));
  await wait(
    () => js(`el('05 clip.webm')?.readyState>=1&&el('05 clip.webm').playbackRate===1.5`),
    'a media loaded later gets the rate',
  );
  assert.ok(await js(`toPage('03 b.wav')`));
  await wait(() => js(`el('03 b.wav')?.readyState>=1&&el('03 b.wav').playbackRate===1.5`));

  // ---- 偏好：全部登记为设置类（「还原默认设置」重置），持久化，别的窗口改动即时生效。
  assert.equal(
    await js(
      `import('./src/core/prefs.mjs').then(m=>['playMode','scrollRate','playRate','singleFile','loopMode','sectionsImage','sectionsMedia'].every(k=>m.prefs.has(k)))`,
    ),
    true,
  );
  const storage = (k, v) =>
    js(
      `(()=>{const key='mv2:${k}',v=${JSON.stringify(JSON.stringify(v))};if(v==='null')localStorage.removeItem(key);else localStorage.setItem(key,v);dispatchEvent(new StorageEvent('storage',{key,newValue:v==='null'?null:v,storageArea:localStorage}));})()`,
    );
  await storage('playMode', 'media');
  await storage('scrollRate', 2);
  await storage('loopMode', 'file');
  await storage('singleFile', true);
  await storage('sectionsImage', true);
  await storage('sectionsMedia', true);
  await storage('playRate', 0.75); // 不是 0.1 档上的值：读入时取整（播放速率的界面在媒体功能面板里，mediapanel.browser.mjs）
  const state = () =>
    js(
      `[${B('mode-media')}.getAttribute('aria-pressed'),${B('scrollRate')}.textContent,${B('loop')}.dataset.loop,${B('single')}.getAttribute('aria-pressed'),String(${B('sections')}.classList.contains('exit')),mvCtx.transport.playRate,el('03 b.wav').playbackRate]`,
    );
  assert.deepEqual(await state(), ['true', '2.0', 'file', 'true', 'true', 0.8, 0.8], 'Synced from another window');
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='Deck'`), 'reloaded');
  await js(helpers);
  assert.ok(await js(`toPage('03 b.wav')`));
  await wait(() => js(`el('03 b.wav')?.readyState>=1`));
  assert.deepEqual(await state(), ['true', '2.0', 'file', 'true', 'true', 0.8, 0.8], 'Remembered after reloading');
  for (const k of ['playMode', 'scrollRate', 'loopMode', 'singleFile', 'sectionsImage', 'sectionsMedia', 'playRate'])
    await storage(k, null);
  assert.deepEqual(await state(), ['false', '1.0', 'book', 'false', 'false', 1, 1], 'Back to the defaults');
  await js('reader.focus()');

  // ---- Shift+空格 = 自动滚动；影音模式下运行状态与它播放的媒体一致（漫画、混合模式的自动滚动见 transport.browser.mjs）。
  // 空格：运行中即停止；否则文件栏显示的是媒体就只播放 / 暂停它（后台播放，见 background.browser.mjs）。
  const running = () => pressed('play');
  const stopTrack = () => js(`mvClearQueue()`);
  await js(`${B('mode-media')}.click()`);
  await key(' ', 'Space', 32, { modifiers: 8 });
  await wait(async () => (await playing()).join() === '03 b.wav', 'Shift+Space starts with the media in view');
  assert.equal(await running(), 'true');
  assert.deepEqual(
    [await js(`${B('play')}.querySelector('use').getAttribute('href')`), await label('play')],
    ['#i-pause', 'Stop auto-scroll'],
    'Running: a pause icon',
  );
  const top1 = await js('reader.scrollTop');
  await key(' ', 'Space', 32);
  await wait(async () => !(await playing()).length, 'Space stops auto-scroll and pauses its media');
  await wait(async () => (await running()) === 'false', 'not running');
  assert.equal(await js('reader.scrollTop'), top1, 'Space does not scroll');
  // 单个媒体自己的播放键：后台播放它（成为当前曲目，不在视窗中央的也是），不启动自动滚动。
  await tap('#reader .page[data-name="02 a.wav"] .mv-play');
  await wait(async () => (await playing()).join() === '02 a.wav', 'own play button');
  assert.deepEqual(
    await js(`[...reader.querySelectorAll('.page.media.selected')].map(n=>n.dataset.name)`),
    ['02 a.wav'],
    'It becomes the current track',
  );
  assert.equal(await running(), 'false', 'Its own play button does not start auto-scroll');
  await key(' ', 'Space', 32);
  await wait(async () => !(await playing()).length, 'space pauses the file bar media');
  await key(' ', 'Space', 32);
  await wait(async () => (await playing()).join() === '02 a.wav', 'and plays it again');
  assert.equal(await running(), 'false');
  await stopTrack();
  await wait(async () => !(await playing()).length, 'stopped');
  // 影音模式的自动滚动：播完按页序切到下一个（滚到居中）；本书循环（默认）：最后一个播完回到第一个，一直运行到手动停止。
  assert.ok(await js(`toPage('02 a.wav')`));
  await key(' ', 'Space', 32, { modifiers: 8 });
  await wait(async () => (await playing()).join() === '02 a.wav', 'auto-scroll from the media in view');
  await js(`el('02 a.wav').currentTime=5.7`);
  await wait(
    async () => (await playing()).join() === '03 b.wav' && (await centred('03 b.wav')),
    'next media in list order',
  );
  assert.equal(await running(), 'true', 'Still running while moving on');
  await key(' ', 'Space', 32);
  await wait(async () => !(await playing()).length);
  assert.ok(await js(`toPage('05 clip.webm')`));
  await wait(() => js(`el('05 clip.webm')?.readyState>=1`));
  await key(' ', 'Space', 32, { modifiers: 8 });
  await wait(async () => (await playing()).join() === '05 clip.webm');
  await js(`el('05 clip.webm').currentTime=1.2`);
  await wait(
    async () => (await playing()).join() === '02 a.wav' && (await centred('02 a.wav')),
    'book loop: back to the first media',
  );
  assert.equal(await running(), 'true');
  await key(' ', 'Space', 32);
  await wait(async () => (await running()) === 'false', 'stops by hand');
  assert.deepEqual(await playing(), []);
  // 视窗里没有媒体：取其后最近的媒体，滚到居中再播放。
  await stopTrack();
  await js('reader.scrollTop=0');
  await delay(200);
  await key(' ', 'Space', 32, { modifiers: 8 });
  await wait(
    async () => (await playing()).join() === '02 a.wav' && (await centred('02 a.wav')),
    'the next media after the view',
  );
  await key(' ', 'Space', 32);
  await wait(async () => !(await playing()).length);
  await stopTrack();
  await js(`${B('mode-mixed')}.click()`);

  // ---- 单个文件的播放面板。选中的不压暗、不描边；播放中进度条为强调色并显示音柱，播放键只换图标；未选中的压暗。
  assert.ok(await js(`toPage('03 b.wav')`));
  // 指针一直停在靠左缘的播放键上（左缘触发区内）：控件上不算边缘，书架书签栏不弹出盖住它。
  assert.equal(await js(`document.getElementById('shelfmarks').hidden`), true, 'No edge pop-out over a control');
  await tap('#reader .page[data-name="03 b.wav"] .mv-play');
  await wait(async () => (await playing()).join() === '03 b.wav');
  await delay(400);
  const look = await js(
    `(()=>{const s=n=>{const p=node(n),c=getComputedStyle;return {playing:p.classList.contains('playing'),current:p.classList.contains('selected'),dim:c(p.querySelector('.mv-card')).filter,play:c(p.querySelector('.mv-play')).backgroundColor,fill:c(p.querySelector('.mv-fill')).backgroundColor,card:c(p.querySelector('.mv-card')).backgroundColor,ring:c(p.querySelector('.mv-card')).boxShadow,eq:c(p.querySelector('.mv-eq')).display};};return {a:s('02 a.wav'),b:s('03 b.wav'),c:s('04 c.wav')};})()`,
  );
  const accent = 'rgb(255, 122, 89)';
  assert.deepEqual(
    [look.b.playing, look.b.current, look.b.dim, look.b.fill, look.b.eq, look.b.ring],
    [true, true, 'none', accent, 'flex', 'none'],
    JSON.stringify(look.b),
  );
  assert.notEqual(look.b.play, accent, 'The play button only changes its icon');
  for (const o of [look.a, look.c]) {
    assert.deepEqual([o.playing, o.current, o.eq, o.dim], [false, false, 'none', 'brightness(0.55)']);
    assert.notEqual(o.fill, accent);
    assert.equal(o.card, look.b.card, 'Same card background');
    assert.equal(o.ring, 'none');
  }
  await openBar();
  await shot('controlbar-panels');
  await closeBar();
  // 减少动态效果时音柱静止。
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await js(`getComputedStyle(node('03 b.wav').querySelector('.mv-eq i')).animationName`), 'none');
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  await key(' ', 'Space', 32);
  await wait(async () => !(await playing()).length);
  // 字幕容器：音频卡片里始终占位 3 行（有无字幕高度不变），视频叠在画面底部（画面内没有控件）；都不朗读（aria-live="off"）。
  // 容器里只有字幕模块放的一行 .mv-cue（没有字幕时隐藏）；这里直接往它里面写字来检查排版。
  const card = () => js(`Math.round(node('03 b.wav').querySelector('.mv-card').getBoundingClientRect().height)`);
  const h0 = await card();
  assert.deepEqual(
    await js(
      `(()=>{const s=node('03 b.wav').querySelector('.mv-card>.mv-subs');return [s.getAttribute('aria-live'),[...s.children].map(c=>c.className+':'+c.hidden).join(),s.textContent,Math.round(s.getBoundingClientRect().height)];})()`,
    ),
    ['off', 'mv-bars:false,mv-cue:true', '', 104],
  );
  const cueText = (name, text) =>
    js(
      `(()=>{const c=node('${name}').querySelector('.mv-subs>.mv-cue');c.textContent=${JSON.stringify(text)};c.hidden=!c.textContent;})()`,
    );
  await cueText('03 b.wav', 'one\ntwo\nthree\nfour');
  assert.equal(await card(), h0, 'Four lines of subtitles do not change the card height');
  await cueText('03 b.wav', '');
  assert.ok(await js(`toPage('05 clip.webm')`));
  await wait(() => js(`el('05 clip.webm')?.readyState>=1`));
  await cueText('05 clip.webm', 'subtitle');
  // 视窗中心所在的未选中视频：普通的压暗程度（等过渡结束）。
  await wait(
    () => js(`getComputedStyle(node('05 clip.webm').querySelector('video')).filter==='brightness(0.55)'`),
    'centre video dimmed as usual',
  );
  assert.deepEqual(
    await js(
      `(()=>{const n=node('05 clip.webm'),s=n.querySelector('.mv-subs'),r=s.getBoundingClientRect(),v=n.getBoundingClientRect();return [s.parentNode===n,s.getAttribute('aria-live'),r.bottom<=v.bottom,r.top>=v.top,!n.querySelector('.mv-shell'),getComputedStyle(n.querySelector('video')).filter];})()`,
    ),
    [true, 'off', true, true, true, 'brightness(0.55)'],
    'Video subtitles sit over the picture, no controls in it; an unselected video is dimmed',
  );
  await cueText('05 clip.webm', '');
  assert.equal(
    await js(`getComputedStyle(node('05 clip.webm').querySelector('.mv-big')).opacity`),
    '1',
    'Big play button while not selected',
  );
  assert.ok(await js(`toPage('04 c.wav')`));
  // 面板只有按钮、进度条、文件名不参与拖动；空白处按住拖动滚动正文，也不播放。
  assert.deepEqual(
    await js(
      `(()=>{const n=node('04 c.wav');return [n.querySelector('.mv-shell').hasAttribute('data-nodrag'),n.querySelector('.mv-card').hasAttribute('data-nodrag'),[...n.querySelectorAll('.mv-play,.mv-bar,.mv-head .mid-name,[data-control]')].every(e=>e.hasAttribute('data-nodrag'))];})()`,
    ),
    [false, false, true],
  );
  {
    const [x, y] = await js(
      `(()=>{const r=node('04 c.wav').querySelector('.mv-subs').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );
    const before = await js('reader.scrollTop');
    await move(x, y);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x, y });
    for (let k = 1; k <= 5; k++)
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x, y: y - k * 20 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x, y: y - 100 });
    // 拖动按帧重采样并经防抖滤波，落后的部分在松手后的几帧里追上。
    await wait(
      async () => (await js('reader.scrollTop')) >= before + 90,
      'Dragging the blank part of the panel scrolls',
    );
    assert.deepEqual(await playing(), []);
  }

  // ---- 任何模式下单个媒体的播放键都是后台播放：播完按播放列表接续（本书循环），与滚动模式无关
  // （漫画模式下视频、音频被折叠，没有播放键，这里用影音模式）。
  await js(`${B('mode-media')}.click()`);
  assert.ok(await js(`toPage('04 c.wav')`));
  await tap('#reader .page[data-name="04 c.wav"] .mv-play');
  await wait(async () => (await playing()).join() === '04 c.wav');
  await js(`el('04 c.wav').currentTime=5.7`);
  await wait(
    () => js(`el('04 c.wav').paused&&[...document.querySelectorAll('video,audio')].filter(m=>!m.paused).length===1`),
    'media mode: the play list goes on with the next file',
  );
  assert.equal(await running(), 'false', 'Without auto-scroll');
  await stopTrack();
  await js(`${B('mode-mixed')}.click()`);

  // ---- 窄窗口：不换行、高度不变（BAR_H）；一行放不下时按 书首、书尾、单文件、循环、滚动速率、折叠模式、滚动模式、上一本、下一本 的顺序依次收进「⋯」
  // （连同它的小面板）；自动滚动与固定从不收起；一组全被收起时它旁边的分隔线不显示。任何宽度都不横向溢出，控件都在栏内。
  const layoutAt = () =>
    js(`(()=>{const b=controlbar.getBoundingClientRect(),row=controlbar.querySelector('.cb-row'),items=[...row.querySelectorAll('.cb-btn,.cb-sep')].filter(e=>!e.closest('.cb-pop')&&!e.hidden),
      mb=document.querySelector('#controlbar [data-id="more"]'),pr=id=>document.querySelector('#controlbar [data-id="'+id+'"]')?.getBoundingClientRect();
      return {h:Math.round(b.height),rowH:Math.round(row.getBoundingClientRect().height),fileH:Math.round(filebar.getBoundingClientRect().height),inWindow:b.left>=0&&b.right<=innerWidth&&b.top>=0&&b.bottom<=innerHeight,
        fits:controlbar.scrollWidth<=controlbar.clientWidth&&row.scrollWidth<=row.clientWidth,
        inside:items.every(e=>{const r=e.getBoundingClientRect();return r.left>=b.left-.5&&r.right<=b.right+.5&&r.top>=b.top-.5&&r.bottom<=b.bottom+.5;}),
        oneLine:new Set(items.filter(e=>e.matches('.cb-btn')).map(e=>Math.round(e.getBoundingClientRect().top+e.getBoundingClientRect().height/2))).size===1,
        play:[Math.round(pr('play').left-row.getBoundingClientRect().left),Math.round(pr('play').width)],pin:Math.round(row.getBoundingClientRect().right-pr('pin').right),
        ids:items.map(e=>e.dataset.id||'|'),more:!mb.hidden,moreIds:[...(mb.popoverTargetElement?.children??[])].filter(e=>e.matches('.cb-btn')).map(e=>e.dataset.id),
        widths:[...new Set(items.filter(e=>e.matches('.cb-btn')&&e.dataset.id!=='play').map(e=>Math.round(e.getBoundingClientRect().width)))]};})()`);
  const ORDER = ['toStart', 'toEnd', 'single', 'loop', 'scrollRate', 'sections', 'mode', 'prevBook', 'nextBook'];
  const GROUPS = [
    ['scrollRate', 'mode', 'sections', 'single', 'loop'],
    ['prevBook', 'toStart', 'toEnd', 'nextBook'],
  ];
  // 一道分隔线只在两侧都有按钮时显示。
  const expectedIds = (hidden) => {
    const [a, b] = GROUPS.map((g) => g.filter((id) => !hidden.includes(id)));
    return [
      'play',
      ...a,
      ...(a.length && b.length ? ['|'] : []),
      ...b,
      ...(a.length || b.length ? ['|'] : []),
      ...(hidden.length ? ['more'] : []),
      'pin',
    ];
  };
  // [窗口宽度, 被收起的个数]：行内宽度 = 窗口宽度 - 34（总控栏离两边各 8px，边框与内边距共 18px），全部显示要 448px。
  for (const [w, n] of [
    [1400, 0],
    [700, 0],
    [482, 0],
    [481, 2],
    [420, 3],
    [360, 5],
    [300, 6],
    [260, 7],
    [240, 8],
  ]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(async () => (await W()) === w);
    await closeBar().catch(() => {});
    await openBar();
    const f = await layoutAt();
    const hidden = ORDER.slice(0, n);
    assert.deepEqual(
      [f.h, f.rowH, f.fileH, f.inWindow, f.fits, f.inside, f.oneLine, f.play, f.pin <= 1, f.widths],
      [108, 44, 44, true, true, true, true, [0, 40], true, [36]],
      w + 'px: always two rows of 44px, one line, nothing overflows: ' + JSON.stringify(f),
    );
    assert.deepEqual(f.ids, expectedIds(hidden), w + 'px: ' + JSON.stringify(f));
    assert.deepEqual(
      [f.more, f.moreIds],
      [n > 0, GROUPS.flat().filter((id) => hidden.includes(id))],
      w + 'px: the ⋯ button only when something is folded away, holding exactly those buttons',
    );
    await shot('controlbar-' + w);
    if (!n || w < 300) continue; // 更窄时收起的按钮比窗口还宽，弹出层放不下一排
    // 「⋯」悬停即展开（不用点），紧贴在按钮正上方（与折叠模式、速率的小面板同一种定位），移开收起。
    const more = `document.querySelector('#controlbar [data-id="more"]').popoverTargetElement`;
    const [mx, my] = await center('#controlbar [data-id="more"]');
    await move(mx, my);
    await wait(() => js(`${more}.matches(':popover-open')`), 'more opens on hover');
    const at = await js(
      `(()=>{const r=${more}.getBoundingClientRect(),b=document.querySelector('#controlbar [data-id="more"]').getBoundingClientRect();return {inside:r.left>=0&&r.right<=innerWidth&&r.top>=0,gap:Math.round(b.top-r.bottom),centre:Math.round(Math.abs(r.left+r.width/2-(b.left+b.width/2))),edge:r.right>=innerWidth-5||r.left<=5,over:r.left<=b.left&&r.right>=b.right};})()`,
    );
    // 按钮居中，靠窗口边缘时夹在窗口内（仍盖住按钮的正上方）。
    assert.ok(
      at.inside && at.gap >= 4 && at.gap <= 10 && at.over && (at.centre <= 1 || at.edge),
      w + 'px: the ⋯ pop-up sits right above its button: ' + JSON.stringify(at),
    );
    await shot('controlbar-' + w + '-more');
    await move(mx, my - 300);
    await wait(async () => !(await js(`${more}.matches(':popover-open')`)), w + 'px: leaving closes the ⋯ pop-up');
    await tap('#controlbar [data-id="more"]');
    await wait(() => js(`${more}.matches(':popover-open')`), 'clicking also opens it');
    await key('Escape', 'Escape', 27);
    await wait(async () => !(await js(`${more}.matches(':popover-open')`)), 'Esc closes it');
  }
  // 「⋯」里的按钮照常使用：速率按钮悬停弹出小面板（在「⋯」上方），点档位不收起「⋯」；收起的按钮仍受禁用规则约束。
  await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(async () => (await W()) === 360);
  await closeBar().catch(() => {});
  await openBar();
  {
    await tap('#controlbar [data-id="more"]');
    const more = `document.querySelector('#controlbar [data-id="more"]').popoverTargetElement`;
    await wait(() => js(`${more}.matches(':popover-open')`), '⋯ opens');
    const [x, y] = await center('#controlbar [data-id="scrollRate"]');
    await move(x, y);
    await wait(() => isOpen('scrollRate'), 'rate panel from the ⋯ pop-up');
    assert.equal(
      await js(`${pop('scrollRate')}.getBoundingClientRect().bottom<=${more}.getBoundingClientRect().top`),
      true,
      'The rate panel sits above the ⋯ pop-up',
    );
    await shot('controlbar-more-dial');
    const [px, py] = await center('.dial-pop[data-for="scrollRate"] .dial-preset[data-value="1.5"]');
    await move(x, y - 30);
    await click(px, py);
    assert.equal(await text('scrollRate'), '1.5');
    assert.equal(await js(`${more}.matches(':popover-open')`), true, 'Choosing a preset keeps the ⋯ pop-up open');
    await js(`${B('scrollRate')}.click()`);
    assert.equal(await text('scrollRate'), '1.0');
    await key('Escape', 'Escape', 27);
    await wait(
      async () => !(await js(`${more}.matches(':popover-open')`)) && !(await isOpen('scrollRate')),
      'Esc closes both',
    );
    // 「⋯」里的书首 / 书尾（已在首尾时变灰）与单文件开关照常工作。
    await tap('#controlbar [data-id="more"]');
    await wait(() => js(`${more}.matches(':popover-open')`), '⋯ opens again');
    await js(`${B('single')}.click()`);
    assert.equal(await js('mvCtx.transport.single'), true, 'A folded-away switch still works');
    await js(`${B('single')}.click()`);
    assert.equal(await js('mvCtx.transport.single'), false);
    await key('Escape', 'Escape', 27);
  }
  await wide();
  await closeBar().catch(() => {});

  // ---- 图片文件下（文件行没有媒体）与媒体文件下总控栏的高度都是 BAR_H：任何宽度都一样（文件行的内容见 filebar.browser.mjs）。
  for (const [w, page] of [
    [1400, '01.svg'],
    [700, '01.svg'],
    [360, '01.svg'],
    [700, '03 b.wav'],
  ]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(async () => (await W()) === w);
    assert.ok(await js(`toPage('${page}')`));
    await closeBar().catch(() => {});
    await openBar();
    const f = await layoutAt();
    assert.deepEqual(
      [f.h, f.rowH, f.fileH, f.fits, f.inside],
      [108, 44, 44, true, true],
      w + 'px on ' + page + ': ' + JSON.stringify(f),
    );
  }
  await wide();
  await closeBar().catch(() => {});

  // ---- 只有图片的书：没有按钮被禁用；影音模式下自动滚动先切到有媒体的书（空格同）；混合模式下空格开始滚动。循环仍可切换。
  await js(
    `(async()=>{const root=await navigator.storage.getDirectory(),pics=await root.getDirectoryHandle('Pics');window.showDirectoryPicker=async()=>pics;document.querySelector('#bar [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`,
  );
  await wait(() => js(`bookTitle.textContent==='Pics'`), 'image book');
  await js('reader.focus();reader.scrollTop=300');
  await openBar();
  assert.deepEqual(
    await disabled(['scrollRate', 'play', 'loop', 'mode', 'sections', 'single']),
    [],
    'No media: nothing greys out',
  );
  await js(`${B('mode-comic')}.click()`);
  assert.deepEqual(await disabled(['loop', 'play']), [], 'Comic mode without media: loop and auto-scroll work');
  await js(`${B('loop')}.click()`);
  assert.equal(await js(`${B('loop')}.dataset.loop`), 'books', 'Loop switches in a book of images');
  await js(`${B('loop')}.click()`);
  await js(`${B('loop')}.click()`);
  assert.equal(await js(`${B('loop')}.dataset.loop`), 'book');
  await js(`${B('mode-mixed')}.click()`);
  await js(`${B('mode-media')}.click()`);
  assert.deepEqual(await disabled(['play']), [], 'No media in media mode: the big button stays available');
  assert.equal(await label('play'), 'Auto-scroll');
  await js('reader.focus()');
  await key(' ', 'Space', 32);
  await delay(300);
  // 影音模式下这本书不符合（reader/fold.mjs）：开始自动滚动先切到之后第一本有视频、音频的书（transport.mjs start）。
  await wait(
    async () => (await js('bookTitle.textContent')) !== 'Pics',
    'Media mode: Space moves to a book with media',
  );
  assert.equal(await js('mvCtx.fold.fits(mvCtx.current)'), true);
  if ((await running()) === 'true') await key(' ', 'Space', 32);
  await wait(async () => (await running()) === 'false');
  await stopTrack(); // 没有当前曲目时空格才是自动滚动
  await js(`mvCtx.select([...mvCtx.books.values()].find(b=>b.title==='Pics'))`);
  await js(`${B('mode-mixed')}.click()`);
  await js('frame()');
  await js('reader.focus();reader.scrollTop=300');
  await key(' ', 'Space', 32);
  await wait(
    async () => (await running()) === 'true' && (await js('reader.scrollTop')) > 302,
    'Mixed mode: Space scrolls',
  );
  await key(' ', 'Space', 32);
  await wait(async () => (await running()) === 'false');
  // 只有音频的书：漫画模式只滚图片，大按钮禁用并在提示里写明；空格提示、不开始。混合模式照常可用。
  await js(
    `(async()=>{const root=await navigator.storage.getDirectory(),tunes=await root.getDirectoryHandle('Tunes');window.showDirectoryPicker=async()=>tunes;document.querySelector('#bar [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`,
  );
  await wait(() => js(`bookTitle.textContent==='Tunes'`), 'audio book');
  await openBar();
  await js(`${B('mode-comic')}.click()`);
  assert.deepEqual(await disabled(['play']), [], 'Comic mode without images: the big button stays available');
  assert.equal(await label('play'), 'Auto-scroll');
  await js('reader.focus()');
  await key(' ', 'Space', 32, { modifiers: 8 });
  // 漫画模式下这本书不符合（reader/fold.mjs）：先切到之后第一本有图片的书再开始（transport.mjs start）。
  await wait(async () => (await js('bookTitle.textContent')) !== 'Tunes', 'Shift+Space moves to a book with images');
  assert.equal(await js('mvCtx.fold.fits(mvCtx.current)'), true);
  if ((await running()) === 'true') await key(' ', 'Space', 32, { modifiers: 8 });
  await wait(async () => (await running()) === 'false');
  await stopTrack();
  await js(`mvCtx.select([...mvCtx.books.values()].find(b=>b.title==='Tunes'))`);
  await js(`${B('mode-mixed')}.click()`);
  assert.deepEqual(await disabled(['play']), [], 'Mixed mode: available');
  // 文件名只显示最末一段（不带路径和扩展名），完整路径在悬停提示：添加为单个作品时页名带卷的路径。
  await js(
    `(async()=>{const root=await navigator.storage.getDirectory(),nest=await root.getDirectoryHandle('Nest');window.showDirectoryPicker=async()=>nest;document.querySelector('#bar [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addOne.click();})()`,
  );
  await wait(() => js(`bookTitle.textContent==='Nest'`), 'merged book');
  await wait(() => js(`!!reader.querySelector('.page.media')`), 'the media page is built');
  const deep = await js(`reader.querySelector('.page.media').dataset.name`);
  assert.match(deep, /\/07 deep\.wav$/);
  assert.deepEqual(
    await js(
      `(()=>{const n=reader.querySelector('.page.media .mv-head .mid-name');return [n.textContent,n.title];})()`,
    ),
    ['07 deep', deep],
  );
  await js('reader.focus()');

  // ---- 上一本 / 下一本：悬停或键盘聚焦弹出书详情框（ctx.bookPeek），书是此刻点它会切到的那本；不设 title（aria-label 保留）；
  // 书架筛选生效时框里写 cbScoped；没有可切的书时不弹。
  await wide();
  await wait(async () => (await W()) === 800);
  await js('mvCtx.select([...mvCtx.books.values()].find(b=>b.title==="Pics"))');
  await wait(() => js(`bookTitle.textContent==='Pics'`), 'Pics');
  await openBar();
  const peek = () =>
    js(`(()=>{const c=document.querySelector('.bp');if(!c?.matches(':popover-open'))return null;const n=c.querySelector('.bp-note'),r=c.getBoundingClientRect();
      return {name:c.querySelector('.bp-name').textContent,note:n.hidden?'':n.textContent,bottom:r.bottom};})()`);
  const near = (d) =>
    js(`import('./src/reader/session.mjs').then(m=>{const b=m.neighbor(${d});return b?mvCtx.title(b):null})`);
  assert.deepEqual(
    await js(`[${B('prevBook')},${B('nextBook')}].map(b=>[b.hasAttribute('title'),!!b.getAttribute('aria-label')])`),
    [
      [false, true],
      [false, true],
    ],
    'No title on previous / next book, the aria-label stays',
  );
  const books = await js('mvCtx.readingList().map(b=>b.title)');
  const nextTitle = await near(1),
    prevTitle = await near(-1);
  assert.ok(nextTitle && prevTitle && nextTitle !== 'Pics' && prevTitle !== 'Pics', 'Other books to go to: ' + books);
  const hover = async (id) => {
    const [x, y] = await center(`#controlbar [data-id="${id}"]`);
    await move(x, y);
  };
  await hover('nextBook');
  assert.equal(await peek(), null, 'Not at once: the pointer has to rest');
  await wait(async () => (await peek())?.name === nextTitle, 'the book card of the next book');
  // 框排在整块总控栏的上方，不盖住文件行（书签、区段、封面按钮）。
  const top = await js('controlbar.getBoundingClientRect().top');
  assert.ok((await peek()).bottom <= top, 'The card is above the whole control bar: ' + [(await peek()).bottom, top]);
  assert.equal((await peek()).note, '', 'No note without a shelf filter');
  await shot('controlbar-bookpeek');
  await hover('prevBook');
  await wait(async () => (await peek())?.name === prevTitle, 'the card follows to the previous book');
  await hover('toStart');
  await wait(async () => (await peek()) === null, 'the card goes away over another button');
  // 键盘聚焦立即弹，焦点离开收起。
  await js('document.activeElement?.blur()');
  await js(`document.querySelector('#controlbar [data-id="nextBook"]').focus({focusVisible:true})`);
  await wait(async () => (await peek())?.name === nextTitle, 'keyboard focus shows the card at once');
  await js('document.activeElement.blur()');
  await wait(async () => (await peek()) === null, 'blur hides it');
  // 书架筛选生效：只在筛选结果内切换（Deck 不含 s，被筛掉），框里带说明。
  await js(`(()=>{query.value='s';query.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await wait(() => js('mvCtx.filtering()'), 'a shelf filter');
  await wait(async () => !(await js('mvCtx.readingList().some(b=>b.title==="Deck")')), 'Deck filtered out');
  const scopedNext = await near(1);
  assert.notEqual(scopedNext, 'Deck', 'The filter limits where next book goes');
  await js('document.activeElement?.blur()');
  await js(`document.querySelector('#controlbar [data-id="nextBook"]').focus({focusVisible:true})`);
  await wait(async () => (await peek())?.name === scopedNext, 'the card with the filter on');
  assert.equal((await peek()).note, 'Only switches within the shelf filter results', 'The scoped note');
  await js('document.activeElement.blur()');
  // 筛选只剩当前书：没有可切的书，不弹。
  await js(`(()=>{query.value='Pics';query.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await wait(async () => (await js('mvCtx.readingList().map(b=>b.title)')).join() === 'Pics', 'only Pics left');
  assert.equal(await near(1), null, 'Nothing to switch to');
  await js(`document.querySelector('#controlbar [data-id="nextBook"]').focus({focusVisible:true})`);
  await hover('nextBook');
  await delay(700);
  assert.equal(await peek(), null, 'No card when there is no book to switch to');
  await js('document.activeElement?.blur()');
  await js(`(()=>{query.value='';query.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await wait(async () => !(await js('mvCtx.filtering()')), 'filter cleared');
  await closeBar();
  t.pass(
    'previous / next book show the book card of the book they switch to on hover and keyboard focus (no title, scoped note under a shelf filter, none without a book to switch to), control bar skeleton (two rows of 44px, 108px high on every width and file type, file row container above the control row with the same width, bottom gap, centred, controlbar event), control row (round auto-scroll button at the far left, the rest right-aligned with empty space between, two groups separated by lines, pin last, every button 36px, rate button as wide as icons, icons with tooltips, no status lines), scroll mode cycle button (accent icon, click cycles, hover pop-up with all three, pick one, arrow keys), fold mode (icon-only multiple-choice section switches with checks, exit button and exit item, greyed-out image switch with reason and notice), stable positions (modes, number widths, disabled buttons), disabling (scroll speed in media mode only, auto-scroll always available), three-state loop button (icons, tooltips, saved), narrow windows (1400 / 700 / 482 everything, 481 / 420 / 360 / 300 / 240 folded into ⋯ in the fixed order, one line, no overflow, separators hidden next to an empty group, ⋯ pop-up right above on hover, rate panel and switches inside ⋯), rate panel (hover, gap, focus, wheel, arrow keys, Esc, click to reset), playback speed for all media incl. later ones, synced and remembered preferences, Space and own play buttons drive auto-scroll, no edge pop-out over a control, running follows playback, book loop in media mode, comic mode plays one file, panel states (selected not dimmed and no outline, unselected dimmed, playing accent progress, equaliser, reduced motion), subtitle containers, last path segment as the file name, blank panel areas drag-scroll',
  );
} finally {
  await t.close();
}
