// 自动滚动（上半）：图片模式只匀速滚动、混合模式的滚动与停下播放、暂停与继续、书末的循环（本书 / 跨书）、手动操作不打断运行、低速不卡住。
// 图片 / 影音模式的折叠、未运行时的自动播放、单文件模式 × 运行见 transportfold.browser.mjs（拆成两个文件，并行时不拖长总时间）。
// 独立临时配置 + OPFS 测试数据；视频、音频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';

const t = await openBrowser({ name: 'transport', autoplay: true, media: true, lang: 'en-US', open: false });
const { cdp, js, wait, delay, shot, tap, origin } = t;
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
  await cdp('Page.navigate', { url: origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  const helpers = `window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.el=name=>node(name)?.querySelector('video,audio');
    window.mid=name=>{const n=node(name);return n.offsetTop+n.offsetHeight/2;};
    window.toPage=async name=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
      const want=n.offsetTop+n.offsetHeight/2-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight/2-reader.clientHeight/2-want)<1)return true;}
      reader.scrollTop=want;await frame();}return false;};
    // 记录每一帧的 scrollTop（rec.on 为真时）。
    window.record=()=>{window.rec=[];window.recOn=true;const f=()=>{rec.push(reader.scrollTop);if(recOn)requestAnimationFrame(f);};requestAnimationFrame(f);};
    window.sample=ms=>new Promise(r=>{const out=[],t0=performance.now();const f=t=>{out.push([t,reader.scrollTop]);t-t0<ms?requestAnimationFrame(f):r(out);};requestAnimationFrame(f);});
    window.session=()=>import('./src/reader/session.mjs');
    window.openBook=async title=>{const s=await session(),{books}=await import('./src/core/books.mjs');s.select([...books.values()].find(b=>b.title===title));};
    window.listTitles=async()=>{const s=await session();return s.readingList(s.current).map(b=>b.title);};`;
  await js(helpers);
  // 书：Strip（8 张矮图）、Tail（3 张矮图）、Mix（图、音频、高图、视频、高图）、Next（一段音频）。
  await js(`(async()=>{const root=await navigator.storage.getDirectory();
    const svg=(w,h,c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/><circle cx="50%" cy="50%" r="20%" fill="#fff"/></svg>'],{type:'image/svg+xml'});
    const strip=await root.getDirectoryHandle('Strip',{create:true});for(let i=0;i<8;i++)await mvMedia.write(strip,'0'+i+'.svg',svg(600,300,'hsl('+i*40+',50%,40%)'));
    const tail=await root.getDirectoryHandle('Tail',{create:true});for(let i=0;i<3;i++)await mvMedia.write(tail,'0'+i+'.svg',svg(600,300,'#455'));
    const mix=await root.getDirectoryHandle('Mix',{create:true});
    await mvMedia.write(mix,'01.svg',svg(600,300,'teal'));await mvMedia.write(mix,'02 a.wav',mvMedia.wav({seconds:2}));
    await mvMedia.write(mix,'03.svg',svg(600,900,'#534'));await mvMedia.write(mix,'04 v.webm',await mvMedia.webm({seconds:1.5,width:320,height:180}));
    await mvMedia.write(mix,'05.svg',svg(600,900,'#345'));
    const nx=await root.getDirectoryHandle('Next',{create:true});await mvMedia.write(nx,'01 n.wav',mvMedia.wav({seconds:1}));})()`);
  // 添加文件夹：点「添加」后若出现添加对话框（确认后才导入），点它的默认确认按钮；两种流程都能过。
  const addFolder = async (name) => {
    await js(
      `(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle(${JSON.stringify(name)});window.showDirectoryPicker=async()=>d;
      const b=[...document.querySelectorAll('#empty [data-act="folder"],#bar [data-act="folder"],#shelf [data-act="folder"]')].find(b=>b.offsetParent)||document.querySelector('#bar [data-act="folder"]')||document.querySelector('#shelf [data-act="folder"]');b.click();})()`,
    );
    await wait(
      () =>
        js(
          `(()=>{const d=document.getElementById('addDialog');if(d?.open){(d.querySelector('#addMany')||d.querySelector('button[autofocus]'))?.click();return false;}return bookTitle.textContent===${JSON.stringify(name)};})()`,
        ),
      'added ' + name,
    );
  };
  for (const name of ['Strip', 'Tail', 'Mix', 'Next']) await addFolder(name);
  await js(`mvCtx.put('autoplay',false)`); // 自动播放的规则在后面单独检查
  // 播放设置是各窗口独立的运行时类偏好：直接用本窗口的设置函数（null：回到默认值）。
  const SETTER = { playMode: 'setMode', scrollRate: 'setScrollRate', singleFile: 'setSingle', loopMode: 'setLoop' };
  const storage = (k, v) => js(`mvCtx.transport.${SETTER[k]}(${JSON.stringify(v)})`);
  const B = (id) => `document.querySelector('#controlbar [data-id="${id}"]')`;
  const running = async () => (await js(`${B('play')}.getAttribute('aria-pressed')`)) === 'true';
  // Shift+空格 = 总控栏的「自动滚动」；不带 Shift 的空格在文件栏是媒体时只播放 / 暂停它（见 background.browser.mjs）。
  const space = () => key(' ', 'Space', 32, { modifiers: 8 });
  const top = () => js('reader.scrollTop');
  const maxTop = () => js('reader.scrollHeight-reader.clientHeight');
  const H = () => js('reader.clientHeight');
  const mode = (m) => js(`${B('mode-' + m)}.click()`);
  const open = async (title) => {
    await js(`openBook(${JSON.stringify(title)})`);
    await wait(() => js(`bookTitle.textContent===${JSON.stringify(title)}`), 'opened ' + title);
    await js('reader.focus()');
  };
  const playing = () =>
    js(`[...reader.querySelectorAll('video,audio')].filter(m=>!m.paused).map(m=>m.closest('.page').dataset.name)`);
  const centred = (name) =>
    js(
      `!!node(${JSON.stringify(name)})&&Math.abs(mid(${JSON.stringify(name)})-reader.scrollTop-reader.clientHeight/2)<2`,
    );
  const text = () => js(`document.getElementById('notice').textContent`);
  const stopped = async () => {
    if (await running()) await space();
    await wait(async () => !(await running()), 'stopped');
  };
  const [rx, ry] = await center('#reader');
  const wheel = (deltaY) => cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: rx, y: ry, deltaX: 0, deltaY });

  // ---- 图片模式。按下播放匀速向下滚动：1.0× = 每秒视窗高度的 10%；低速下也在走、不倒退、每帧不跳；运行状态与大播放键一致。
  await open('Strip');
  await mode('comic');
  await js('reader.scrollTop=0');
  await space();
  await wait(running, 'comic runs');
  const rate = (s) => (s.at(-1)[1] - s[0][1]) / ((s.at(-1)[0] - s[0][0]) / 1000);
  {
    const h = await H(),
      s = await js('sample(1200)');
    assert.ok(
      s.every((x, k) => !k || x[1] >= s[k - 1][1]),
      'Scrolls down only',
    );
    const v = rate(s);
    assert.ok(v > h * 0.1 * 0.6 && v < h * 0.1 * 1.4, '1.0× ≈ 10% of the view per second: ' + v + ' / ' + h);
    await storage('scrollRate', 0.25);
    const slow = await js('sample(2000)'),
      vs = rate(slow),
      steps = slow.slice(1).map((x, k) => x[1] - slow[k][1]);
    assert.ok(vs > h * 0.025 * 0.5 && vs < h * 0.025 * 1.5, '0.25× keeps moving: ' + vs);
    assert.ok(Math.min(...steps) >= 0 && Math.max(...steps) <= 1, 'Low speed: whole pixels, never backwards: ' + steps);
  }
  // 暂停：停在原处；继续：从原处接着走。
  await space();
  await wait(async () => !(await running()), 'paused');
  const t0 = await top();
  await delay(500);
  assert.equal(await top(), t0, 'Paused: stays put');
  await storage('scrollRate', 1);
  await space();
  await wait(async () => (await running()) && (await top()) > t0, 'resumes from where it was');
  assert.ok((await top()) - t0 < 60, 'No jump on resume');
  // 运行中手动滚动、翻屏不停止运行，从新位置继续。
  await wheel(240);
  await delay(400);
  assert.equal(await running(), true, 'Wheel does not stop the run');
  let t1 = await top();
  await wait(async () => (await top()) > t1 + 5, 'continues after the wheel');
  await key('d', 'KeyD', 68);
  await delay(100);
  t1 = await top();
  assert.equal(await running(), true, 'Turning a screen does not stop the run');
  await wait(async () => (await top()) > t1 + 5, 'continues after turning');
  await key('w', 'KeyW', 87, { hold: true }); // 按住 W 往回滚（与自动滚动共用推进逻辑），松开后接着往下
  await delay(400);
  await up('w', 'KeyW', 87);
  t1 = await top();
  assert.equal(await running(), true, 'Holding W does not stop the run');
  await wait(async () => (await top()) > t1 + 5, 'continues after holding W');
  // 窗口宽度变化：正文重排，视窗中央的内容不跳，运行继续。
  {
    const anchor = () =>
      js(
        'session().then(s=>{const a=s.view.anchor(),b=s.current;return a?b.pages.findIndex(p=>p.name===a.name)+a.f:0;})',
      );
    const a0 = await anchor();
    await cdp('Emulation.setDeviceMetricsOverride', { width: 640, height: 900, deviceScaleFactor: 1, mobile: false });
    await delay(400);
    const a1 = await anchor();
    assert.ok(a1 >= a0 - 0.02 && a1 - a0 < 0.5, 'Centre content stays through a resize: ' + a0 + ' → ' + a1);
    assert.equal(await running(), true);
    await wide();
    await delay(300);
  }
  // 书末：本书循环（默认）回到书首继续，不停止。
  await js('record()');
  await storage('scrollRate', 4);
  await wait(async () => (await top()) < 200, 'book loop: back to the start');
  {
    const m = await maxTop();
    assert.ok(
      (await js('recOn=false,rec')).some((t) => Math.abs(t - m) <= 1),
      'Reached the end first',
    );
  }
  assert.equal(await running(), true, 'Keeps running');
  await stopped();

  // ---- 跨书循环：到书末进入阅读列表的下一本，从书首继续；最后一本之后回到第一本。图片模式跳过没有图片的书（Next 只有音频）。
  await storage('loopMode', 'books');
  {
    const list = await js('listTitles()');
    assert.ok(list.length === 4 && list.at(-2) !== 'Next', 'Reading list: ' + list);
    await open(list.at(-2));
    await mode('comic');
    await js('reader.scrollTop=reader.scrollHeight');
    await space();
    await wait(() => js(`bookTitle.textContent===${JSON.stringify(list.at(-1))}`), 'next book');
    assert.equal(await running(), true, 'Keeps running in the next book');
    assert.ok((await top()) < 300, 'From the top of the next book');
    await stopped();
    // 最后一本之后回到第一本（图片模式下第一本有图片的书）。
    const last = list.at(-1),
      first = list.find((t) => t !== 'Next');
    assert.notEqual(last, 'Next');
    await open(last);
    await mode('comic');
    await js('reader.scrollTop=reader.scrollHeight');
    await js(
      `window.titles=[];new MutationObserver(()=>titles.push(bookTitle.textContent)).observe(bookTitle,{childList:true,characterData:true,subtree:true})`,
    );
    await space();
    await wait(() => js(`titles.includes(${JSON.stringify(first)})`), 'loop: the first book');
    assert.equal(await running(), true);
    assert.equal(await js(`titles.includes('Next')`), false, 'Image mode skips a book without images');
    await stopped();
  }
  await storage('loopMode', null);
  // 本书循环：到书末回到书首，不进入别的书。
  await open('Tail');
  await js('reader.scrollTop=reader.scrollHeight');
  await js('record()');
  await space();
  await wait(async () => (await top()) < 50, 'book loop: back to the start of the same book');
  assert.equal(await js('bookTitle.textContent'), 'Tail');
  await stopped();
  await js('recOn=false');
  // 运行中用户切书：在新书里（从它的阅读位置）照常运行。
  await js('reader.scrollTop=0');
  await delay(400); // 阅读位置去抖保存
  await storage('scrollRate', 1);
  await open('Strip');
  await js('reader.scrollTop=0');
  await space();
  await wait(running);
  await js(`openBook('Tail')`);
  await wait(() => js(`bookTitle.textContent==='Tail'`));
  await delay(500);
  assert.equal(await running(), true, 'Switching books keeps the run going');
  await stopped();
  // 混合模式下纯图片的书：空格同样开始滚动；影音模式下没有媒体则没有效果。
  await open('Strip');
  await mode('mixed');
  await js('reader.scrollTop=0');
  await space();
  await wait(async () => (await running()) && (await top()) > 5, 'mixed mode scrolls a book of images');
  await stopped();
  // 影音模式下没有媒体的书：先切到之后第一本有视频、音频的书再开始（reader/fold.mjs 的 fits / next）。
  await mode('media');
  await space();
  await wait(
    async () => (await js('bookTitle.textContent')) !== 'Strip' && (await running()),
    'media mode moves to a book with media',
  );
  assert.ok(await js('mvCtx.fold.fits(mvCtx.current)'), 'The new book has media');
  await stopped();
  await mode('mixed');

  // ---- 图片模式只匀速滚动：不停靠、不播放媒体，也不在图片段之间跳段（视频、音频由折叠收起，reader/fold.mjs）；到书末按本书循环回到书首。
  await open('Mix');
  await mode('comic');
  await storage('scrollRate', 4);
  await js('reader.scrollTop=0');
  await delay(200);
  {
    for (const n of ['05.svg', '01.svg']) assert.ok(await js(`toPage('${n}')`));
    await js('reader.scrollTop=0');
    await delay(200);
    const m = await maxTop();
    await js('record()');
    await space();
    await wait(async () => {
      const r = await js('rec');
      const i = r.findIndex((t) => t >= m - 1);
      return i >= 0 && r.slice(i).some((t) => t < 5);
    }, 'comic: steadily to the end, then back to the start');
    await stopped();
    const r = await js('recOn=false,rec'),
      end = r.findIndex((t) => t >= m - 1),
      run = r.slice(0, end + 1),
      steps = run.slice(1).map((t, k) => t - run[k]);
    assert.ok(
      steps.every((d) => d >= 0 && d < 40), // 4×：每帧约 6 像素，帧间隔上限 MAX_DT 时 36 像素；跳段是几百像素
      'One steady scroll over images and media alike, no jumps: ' + Math.max(...steps),
    );
    assert.ok(run.filter((t, k) => k && t === run[k - 1]).length < run.length / 4, 'No holds');
    assert.deepEqual(await playing(), [], 'Image mode plays nothing');
    assert.equal(
      await js(`[...reader.querySelectorAll('video,audio')].every(m=>m.currentTime===0)`),
      true,
      'No media touched',
    );
  }
  await storage('scrollRate', 1);
  await mode('mixed');

  // ---- 混合模式：匀速滚动，媒体到视窗中央停住播放，播完接着滚；暂停 = 暂停正在播放的媒体，继续从原处接着；书末按本书循环回到开头。
  await open('Mix');
  await storage('scrollRate', 4);
  await js('reader.scrollTop=0');
  await space();
  await wait(async () => (await playing()).join() === '02 a.wav' && (await centred('02 a.wav')), 'stops at the audio');
  assert.equal(await running(), true);
  t1 = await top();
  await delay(300);
  assert.equal(await top(), t1, 'Does not scroll while the media plays');
  await shot('transport-mixed');
  await space();
  await wait(async () => !(await playing()).length && !(await running()), 'pause pauses the media');
  const at = await js(`el('02 a.wav').currentTime`);
  await delay(300);
  await space();
  await wait(async () => (await playing()).join() === '02 a.wav' && (await running()), 'resumes the same media');
  assert.ok((await js(`el('02 a.wav').currentTime`)) >= at - 0.05, 'From where it was paused');
  await wait(async () => (await playing()).join() === '04 v.webm' && (await centred('04 v.webm')), 'next: the video');
  await wait(
    async () => (await playing()).join() === '02 a.wav' && (await centred('02 a.wav')),
    'book loop: back to the first media',
  );
  assert.equal(await running(), true);
  await stopped();
  // 单文件循环：停下来播的媒体播完重新播放，不往下滚。
  await storage('loopMode', 'file');
  await js('reader.scrollTop=0');
  await space();
  await wait(async () => (await playing()).join() === '02 a.wav', 'file loop: plays the audio');
  await js(`el('02 a.wav').currentTime=el('02 a.wav').duration-0.2`);
  await wait(
    async () => (await playing()).join() === '02 a.wav' && (await js(`el('02 a.wav').currentTime`)) < 1,
    'file loop: the same media again',
  );
  assert.equal(await top(), t1, 'Does not scroll on');
  await stopped();
  await storage('loopMode', null);
  // 正在播放的媒体被用户滚出视窗：停播，从新位置接着滚（下一个停靠点是视频）。
  await js('reader.scrollTop=0');
  await space();
  await wait(async () => (await playing()).join() === '02 a.wav', 'plays the audio');
  await js('reader.scrollTop+=reader.clientHeight*0.8');
  t1 = await top();
  await wait(
    async () => (await js(`!el('02 a.wav')||el('02 a.wav').paused`)) && (await top()) > t1 + 20,
    'moves on from the new place',
  );
  assert.equal(await running(), true);
  await wait(async () => (await playing()).join() === '04 v.webm', 'then plays the video');
  await stopped();
  // 单个媒体自己的播放键：后台播放（成为当前曲目，不在视窗中央的也是），不启动自动滚动；播完按播放列表接着播下一个，
  // 它在眼前、刚点过（不必等正文停稳），正文跟到下一个（follow.mjs）。
  assert.ok(await js(`toPage('02 a.wav')`));
  await wait(() => js(`el('02 a.wav')?.readyState>=1`));
  await js('reader.scrollTop-=120'); // 不在视窗中央的也是
  await tap('#reader .page[data-name="02 a.wav"] .mv-play');
  await wait(async () => (await playing()).join() === '02 a.wav', 'own play button plays');
  assert.equal(await running(), false, 'Its own play button does not start auto-scroll');
  t1 = await top();
  await js(`el('02 a.wav').currentTime=el('02 a.wav').duration-0.2`);
  await wait(
    () => js(`el('02 a.wav').paused&&[...document.querySelectorAll('video,audio')].some(m=>!m.paused)`),
    'the play list moves on after it ends (also right after it last ended)',
  );
  assert.equal(await running(), false, 'Without auto-scroll');
  await wait(
    () => js(`!mvCtx.motion.sliding&&mvCtx.media.focus()?.page.name===mvCtx.media.queue.track()?.page.name`),
    'the reader follows to the next track',
  );
  await js(`mvClearQueue()`);
  await wait(() => js(`![...document.querySelectorAll('video,audio')].some(m=>!m.paused)`), 'stopped');

  t.pass(
    'comic mode scrolls at 10% of the view per second at 1.0× (low speed keeps moving in whole pixels), pause / resume in place, wheel / turning / holding W / resizing keep the run going, book loop wraps at the end, cross-book loop moves to the next book and from the last to the first (comic mode skips books without images), switching books keeps running, Space in a book of images, comic mode only scrolls steadily (no stops, no jumps between image runs, touches no media), mixed mode stops and plays media at the centre and moves on, pause resumes the same media, book loop back to the first media, file loop replays the media, a media scrolled away lets the run continue, own play button',
  );
} finally {
  await t.close();
}
