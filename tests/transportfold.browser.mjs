// 自动滚动（下半）：图片 / 影音模式的折叠、影音模式的跨书循环、未运行时的自动播放与翻屏对齐视频、单文件模式 × 运行。
// 书与辅助函数同 transport.browser.mjs（图片 / 混合模式的运行见那里）。
// 独立临时配置 + OPFS 测试数据；视频、音频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';

const t = await openBrowser({ name: 'transportfold', autoplay: true, media: true, lang: 'en-US', open: false });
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
  await js(`localStorage.setItem('mv2:autoplay','false')`); // 自动播放的规则在后面单独检查
  const storage = (k, v) =>
    js(
      `(()=>{const key='mv2:${k}',v=${JSON.stringify(JSON.stringify(v))};if(v==='null')localStorage.removeItem(key);else localStorage.setItem(key,v);dispatchEvent(new StorageEvent('storage',{key,newValue:v==='null'?null:v,storageArea:localStorage}));})()`,
    );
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

  // 上半的收尾状态：打开 Mix、混合模式。
  await open('Mix');
  await mode('mixed');

  // ---- 图片 / 影音模式的折叠（reader/fold.mjs、core/fold.mjs）：只由滚动模式决定。Mix：01.svg、02 a.wav、03.svg、04 v.webm、05.svg。
  const hidden = () => js('mvCtx.current.pages.map((_,i)=>mvCtx.fold.hidden(i)?1:0).join("")');
  // 图片模式：视频、音频折成一行；图片连续滚动，滚过折叠行不跳段、不停留。
  await mode('comic');
  await wait(async () => (await hidden()) === '01010', 'comic mode folds the media');
  await js('reader.scrollTop=0');
  await delay(300); // 折叠的过渡
  const gap = await js(
    `session().then(m=>{const s=m.view.panes[0].starts;return [s[0]+(s[1]-s[0])*0.8,s[2]+(s[3]-s[2])*0.2];})`,
  );
  await js('record()');
  await space();
  await wait(running, 'runs');
  await wait(
    async () => (await js('rec.map(t=>t+reader.clientHeight/2)')).some((c) => c > gap[1] + 3),
    'reaches the next image',
  );
  await stopped();
  const centres = await js('recOn=false,rec.map(t=>t+reader.clientHeight/2)');
  const passed = centres.filter((c) => c > gap[0] + 3 && c < gap[1] - 3);
  assert.ok(passed.length > 3, 'Scrolls through the folded row, no jump: ' + gap);
  assert.ok(
    passed.every((c, k) => !k || (c >= passed[k - 1] && c - passed[k - 1] < 40)),
    'Steadily',
  );
  // 混合模式：什么都不折叠，音频、视频照常停下播放。
  await mode('mixed');
  await wait(async () => (await hidden()) === '00000', 'mixed: nothing folded');
  await js('reader.scrollTop=0');
  await delay(300);
  await storage('scrollRate', 4);
  await space();
  await wait(async () => (await playing()).join() === '02 a.wav', 'mixed: the audio plays');
  await wait(async () => (await playing()).join() === '04 v.webm', 'mixed: and then the video');
  await stopped();
  await storage('scrollRate', null);
  // 影音模式：图片折叠，只在媒体之间走：音频播完去视频，视频播完本书循环回音频。
  await mode('media');
  await wait(async () => (await hidden()) === '10101', 'media mode folds the images');
  await js('reader.scrollTop=0');
  await delay(300);
  await space();
  await wait(async () => (await playing()).join() === '02 a.wav', 'media mode: the audio plays');
  await js(`el('02 a.wav').currentTime=el('02 a.wav').duration-0.2`);
  await wait(async () => (await playing()).join() === '04 v.webm', 'media mode: then the video');
  await js(`el('04 v.webm').currentTime=el('04 v.webm').duration-0.2`);
  await wait(
    async () => (await playing()).join() === '02 a.wav' && (await js(`el('02 a.wav').currentTime`)) < 1,
    'media mode: the book loop plays the audio again',
  );
  await stopped();
  // 在不符合的书里开始：Tail 只有图片，影音模式下整本折叠，先切到之后第一本符合的书再开始运行。
  await open('Tail');
  await space();
  await wait(
    async () =>
      (await js('bookTitle.textContent')) !== 'Tail' &&
      (await js('mvCtx.fold.fits(mvCtx.current)')) &&
      (await running()),
    'a book that does not fit: moves to a book that fits and runs',
  );
  await stopped();
  // 一本都不符合（阅读列表里只剩 Tail）：按模式提示其他书都没有可看的内容，不开始。
  await open('Tail');
  await js('window.rl0=mvCtx.readingList;mvCtx.readingList=()=>[mvCtx.current]');
  await space();
  await wait(
    () => js(`document.getElementById('notice').textContent==='All other books are folded. Exit Media mode first'`),
    'nothing fits',
  );
  assert.equal(await running(), false);
  await mode('comic');
  await open('Next'); // 只有音频的书：图片模式下整本折叠
  await js('mvCtx.readingList=()=>[mvCtx.current]');
  await js('document.getElementById("notice").textContent=""');
  await space();
  await wait(
    () => js(`document.getElementById('notice').textContent==='All other books are folded. Exit Image mode first'`),
    'nothing fits in Image mode',
  );
  assert.equal(await running(), false);
  await js('mvCtx.readingList=window.rl0');
  await mode('mixed');
  await open('Mix');

  // ---- 影音模式跨书循环：本书的媒体播完后进入下一本有媒体的书（最后一本之后回到第一本）。
  await mode('media');
  await storage('loopMode', 'books');
  assert.ok(await js(`toPage('04 v.webm')`));
  await wait(() => js(`el('04 v.webm')?.readyState>=1`));
  await space();
  await wait(async () => (await playing()).join() === '04 v.webm');
  await js(`el('04 v.webm').currentTime=el('04 v.webm').duration-0.2`);
  await wait(
    async () => (await js('bookTitle.textContent')) === 'Next' && (await playing()).join() === '01 n.wav',
    'next book with media plays',
  );
  await stopped();
  await storage('loopMode', null);
  // 影音模式运行中用户切书：在新书里接着播放（从阅读位置往后的媒体）。
  await open('Mix');
  assert.ok(await js(`toPage('02 a.wav')`));
  await wait(() => js(`el('02 a.wav')?.readyState>=1`));
  await space();
  await wait(async () => (await playing()).join() === '02 a.wav');
  await js(`openBook('Next')`);
  await wait(
    async () => (await js('bookTitle.textContent')) === 'Next' && (await playing()).join() === '01 n.wav',
    'plays on in the book switched to',
  );
  assert.equal(await running(), true);
  await stopped();
  await mode('mixed');

  // ---- 未运行时的自动播放：混合、影音模式下只有视频在滚动停稳时自动播放，音频不会；图片模式下都不自动播放。
  await open('Mix');
  await js(`localStorage.setItem('mv2:autoplay','true')`);
  assert.ok(await js(`toPage('02 a.wav')`));
  await wheel(4);
  await delay(900);
  assert.deepEqual(await playing(), [], 'Audio does not autoplay');
  assert.ok(await js(`toPage('04 v.webm')`));
  await wheel(4);
  await wait(async () => (await playing()).join() === '04 v.webm', 'video autoplays');
  await js(`el('04 v.webm').pause()`);
  // 图片模式：视频、音频被折叠（reader/fold.mjs），没有播放器，不会自动播放，翻屏也就没有视频可对齐。
  await mode('comic');
  await js('reader.scrollTop=0');
  await delay(300);
  assert.equal(
    await js(`!node('04 v.webm')&&mvCtx.fold.hidden(mvCtx.current.pages.findIndex(p=>p.name==='04 v.webm'))`),
    true,
  );
  await wheel(4);
  await delay(900);
  assert.deepEqual(await playing(), [], 'Image mode: no autoplay');
  await mode('mixed');
  // 翻屏对齐：翻过去之后有视频进入播放范围，这一次直接落在视频居中处（一次滑动到位，不越过再校正）；图片模式、自动播放关闭时照常翻一屏。
  const turn = async () => {
    const [vm, h] = await js(`[mid('04 v.webm'),reader.clientHeight]`);
    const from = Math.round(vm - h - 100);
    await js(`reader.scrollTop=${from}`);
    await delay(150);
    await js('record()');
    await key('d', 'KeyD', 68);
    await delay(800); // 翻屏是滑过去的（至多约半秒）
    const seen = await js('recOn=false,rec');
    return { from, plain: from + h - 64, centre: Math.round(vm - h / 2), seen, now: await top() };
  };
  {
    const r = await turn();
    assert.ok(Math.abs(r.now - r.centre) <= 1, 'Lands with the video centred: ' + JSON.stringify([r.now, r.centre]));
    assert.ok(
      r.seen.every((t, k) => t <= r.centre + 1 && (!k || t >= r.seen[k - 1] - 0.5)),
      'In one slide, not a turn and a correction',
    );
    await wait(async () => (await playing()).join() === '04 v.webm', 'and it autoplays');
    await js(`el('04 v.webm').pause()`);
  }
  await js(`localStorage.setItem('mv2:autoplay','false')`);
  {
    const r = await turn();
    assert.equal(r.now, r.plain, 'Autoplay off: a plain screen turn');
  }

  // ---- 单文件模式 × 运行：不连续滚动，按页推进。图片模式按间隔换页（1.0× = 5 秒，间隔 = 5 秒 ÷ 滚动速率；4× 为 1.25 秒），
  // 混合模式图片按间隔、媒体播完再换页，影音模式只在媒体之间切换；手动翻页、暂停后都从当前页重新计时；
  // 运行中切换单文件模式不停止。
  await js(`import('./src/reader/single.mjs').then(m=>{window.S1=m;})`);
  await js(
    `window.trackPages=()=>{window.seenPages=[];window.trackOn=true;const f=()=>{const i=S1.index();if(seenPages.at(-1)!==i)seenPages.push(i);if(trackOn)requestAnimationFrame(f);};f();}`,
  );
  const pg = () => js('S1.index()');
  const onSlot = () =>
    js(
      'session().then(s=>{const i=s.view.position().i;return Math.abs(s.view.panes[0].starts[i]-reader.scrollTop)<1;})',
    );
  const goPage = async (i) => {
    await js(`S1.go(${i})`);
    await wait(async () => (await pg()) === i && (await onSlot()), 'page ' + i);
  };
  await storage('scrollRate', 4);
  await open('Strip');
  await mode('comic');
  await storage('singleFile', true);
  await wait(() => js(`reader.classList.contains('single-file')`), 'single file on');
  await goPage(0);
  {
    await space();
    await wait(running, 'single file: runs');
    const t0 = Date.now(),
      s = await js('sample(700)');
    assert.ok(
      s.every((x) => x[1] === s[0][1]),
      'Single file: no continuous scrolling',
    );
    await wait(async () => (await pg()) === 1, 'next page after the interval');
    const dt = Date.now() - t0;
    assert.ok(dt > 900 && dt < 2600, '4×: about 1.25 s a page: ' + dt);
    assert.ok(await onSlot(), 'Lands on a whole page');
    // 手动翻页不打断运行，从新的一页重新计时。
    await wait(async () => (await pg()) === 2, 'page 2');
    await delay(800);
    await key('d', 'KeyD', 68);
    await wait(async () => (await pg()) === 3, 'turned by hand');
    const t1 = Date.now();
    assert.equal(await running(), true, 'Turning by hand keeps the run going');
    await wait(async () => (await pg()) === 4, 'moves on after a manual turn');
    assert.ok(Date.now() - t1 > 900, 'The interval restarts on the new page: ' + (Date.now() - t1));
    // 暂停：停在这一页；继续：从这一页重新计时。
    await space();
    await wait(async () => !(await running()), 'paused');
    const p = await pg();
    await delay(1600);
    assert.equal(await pg(), p, 'Paused: stays on the page');
    await space();
    const t2 = Date.now();
    await wait(async () => (await pg()) === p + 1, 'resumes');
    assert.ok(Date.now() - t2 > 900, 'Resuming restarts the interval: ' + (Date.now() - t2));
    // 书末：本书循环回到第一页继续。
    await wait(async () => (await pg()) === 7, 'single file: the last page');
    await wait(async () => (await running()) && (await pg()) === 0, 'single file: loop back to the first page');
    await stopped();
    // 跨书循环：到书末进入阅读列表的下一本，从它的第一页接着按页推进。
    await storage('loopMode', 'books');
    const list = await js('listTitles()');
    await open(list.at(-2));
    const n = await js('session().then(s=>s.current.pages.length)');
    await goPage(n - 1);
    await space();
    await wait(
      async () => (await js('bookTitle.textContent')) === list.at(-1) && (await pg()) === 0,
      'single file: the next book from its first page',
    );
    assert.equal(await running(), true, 'Keeps running in the next book');
    await stopped();
    await storage('loopMode', null);
  }
  // 图片模式下跳过视频、音频页（不显示、不播放），到书末回到第一页。
  await open('Mix');
  await goPage(0);
  await js('trackPages()');
  await space();
  await wait(async () => (await js('seenPages')).length >= 4, 'comic: through the images and back');
  await stopped();
  assert.deepEqual((await js('trackOn=false,seenPages')).slice(0, 4), [0, 2, 4, 0], 'Comic: only image pages');
  assert.equal(await js(`!el('02 a.wav')||el('02 a.wav').currentTime===0`), true, 'Comic: the audio does not play');
  // 图片模式从媒体页开始：直接换到后面的图片页。
  await goPage(3);
  await js('trackPages()');
  await space();
  await wait(async () => (await pg()) === 4, 'comic: leaves the video page at once');
  assert.ok(
    (await js('seenPages')).length <= 2 && !(await playing()).length,
    'No interval on the video page, nothing played',
  );
  await stopped();
  await js('trackOn=false');
  // 混合模式：图片按间隔，媒体页停下播放、播完再换页；到书末按本书循环回到第一页。
  await mode('mixed');
  await goPage(0);
  await js('trackPages()');
  await space();
  await wait(async () => (await pg()) === 1 && (await playing()).join() === '02 a.wav', 'mixed: plays the audio page');
  await delay(1500);
  assert.equal(await pg(), 1, 'Stays on the media page while it plays');
  await js(`el('02 a.wav').currentTime=el('02 a.wav').duration-0.2`);
  await wait(async () => (await pg()) === 2, 'next page after the audio ends');
  await wait(async () => (await pg()) === 3 && (await playing()).join() === '04 v.webm', 'mixed: plays the video page');
  await wait(async () => (await js('seenPages')).length >= 6, 'mixed: loops back');
  await stopped();
  assert.deepEqual(
    (await js('trackOn=false,seenPages')).slice(0, 6),
    [0, 1, 2, 3, 4, 0],
    'Every page in order, then the first',
  );
  // 影音模式：只在媒体之间切换，切到下一个媒体所在的页。
  await mode('media');
  await goPage(0);
  await js('trackPages()');
  await space();
  await wait(async () => (await pg()) === 1 && (await playing()).join() === '02 a.wav', 'media: the first media page');
  await js(`el('02 a.wav').currentTime=el('02 a.wav').duration-0.2`);
  await wait(async () => (await pg()) === 3 && (await playing()).join() === '04 v.webm', 'media: the next media page');
  assert.ok(await onSlot(), 'On the whole page');
  await js(`el('04 v.webm').currentTime=el('04 v.webm').duration-0.2`);
  await wait(
    async () => (await pg()) === 1 && (await playing()).join() === '02 a.wav',
    'media: after the last media, the first again',
  );
  await stopped();
  assert.deepEqual(await js('trackOn=false,seenPages'), [0, 1, 3, 1], 'Only media pages');
  await mode('comic');
  // 运行中进入、退出单文件模式不停止运行：进入后按页推进，退出后接着连续滚动。
  await open('Strip');
  await storage('singleFile', false);
  await wait(() => js(`!reader.classList.contains('single-file')`), 'single file off');
  await storage('scrollRate', 1);
  await js('reader.scrollTop=0');
  await space();
  await wait(async () => (await top()) > 5, 'strip runs');
  await js(`${B('single')}.click()`);
  await wait(() => js(`reader.classList.contains('single-file')`), 'single file on while running');
  await storage('scrollRate', 4);
  await delay(300);
  assert.equal(await running(), true, 'Entering single file mode keeps the run going');
  {
    const p = await pg(),
      s = await js('sample(500)');
    assert.ok(s.every((x) => x[1] === s[0][1]) && (await onSlot()), 'Now page by page');
    await wait(async () => (await pg()) === p + 1, 'turns pages while running');
  }
  await js(`${B('single')}.click()`);
  await wait(() => js(`!reader.classList.contains('single-file')`), 'single file off while running');
  {
    await storage('scrollRate', 1);
    const t3 = await top();
    assert.equal(await running(), true, 'Leaving single file mode keeps the run going');
    await wait(async () => (await top()) > t3 + 5, 'scrolls again');
  }
  await stopped();
  await mode('mixed');
  t.pass(
    'folding by scroll mode (comic folds media, media folds images, a book that does not fit, nothing fits), media mode book loop and across books, autoplay only for videos and not in comic mode, screen turns land on a video, single file mode runs page by page (interval, manual turns, pause, loop, across books, comic skips media pages / mixed / media, toggling while running)',
  );
} finally {
  await t.close();
}
