// 文件行与选中媒体：文件行（一行 44px：图片是居中的文件名 + 右端的「添加书签」「标记范围」「设置为封面」；视频、音频是 播放键 + 进度条 + 时间，时间悬停时换成快退 / 快进）、
// 媒体功能面板（悬停或聚焦播放键 / 时间弹出：字幕、书签、全屏、文件名定位等，各控件的细节见 mediapanel.browser.mjs）、当前文件（选中的媒体，否则视窗中心所在的页）、
// 各宽度下一行不溢出（进度条让出宽度、时间最窄时收起、图片文件名省略中间）、选中 / 未选中的外观（未选中视频的压暗、视窗中心与悬停的视频）、阶梯音柱、书签标记、设置为封面、视频全屏（居中、不混入其他页）、只在显示时更新。
// 独立临时配置 + OPFS 测试数据；视频、音频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
const t = await openBrowser({
  name: 'filebar',
  size: '1280,900',
  autoplay: true,
  media: true,
  lang: 'en-US',
  open: false,
});
const { cdp, js, wait, delay, shot, move, click, tap, settled } = t;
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
  const size = (width, height = 900) =>
    cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await size(1280);
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `localStorage.setItem('mv2:autoplay','false');`,
  });
  await cdp('Page.navigate', { url: t.origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.el=name=>node(name)?.querySelector('video,audio');
    window.toPage=async(name,f=0.5)=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
      const want=n.offsetTop+n.offsetHeight*f-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight*f-reader.clientHeight/2-want)<1)return true;}
      reader.scrollTop=want;await frame();}return false;};
    window.box=el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    window.fb=()=>{const f=document.getElementById('filebar'),q=s=>f.querySelector(s),vis=e=>!!e&&e.isConnected&&getComputedStyle(e).visibility!=='hidden'&&!!e.offsetParent,tools=q('.fb-head-tools');
      const slots=Object.fromEntries([...q('.fb-head').querySelectorAll('[data-slot]')].map(b=>[b.dataset.slot,{disabled:b.disabled,label:b.getAttribute('aria-label'),pressed:b.getAttribute('aria-pressed'),box:box(b)}]));
      return {name:q('.fb-name').textContent,title:q('.fb-name .mid-name')?.title??null,headShown:vis(q('.fb-head')),lineShown:vis(q('.fb-line')),play:q('.fb-play').getAttribute('aria-label'),playOff:q('.fb-play').disabled,
        time:q('.fb-time .mv-clock').textContent,fill:getComputedStyle(q('.mv-fill')).backgroundColor,marks:q('.mv-bar').querySelectorAll('.mv-mk').length,
        places:[...tools.children].map(c=>c.dataset.slot),placeBoxes:[...tools.children].map(c=>box(c)),tools:box(tools),slots,
        row:box(f),head:box(q('.fb-head')),line:box(q('.fb-line')),bar:box(q('.mv-bar')),nameBox:box(q('.fb-name')),playBox:box(q('.fb-play')),timeBox:box(q('.fb-time')),
        timeShown:vis(q('.fb-time')),noTime:q('.fb-line').classList.contains('no-time'),scroll:[f.scrollWidth,f.clientWidth],zones:box(controlbar.querySelector('.cb-row'))};};
    window.dimOf=name=>getComputedStyle(node(name).querySelector('video')).filter;
    window.look=name=>{const n=node(name),v=n.querySelector('video'),c=n.querySelector('.mv-card'),big=n.querySelector('.mv-big'),a=c?.querySelector('.mv-art');
      return {selected:n.classList.contains('selected'),playing:n.classList.contains('playing'),dim:getComputedStyle(v??c).filter,
        art:a?getComputedStyle(a).filter:null,big:big?getComputedStyle(big).opacity:null,bigShown:big?getComputedStyle(big).display!=='none':false,
        after:getComputedStyle(n,'::after').content,outline:getComputedStyle(n).outlineStyle,ring:c?getComputedStyle(c).boxShadow:null,
        border:c?getComputedStyle(c).borderTopColor:null,shell:!!n.querySelector('.mv-shell')&&!c,title:!!n.querySelector('.mv-title'),
        controls:n.querySelectorAll(':scope>.mv-shell,:scope>.mv-title,:scope>.mv-pop').length};};`);
  // 一本混排的书：图片、视频（两个字幕）、音频、播不了的媒体、图片、竖的视频、图片。文件名很长，验证中间省略与悬停提示。
  const LONG = '02 a rather long video file name for the file bar.webm';
  await js(`(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Bar',{create:true});
    const svg=(w,h,c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});
    await mvMedia.write(dir,'01.svg',svg(600,900,'teal'));
    await mvMedia.write(dir,${JSON.stringify(LONG)},await mvMedia.webm({seconds:4,width:320,height:180}));
    const srt='1\\n00:00:00,000 --> 00:00:09,000\\nHello\\n';
    await mvMedia.write(dir,'02 a rather long video file name for the file bar.srt',new Blob([srt]));
    await mvMedia.write(dir,'02 a rather long video file name for the file bar.zh.srt',new Blob([srt.replace('Hello','Ni hao')]));
    await mvMedia.write(dir,'03 song.wav',mvMedia.wav({seconds:9}));
    await mvMedia.write(dir,'04 broken.mp4',new Blob([new Uint8Array(4096).fill(7)]));
    await mvMedia.write(dir,'05.svg',svg(600,900,'purple'));
    await mvMedia.write(dir,'06 tall.webm',await mvMedia.webm({seconds:2,width:180,height:320}));
    await mvMedia.write(dir,'07.svg',svg(600,900,'#345'));
    await mvMedia.write(dir,'07 an extremely long image file name that has to be shortened in the middle.svg',svg(600,900,'#456'));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js(`!!document.querySelector('#reader .page[data-name="01.svg"]')`), 'book opened');
  const showBar = async (on = true) => {
    await wait(() => js(`!controlbar.classList.contains('leaving')`), 'fade finished');
    if ((await js('!controlbar.hidden')) !== on) await key('t', 'KeyT', 84);
    await wait(
      () =>
        js(`!controlbar.hidden===${on}&&!controlbar.classList.contains('leaving')&&!controlbar.getAnimations().length`),
      'control bar ' + on,
    );
    await js('frame()');
  };

  const STEM = '02 a rather long video file name for the file bar';
  const hover = async (sel) => {
    const [x, y] = await center(sel);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  };
  const away = () => cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 120 });
  // 指针进过总控栏后移开，总控栏随之收起：等它收起再按 T 显示（按 T 打开的不随指针收起）。
  const reshow = async () => {
    await wait(() => js('controlbar.hidden'), 'control bar hides after the pointer leaves');
    await showBar();
  };
  // 媒体功能面板：悬停播放键或时间弹出（top layer 的 popover，在文件行上方）；里面的按钮 data-id 都带 mp- 前缀。
  const MP = (id) => `document.querySelector('.mp [data-id="mp-${id}"]')`;
  const panelOpen = () => js(`!!document.querySelector('.mp:popover-open')`);
  const openPanel = async (trigger = 'play') => {
    await hover(trigger === 'time' ? '#filebar .fb-time' : '#filebar .fb-play');
    await wait(panelOpen, 'the media panel opens on hover');
    await js('frame()');
  };
  // 指针移到文件行的进度条上（仍在总控栏里）：面板收起，总控栏不收。
  const closePanel = async () => {
    await hover('#filebar .mv-bar');
    await wait(async () => !(await panelOpen()), 'the media panel closes when the pointer leaves the triggers');
  };

  // ---- 文件行在总控栏里三区那一行的上方、同宽，随总控栏显示 / 收起；恒为一行（44px）。
  await js(`toPage('01.svg')`);
  await showBar();
  let s = await js('fb()');
  assert.equal(await js('filebar.hidden'), false);
  assert.ok(
    s.row.bottom <= s.zones.top + 1 && Math.abs(s.row.width - s.zones.width) < 1,
    'File row above the three zones, same width',
  );
  // 图片：文件名在行的正中（不带扩展名，完整路径在提示），右端三个按钮：添加书签、标记范围、设置为封面；没有播放行，没有固定、画中画、全屏。
  assert.deepEqual([s.name, s.title], ['01', '01.svg']);
  assert.deepEqual([s.headShown, s.lineShown], [true, false], 'The name row, not the playback row');
  assert.equal(s.head.height, 44, 'One row of 44px');
  assert.deepEqual(s.places, ['bookmark', 'section', 'cover']);
  const mid = (b) => Math.round((b.left + b.right) / 2);
  const packed = (st) =>
    st.placeBoxes.every((b, i, a) => i === 0 || Math.abs(b.left - a[i - 1].right) <= 2.5) &&
    Math.abs(st.placeBoxes.at(-1).right - st.head.right) <= 12 &&
    st.placeBoxes.every((b) => Math.abs(b.top + b.height / 2 - (st.head.top + st.head.height / 2)) < 2);
  assert.ok(packed(s), 'Buttons packed at the right end of the row: ' + JSON.stringify(s.placeBoxes));
  assert.ok(
    Math.abs(mid(s.nameBox) - mid(s.head)) <= 1,
    'Name centred in the row: ' + JSON.stringify([s.nameBox, s.head]),
  );
  assert.deepEqual(
    [s.slots.bookmark.label, s.slots.section.label, s.slots.cover.label],
    ['Add bookmark', 'Mark range', 'Set as cover'],
  );
  assert.equal(
    await js(
      `!!filebar.querySelector('.fb-head [data-slot="subs"],.fb-head [data-slot="full"],.fb-head [data-slot="deck"],[data-head]')`,
    ),
    false,
    'No subtitles, fullscreen, picture-in-picture or pin button in the row',
  );
  assert.equal(await js('mvCtx.fileBar.addHead'), undefined, 'The title-row registry is gone');
  // 标记范围的按钮用普通颜色（与添加书签相同）；有前置标记时图标的左半边才是 --virt（见 range 测试）。
  assert.equal(
    await js(`getComputedStyle(filebar.querySelector('.fb-head [data-slot="section"] .i')).color`),
    await js(`getComputedStyle(filebar.querySelector('.fb-head [data-slot="bookmark"] .i')).color`),
  );
  const imageMid = { name: s.nameBox, zones: s.zones, row: s.row };
  await shot('filebar-image');

  // ---- 视窗中心换成视频：一行（44px）：播放键、进度条、时间；不显示文件名与按钮（在面板里）。
  await js(`toPage(${JSON.stringify(LONG)})`);
  await wait(() => js(`fb().name===${JSON.stringify(STEM)}`), 'file row follows the centre page');
  await wait(() => js(`fb().time.endsWith('0:04')`), 'duration');
  s = await js('fb()');
  assert.deepEqual([s.headShown, s.lineShown], [false, true], 'The playback row, not the name row');
  assert.equal(s.line.height, 44, 'One row of 44px');
  assert.equal(s.row.height, imageMid.row.height, 'The same height as for an image');
  assert.deepEqual(s.zones, imageMid.zones, 'The row of zones stays put when the row changes kind');
  assert.equal(s.playBox.width, 40, 'The round play button');
  assert.ok(
    s.playBox.right <= s.bar.left + 0.5 && s.bar.right <= s.timeBox.left + 0.5,
    'Play button, progress bar, time in a row: ' + JSON.stringify([s.playBox, s.bar, s.timeBox]),
  );
  assert.ok(
    [s.playBox, s.bar, s.timeBox].every((b) => Math.abs(b.top + b.height / 2 - (s.line.top + s.line.height / 2)) < 2),
    'Centred vertically in the row',
  );
  assert.ok(s.bar.width > s.row.width * 0.5, 'The progress bar takes most of the row: ' + s.bar.width);
  assert.equal(s.play, 'Play');
  assert.match(s.time, /^0:00 \/ 0:04$/);
  // 视频画面内没有浮动控件：只有画面、字幕容器和大播放键。
  await settled();
  let v = await js(`look(${JSON.stringify(LONG)})`);
  assert.deepEqual([v.shell, v.title, v.controls], [false, false, 0], 'No controls inside the video picture');
  assert.deepEqual(
    await js(`[...node(${JSON.stringify(LONG)}).children].map(c=>c.className||c.tagName.toLowerCase())`),
    ['video', 'mv-subs', 'mv-big', 'mv-fail'],
  );
  // 未选中：压暗 + 大播放键；阅读焦点所在的视频是普通的压暗程度，大播放键是强调色。没有强调色外框。
  await wait(() => js(`dimOf(${JSON.stringify(LONG)})==='brightness(0.55)'`), 'focused video: usual dimming');
  v = await js(`look(${JSON.stringify(LONG)})`);
  assert.deepEqual([v.selected, v.big, v.after], [false, '1', 'none']);
  assert.deepEqual(
    await js(
      `(s=>[node(${JSON.stringify(LONG)}).classList.contains('mv-focus'),s.backgroundColor,s.color])(getComputedStyle(node(${JSON.stringify(LONG)}).querySelector('.mv-big')))`,
    ),
    [true, 'rgb(255, 122, 89)', 'rgb(23, 24, 28)'],
    'Marked as the reading focus: big play button filled in (accent disc, dark triangle)',
  );
  await shot('filebar-video');

  // ---- 字幕按钮在媒体面板底部，作用于文件行显示的媒体：两个字幕时弹出菜单，再点一次收起；菜单开着（指针移进菜单）时面板不收起。
  await openPanel();
  await shot('filebar-panel');
  await wait(() => js(`!${MP('subs')}.disabled`), 'subtitle button enabled for the video');
  assert.equal(await js(`${MP('subs')}.getAttribute('aria-haspopup')`), 'menu');
  assert.equal(await js(`${MP('subs')}.getAttribute('aria-pressed')`), 'true', 'Subtitles on');
  await tap('.mp [data-id="mp-subs"]');
  await wait(
    () =>
      js(
        `document.querySelector('.mv-subs-pop').matches(':popover-open')&&${MP('subs')}.getAttribute('aria-expanded')==='true'`,
      ),
    'subtitle menu',
  );
  assert.equal(await js(`document.querySelectorAll('.mv-subs-pop button').length`), 3);
  {
    const [x, y] = await center('.mv-subs-pop button');
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); // 离开面板、进入菜单
    await delay(500);
    assert.equal(await panelOpen(), true, 'The panel stays while its menu is open');
  }
  await tap('.mp [data-id="mp-subs"]');
  await wait(
    () => js(`!document.querySelector('.mv-subs-pop').matches(':popover-open')`),
    'menu closes on a second click',
  );
  assert.equal(await panelOpen(), true, 'The panel is still open after the menu closes with the pointer on it');

  // ---- 文件栏的播放键：等同媒体自己的播放键，选中并播放；选中后不压暗、没有大播放键、没有描边。
  await tap('#filebar .fb-play');
  await wait(() => js(`look(${JSON.stringify(LONG)}).playing`), 'plays from the file bar');
  await settled(); // 过渡结束
  v = await js(`look(${JSON.stringify(LONG)})`);
  assert.deepEqual([v.selected, v.dim, v.big, v.after, v.outline], [true, 'none', '0', 'none', 'none']);
  await wait(() => js(`fb().play==='Pause'`), 'pause icon');
  const playingFill = (await js('fb()')).fill;
  await wait(() => js(`!fb().time.startsWith('0:00 ')`), 'time moves');
  await tap('#filebar .fb-play');
  await wait(() => js(`!look(${JSON.stringify(LONG)}).playing`), 'paused');
  await settled(); // 过渡结束
  v = await js(`look(${JSON.stringify(LONG)})`);
  assert.deepEqual([v.selected, v.dim, v.big], [true, 'none', '0'], 'Paused media stays selected, not dimmed');
  s = await js('fb()');
  assert.equal(s.play, 'Play');
  assert.notEqual(s.fill, playingFill, 'Progress colour differs between playing and paused');

  // ---- 当前文件是选中的媒体：视窗中心移到下一张图片（视频中线仍在视窗内）时文件栏仍是它；添加书签加在它的当前时间。
  await js(`(()=>{const n=node(${JSON.stringify(LONG)});reader.scrollTop=n.offsetTop+n.offsetHeight/2-40;})()`);
  await js('frame().then(frame)');
  assert.equal(await js(`fb().name`), STEM, 'Selected media stays the current file');
  assert.equal(
    await js(`import('./src/reader/session.mjs').then(s=>s.view.position().i)`),
    2,
    'Centre page is the audio below',
  );
  await openPanel();
  await tap('.mp [data-slot="bookmark"]');
  await wait(() => js(`fb().marks===1`), 'bookmark mark on the file bar progress');
  assert.deepEqual(
    await js(`import('./src/reader/session.mjs').then(s=>s.current.bookmarks.map(b=>[b.page,typeof b.t]))`),
    [[LONG, 'number']],
    'Bookmark added to the selected video',
  );
  // 长按 D 快进同样作用于选中的视频，不是视窗中心的音频。
  const t0 = await js(`el(${JSON.stringify(LONG)}).currentTime`);
  await key('d', 'KeyD', 68, { hold: true });
  await delay(900);
  await up('d', 'KeyD', 68);
  assert.ok(
    (await js(`el(${JSON.stringify(LONG)}).currentTime`)) >= Math.min(3.9, t0 + 1),
    'Hold D seeks the selected video',
  );
  assert.equal(await js(`el('03 song.wav')?.currentTime??0`), 0, 'The centre audio is untouched');
  assert.equal(await js(`fb().name`), STEM);
  // 暂停的当前曲目中线离开视窗：仍是当前曲目，文件栏仍显示它（当前文件不随滚动改变），视窗中心的音频不取而代之。
  await js(`toPage('03 song.wav',0.95)`);
  await delay(300);
  assert.deepEqual(
    await js(`[fb().name,look(${JSON.stringify(LONG)}).selected]`),
    [STEM, true],
    'A paused track that leaves: still selected and in the file bar',
  );
  await js(`toPage(${JSON.stringify(LONG)})`);
  await wait(() => js(`fb().name===${JSON.stringify(STEM)}`), 'back where the paused track is');
  // 播放中的当前曲目中线离开视窗：文件栏仍显示它；移除播放列表的全部项后取消，文件栏回到视窗中心所在的页。
  await tap('#filebar .fb-play');
  await wait(() => js(`!el(${JSON.stringify(LONG)}).paused`), 'the track plays');
  await js(`toPage('03 song.wav',0.95)`);
  await delay(300);
  assert.deepEqual(
    await js(`[fb().name,look(${JSON.stringify(LONG)}).selected]`),
    [STEM, true],
    'A playing track stays selected and in the file bar when its midline leaves',
  );
  await js(`mvClearQueue()`);
  await wait(() => js(`!look(${JSON.stringify(LONG)}).selected`), 'deselected once the list is emptied');
  await wait(() => js(`fb().name==='03 song'`), 'file bar follows the centre page again');
  // 不是阅读焦点的未选中视频压得更暗；悬停不改变阅读焦点与外观（大播放键不是强调色）。
  await js(`toPage('03 song.wav')`);
  await wait(() => js(`dimOf(${JSON.stringify(LONG)})==='brightness(0.22)'`), 'off-centre video: darker');
  assert.equal(await js(`node(${JSON.stringify(LONG)}).classList.contains('mv-focus')`), false);
  {
    const [x, y] = await js(
      `(()=>{const r=node(${JSON.stringify(LONG)}).getBoundingClientRect();const t=Math.max(r.top,0),b=Math.min(r.bottom,innerHeight);return [r.left+r.width/2,(t+b)/2];})()`,
    );
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await delay(400);
    assert.deepEqual(
      await js(
        `[dimOf(${JSON.stringify(LONG)}),node(${JSON.stringify(LONG)}).classList.contains('mv-focus'),mvCtx.media.focus()?.page.name,getComputedStyle(node(${JSON.stringify(LONG)}).querySelector('.mv-big')).color]`,
      ),
      ['brightness(0.22)', false, '03 song.wav', 'rgb(255, 255, 255)'],
      'Hovering changes neither the reading focus nor the look',
    );
    await shot('filebar-dim-hover');
    await hover('#reader .page[data-name="03 song.wav"]');
  }
  await reshow();

  // ---- 音频：播放行（没有按钮）；面板里全屏、封面、字幕变暗占位（不移除）；卡片自己的控件保留并与文件行同步（另有画中画按钮）；卡片上没有字幕按钮；未选中时卡片连同小图压暗（不变）。
  s = await js('fb()');
  assert.deepEqual([s.headShown, s.lineShown], [false, true], 'Playback row for audio');
  assert.equal(s.name, '03 song');
  await openPanel();
  assert.deepEqual(
    await js(
      `['subs','full','cover','bookmark','section','prev','next','scope','rate','merge'].map(id=>!!document.querySelector('.mp [data-id="mp-'+id+'"]'))`,
    ),
    Array(10).fill(true),
    'Every button stays in the panel for audio (dimmed ones are not removed)',
  );
  assert.deepEqual(
    await js(`[${MP('subs')},${MP('full')},${MP('cover')}].map(b=>b.disabled)`),
    [true, true, true],
    'Audio: no subtitles here, no fullscreen, no cover',
  );
  await closePanel();

  await delay(300);
  let a = await js(`look('03 song.wav')`);
  assert.deepEqual(
    [a.selected, a.dim, a.big, a.bigShown],
    [false, 'brightness(0.55)', '1', true],
    'Unselected card dimmed (with its art)',
  );
  assert.deepEqual(
    await js(`[...node('03 song.wav').querySelectorAll('.mv-card [data-control]')].map(e=>e.dataset.control)`),
    ['bookmark', 'section', 'deck'],
    'Card buttons: bookmark, section and picture-in-picture',
  );
  assert.equal(await js(`node('03 song.wav').querySelector('.mv-head .mid-name').textContent`), '03 song');
  assert.equal(
    await js(`getComputedStyle(node('03 song.wav').querySelector('[data-control="section"] .i')).color`),
    await js(`getComputedStyle(node('03 song.wav').querySelector('[data-control="bookmark"] .i')).color`),
    'Card section button in the normal colour',
  );
  assert.equal(
    await js(`getComputedStyle(node('03 song.wav').querySelector('.mv-bars')).display`),
    'none',
    'No bars while unselected',
  );
  await tap('#filebar .fb-play');
  await wait(() => js(`look('03 song.wav').playing`), 'audio plays from the file bar');
  await settled(); // 过渡结束
  a = await js(`look('03 song.wav')`);
  assert.deepEqual(
    [a.selected, a.dim, a.big, a.ring],
    [true, 'none', '0', 'none'],
    'Selected card: no dimming, no ring',
  );
  assert.equal(
    await js(`node('03 song.wav').querySelector('.mv-card .mv-play').getAttribute('aria-label')`),
    'Pause',
    'Card play button in sync',
  );
  assert.equal(
    await js(`getComputedStyle(node('03 song.wav').querySelector('.mv-eq')).display`),
    'flex',
    'Equaliser while playing',
  );
  // 没有字幕的音频：选中且播放中，字幕区显示横向铺满的音柱（跳动，wave.mjs）；暂停时静止；减少动态效果时静止。
  const bars = () =>
    js(
      `(()=>{const b=node('03 song.wav').querySelector('.mv-bars'),s=node('03 song.wav').querySelector('.mv-subs').getBoundingClientRect(),r=b.getBoundingClientRect();return {shown:getComputedStyle(b).display,inside:r.top>=s.top-.5&&r.bottom<=s.bottom+.5&&r.height>30,wide:b.children.length===Math.floor((r.width+3)/9)};})()`,
    );
  const wave = () => js(`node('03 song.wav').querySelector('.mv-bars').dataset.wave`);
  await wait(async () => /^(live|random)$/.test(await wave()), 'bars move while playing');
  assert.deepEqual(await bars(), { shown: 'flex', inside: true, wide: true });
  await shot('filebar-audio');
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await wait(async () => (await wave()) === 'still', 'Reduced motion: still');
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  await tap('#reader .page[data-name="03 song.wav"] .mv-card .mv-play');
  await wait(() => js(`fb().play==='Play'`), 'file bar follows the card');
  assert.equal(await js(`getComputedStyle(node('03 song.wav').querySelector('.mv-eq')).display`), 'none');
  assert.equal(await js(`look('03 song.wav').selected`), true);
  await wait(async () => (await wave()) === 'still', 'Paused: still bars');
  assert.deepEqual(await bars(), { shown: 'flex', inside: true, wide: true }, 'Paused: still bars');

  // ---- 时间处：悬停原位换成快退 / 快进（宽度不变）；点按一次 2 秒，长按按长按 A / D 的步长递增，显示同样的提示浮层。
  {
    const audio = `el('03 song.wav')`;
    await reshow(); // 指针在卡片上：总控栏收起，重新显示
    await js(`${audio}.currentTime=1`);
    await wait(() => js(`fb().time.startsWith('0:01')`), 'at 0:01');
    const before = await js(`box(filebar.querySelector('.fb-time'))`);
    assert.equal(await js(`getComputedStyle(filebar.querySelector('.fb-time .mv-steps')).opacity`), '0');
    await hover('#filebar .fb-time');
    await wait(
      () =>
        js(
          `getComputedStyle(filebar.querySelector('.fb-time .mv-steps')).opacity==='1'&&getComputedStyle(filebar.querySelector('.fb-time .mv-clock')).visibility==='hidden'`,
        ),
      'buttons replace the time on hover',
    );
    assert.deepEqual(await js(`box(filebar.querySelector('.fb-time'))`), before, 'Same box');
    assert.deepEqual(
      await js(
        `[...filebar.querySelectorAll('.fb-time .mv-step')].map(b=>{const r=b.getBoundingClientRect(),t=filebar.querySelector('.fb-time').getBoundingClientRect();return [b.getAttribute('aria-label'),r.left>=t.left-.5&&r.right<=t.right+.5];})`,
      ),
      [
        ['Rewind', true],
        ['Fast-forward', true],
      ],
    );
    await shot('filebar-time-buttons');
    await tap('#filebar .fb-time .mv-step[data-d="1"]');
    await wait(() => js(`Math.abs(${audio}.currentTime-3)<0.05`), 'a click: +2 s');
    assert.match(
      await js(`document.querySelector('.mv-hud .mv-hud-text').textContent`),
      /^\+0:02 → 0:03$/,
      'Same hint',
    );
    await tap('#filebar .fb-time .mv-step[data-d="-1"]');
    await wait(() => js(`Math.abs(${audio}.currentTime-1)<0.05`), 'a click: −2 s');
    // 长按：按下立即走 2 秒，之后每 250 毫秒再走一步（与长按 A / D 一致）。
    const [x, y] = await center('#filebar .fb-time .mv-step[data-d="1"]');
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x, y });
    await delay(620);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x, y });
    const held = await js(`${audio}.currentTime`);
    assert.ok(held >= 6.9 && held <= 9, 'Holding keeps seeking: ' + held);
    assert.equal(await js(`!document.querySelector('.mv-hud').hidden`), true, 'Hint while holding');
    await wait(() => js(`document.querySelector('.mv-hud').hidden`), 'hint hides after release');
    // 键盘：聚焦按钮同样换出按钮；不带指针的点击（键盘激活、click()）每次 2 秒。
    await away();
    await reshow();
    await js(`${audio}.currentTime=1`);
    await key('Shift', 'ShiftLeft', 16);
    await js(`filebar.querySelector('.fb-time .mv-step[data-d="1"]').focus()`);
    assert.equal(
      await js(`getComputedStyle(filebar.querySelector('.fb-time .mv-steps')).opacity`),
      '1',
      'Focus shows them too',
    );
    await js(`filebar.querySelector('.fb-time .mv-step[data-d="1"]').click()`);
    await wait(() => js(`Math.abs(${audio}.currentTime-3)<0.05`), 'keyboard click: +2 s');
    await js('reader.focus()');
  }

  // ---- 播放不了的媒体：没有大播放键，文件栏的播放键变灰。
  // 当前曲目离开视窗后仍在文件栏：先清空播放列表（取消当前曲目），文件栏才回到视窗中心的文件。
  await js(`mvClearQueue()`);
  await js(`toPage('04 broken.mp4',0.9)`);
  await wait(() => js(`node('04 broken.mp4').classList.contains('mv-failed')`), 'broken media fails');
  await wait(() => js(`fb().name==='04 broken'`), 'file bar on the broken media');
  assert.equal((await js(`look('04 broken.mp4')`)).bigShown, false, 'No big play button on an unplayable media');
  s = await js('fb()');
  assert.equal(s.playOff, true, 'The play button is dimmed');
  await openPanel('time');
  assert.deepEqual(
    await js(
      `[${MP('bookmark')},${MP('full')},${MP('cover')},${MP('subs')}].map(b=>b.disabled||b.getAttribute('aria-disabled')==='true')`,
    ),
    [true, true, true, true],
    'Unplayable: bookmark, fullscreen, cover and subtitles dimmed in the panel',
  );
  await closePanel();

  // ---- 设置为封面：图片取视窗中心处。
  await js(`toPage('05.svg')`);
  await wait(() => js(`fb().name==='05'`));
  await tap('#filebar .fb-head [data-slot="cover"]');
  await wait(
    () => js(`import('./src/reader/session.mjs').then(s=>!!s.current.customCover)`),
    'cover set from the file bar',
  );

  // ---- 单击 F 跳到书签：落焦到该媒体并定位到书签时间，不选中、不播放；没有当前曲目，文件栏随阅读焦点换成它。之后空格播放它。
  await key('f', 'KeyF', 70);
  await wait(() => js(`fb().name===${JSON.stringify(STEM)}`), 'bookmark jump: the file bar follows the reading focus');
  await delay(300);
  assert.deepEqual(
    await js(
      `[look(${JSON.stringify(LONG)}).selected,el(${JSON.stringify(LONG)}).paused,mvCtx.media.focus()?.page.name,node(${JSON.stringify(LONG)}).classList.contains('mv-focus')]`,
    ),
    [false, true, LONG, true],
    'Bookmark jump lands on the media without selecting or playing it',
  );
  await key(' ', 'Space', 32);
  await wait(
    () => js(`look(${JSON.stringify(LONG)}).selected&&!el(${JSON.stringify(LONG)}).paused`),
    'Space plays the focused media',
  );

  // ---- 视频全屏：页面全屏、视频铺满窗口，底缘弹出文件栏 + 总控栏；退出回到原来的阅读位置。
  // 无头浏览器不允许真正进入全屏：替换成立即生效的模拟（只验证请求全屏的对象与页面的反应）。
  await js(`(()=>{let fs=null;Object.defineProperty(Document.prototype,'fullscreenElement',{get:()=>fs,configurable:true});
    const change=()=>document.dispatchEvent(new Event('fullscreenchange'));
    Element.prototype.requestFullscreen=function(){fs=this;window.fsCalls=(window.fsCalls||0)+1;setTimeout(change);return Promise.resolve();};
    Document.prototype.exitFullscreen=function(){fs=null;setTimeout(change);return Promise.resolve();};})()`);
  // 全屏的画面：铺满窗口、画面居中，窗口里任何一处都是这个视频（不混入其他页），只有工具栏、文件栏与总控栏（按 T 显示的）在上层。
  const fullView = (name) =>
    js(`(()=>{const n=node(${JSON.stringify(name)}),r=n.getBoundingClientRect(),v=n.querySelector('video').getBoundingClientRect(),c=controlbar.getBoundingClientRect();
    const hit=document.elementFromPoint(c.left+c.width/2,c.top+10),pts=[];for(const fx of [0.01,0.25,0.5,0.75,0.99])for(const fy of [0.01,0.5,0.99])pts.push([fx*innerWidth,fy*innerHeight]);
    const bad=pts.filter(([x,y])=>{const e=document.elementFromPoint(x,y);return !(n.contains(e)||controlbar.contains(e)||!!e?.closest('#toolbar'));}),ok=pts.length-bad.length,miss=bad.map(([x,y])=>{const e=document.elementFromPoint(x,y);return Math.round(x)+','+Math.round(y)+':'+(e?.id||e?.className||e?.tagName);});
    return {r:[r.left,r.top,r.width,r.height],win:[innerWidth,innerHeight],centre:[Math.round(v.left+v.width/2),Math.round(v.top+v.height/2)],bar:controlbar.contains(hit),covered:ok+'/'+pts.length,miss,selected:n.classList.contains('selected'),label:document.querySelector('.mp [data-id="mp-full"]').getAttribute('aria-label')};})()`);
  const enterFull = async (name) => {
    await js(`mvClearQueue()`); // 上一个全屏的视频仍是当前曲目，文件栏显示它：先清空播放列表
    await js(`toPage(${JSON.stringify(name)})`);
    await wait(
      () =>
        js(
          `fb().name===${JSON.stringify(name.replace(/\.[^.]+$/, ''))}&&!!el(${JSON.stringify(name)})&&el(${JSON.stringify(name)}).readyState>=1`,
        ),
      'video ready: ' + name,
    );
    const top = await js('reader.scrollTop');
    await openPanel();
    await tap('.mp [data-id="mp-full"]');
    await wait(
      () =>
        js(
          `document.fullscreenElement===document.documentElement&&node(${JSON.stringify(name)}).classList.contains('mv-full')`,
        ),
      'fullscreen ' + name,
    );
    await wait(
      () => js(`document.querySelector('.mp [data-id="mp-full"]').getAttribute('aria-label')==='Exit fullscreen'`),
      'the panel button turns into exit',
    );
    await js('frame().then(frame)');
    return top;
  };
  const leaveFull = async (name, top) => {
    await openPanel();
    await tap('.mp [data-id="mp-full"]');
    await wait(
      () => js(`!document.fullscreenElement&&!node(${JSON.stringify(name)}).classList.contains('mv-full')`),
      'leaves fullscreen',
    );
    await wait(() => js(`Math.abs(reader.scrollTop-${top})<1`), 'back at the same reading position');
  };
  let top0 = await enterFull(LONG);
  let full = await fullView(LONG);
  assert.deepEqual(full.r, [0, 0, full.win[0], full.win[1]], 'Video fills the window');
  assert.deepEqual(full.centre, [full.win[0] / 2, full.win[1] / 2], 'Picture centred');
  assert.equal(full.covered, '15/15', 'Nothing of the other pages shows: ' + JSON.stringify(full));
  assert.equal(full.bar, true, 'File bar and control bar above the video');
  assert.equal(full.selected, true, 'The fullscreen video is the selected media');
  assert.equal(full.label, 'Exit fullscreen');
  await shot('filebar-fullscreen');
  await leaveFull(LONG, top0);
  // 竖的视频（正文里有宽度上限）、缩略图栏常驻（阅读区变窄）时同样居中铺满，旁边的页和其他视频不出现在画面里。
  await js(`document.querySelector('#bar [data-act="preview"]').click()`);
  await wait(() => js(`document.body.classList.contains('docked')`), 'thumbnails docked');
  top0 = await enterFull('06 tall.webm');
  full = await fullView('06 tall.webm');
  assert.deepEqual(full.r, [0, 0, full.win[0], full.win[1]], 'Tall video fills the window: ' + JSON.stringify(full));
  assert.deepEqual(full.centre, [full.win[0] / 2, full.win[1] / 2], 'Tall picture centred: ' + JSON.stringify(full));
  assert.equal(full.covered, '15/15', 'Nothing beside the tall video: ' + JSON.stringify(full));
  await shot('filebar-fullscreen-tall');
  await leaveFull('06 tall.webm', top0);
  await js(`document.querySelector('#bar [data-act="preview"]').click()`);
  await wait(() => js(`!document.body.classList.contains('docked')`), 'thumbnails undocked');

  // ---- 各宽度下一行不溢出：视频行由进度条让出宽度，最窄时收起时间（播放键仍可悬停弹出面板）；图片的文件名省略中间、始终在按钮左侧。
  const LONGIMG = '07 an extremely long image file name that has to be shortened in the middle.svg';
  const widths = [1280, 900, 700, 560, 420, 360, 200];
  await js(`mvClearQueue()`);
  for (const [kind, page] of [
    ['video', LONG],
    ['image', LONGIMG],
  ]) {
    await size(1280);
    await wait(() => js('innerWidth===1280'));
    await js(`toPage(${JSON.stringify(page)})`);
    await wait(() => js(`fb().${kind === 'video' ? 'lineShown' : 'headShown'}`), kind + ' row');
    await js('frame().then(frame)');
    const rowH = (await js('fb()')).row.height;
    for (const w of widths) {
      await size(w);
      await wait(() => js(`innerWidth===${w}`));
      await js(`toPage(${JSON.stringify(page)})`); // 重排后居中的页会变（书尾的页居不了中）
      await wait(
        () => js(`fb().name===${JSON.stringify(page.replace(/\.[^.]+$/, ''))}||fb().name===${JSON.stringify(STEM)}`),
        'the page shows',
      );
      await js('frame().then(frame)');
      s = await js('fb()');
      const items = await js(
        `[...filebar.querySelectorAll('.fb-name,.fb-play,.mv-bar,.fb-time,.fb-head-tools>*')].filter(e=>getComputedStyle(e).visibility!=='hidden'&&e.offsetParent).map(e=>box(e))`,
      );
      const tag = kind + ' at ' + w + ': ';
      assert.ok(s.scroll[0] <= s.scroll[1], tag + 'no horizontal overflow');
      for (const it of items)
        assert.ok(it.left >= s.row.left - 0.5 && it.right <= s.row.right + 0.5, tag + 'inside the file row');
      assert.equal(s.row.height, rowH, tag + 'always one row');
      if (kind === 'video') {
        assert.equal(s.line.height, 44, tag + 'one row of 44px');
        assert.ok(s.bar.width >= 90, tag + 'the progress bar keeps a minimum width: ' + s.bar.width);
        assert.equal(s.noTime, w <= 200, tag + 'the time goes only when there is no room');
        assert.equal(s.timeShown, w > 200, tag + 'time visibility');
        assert.equal(s.play, 'Play', tag + 'the play button stays');
      } else {
        assert.equal(s.head.height, 44, tag + 'one row of 44px');
        assert.deepEqual(s.places, ['bookmark', 'section', 'cover'], tag + 'all three buttons stay');
        assert.ok(packed(s), tag + 'packed at the right end');
        assert.ok(s.nameBox.right <= s.placeBoxes[0].left + 0.5, tag + 'the name stays left of the buttons');
        assert.ok(s.nameBox.left >= s.head.left - 0.5, tag + 'the name stays inside');
        const cut = await js(
          `(()=>{const h=filebar.querySelector('.fb-name .mid-name>span');return h.scrollWidth>h.clientWidth+.5;})()`,
        );
        if (w <= 420) assert.equal(cut, true, tag + 'a long name is cut in the middle');
        // 中间省略：末尾保留。
        assert.ok(
          await js(`filebar.querySelector('.fb-name .mid-name').lastChild.textContent.length>0`),
          tag + 'tail kept',
        );
      }
      await shot('filebar-' + kind + '-' + w);
      // 面板不宽于总控栏、不出窗口（太窄的窗口放不下最小宽度，不测）。
      if (kind === 'video' && w >= 360 && w <= 420) {
        await openPanel();
        const b = await js(
          `(()=>{const p=document.querySelector('.mp').getBoundingClientRect(),c=controlbar.getBoundingClientRect();return {panel:[p.left,p.right,p.width,p.height],bar:[c.left,c.right]};})()`,
        );
        assert.ok(
          b.panel[0] >= b.bar[0] - 0.5 && b.panel[1] <= b.bar[1] + 0.5,
          tag + 'the panel is not wider than the bar: ' + JSON.stringify(b),
        );
        assert.equal(b.panel[3], 124, tag + 'the panel height');
        await shot('filebar-panel-' + w);
        await closePanel();
      }
    }
  }
  await size(1280);
  await wait(() => js('innerWidth===1280'));
  await js(`toPage(${JSON.stringify(LONG)})`);
  await wait(() => js(`fb().name===${JSON.stringify(STEM)}`));
  await js('frame().then(frame)');
  await showBar();

  // ---- 标题行没有「固定」「画中画」「全屏」，没有「⋯」，也没有 addHead 登记接口。
  assert.equal(
    await js(`!!filebar.querySelector('.fb-more,[data-head],.fb-head-tools .fb-pin')`),
    false,
    'No ⋯, no registered title-row buttons',
  );

  // ---- 文件名：视频、音频的文件名在面板头部、是跟随按钮（与画中画的标题行同一表现）：手形指针、悬停 / 聚焦高亮、文字不可选中，文件名旁有图钉，
  // aria-pressed 表示跟随开着，提示写「跟随：开 / 关」再加完整路径；点击或 Enter 开 / 关，打开的那一刻主窗口定位到这个文件（不中断播放）。
  // 图片的文件名是文件行里的普通文字（可选中、不可点）。
  const nameLook = () =>
    js(
      `(()=>{const b=document.querySelector('.mp .mp-name'),p=b.querySelector('.follow-pin');return {tag:b.tagName,cursor:getComputedStyle(b).cursor,select:getComputedStyle(b).userSelect,bg:getComputedStyle(b).backgroundColor,title:b.title,text:b.textContent,pressed:b.getAttribute('aria-pressed'),pin:!!p,pinColor:p&&getComputedStyle(p).color};})()`,
    );
  await openPanel();
  let nl = await nameLook();
  assert.deepEqual(
    [nl.tag, nl.cursor, nl.select, nl.title, nl.text, nl.pressed, nl.pin],
    ['BUTTON', 'pointer', 'none', 'Follow: off\n' + LONG, STEM, 'false', true],
    'A media name is the follow button: ' + JSON.stringify(nl),
  );
  await hover('.mp .mp-name');
  await wait(async () => (await nameLook()).bg === 'rgba(255, 255, 255, 0.08)', 'hover highlight');
  // 播放它，滚走：文件行仍显示它；点文件名打开跟随：跳回来（居中），不中断播放。
  await tap('#filebar .fb-play');
  await wait(() => js(`look(${JSON.stringify(LONG)}).playing`), 'playing');
  const centred = (name) =>
    js(
      `(()=>{const n=node(${JSON.stringify(name)});return !!n&&Math.abs(n.offsetTop+n.offsetHeight/2-reader.scrollTop-reader.clientHeight/2)<2;})()`,
    );
  await js(`toPage('07.svg')`);
  await showBar();
  await wait(() => js(`fb().name===${JSON.stringify(STEM)}`), 'still the playing video');
  await openPanel();
  await tap('.mp .mp-name');
  await wait(() => centred(LONG), 'turning follow on locates the file');
  assert.equal(await js(`el(${JSON.stringify(LONG)}).paused`), false, 'Following does not interrupt');
  const on = await nameLook();
  assert.deepEqual(
    [on.pressed, on.title, on.pinColor !== nl.pinColor],
    ['true', 'Follow: on\n' + LONG, true],
    'On: pressed, titled and the pin lit',
  );
  // 键盘：聚焦后 Enter 关闭，不再定位。
  await js(`toPage('07.svg')`);
  await showBar();
  await wait(() => js(`fb().name===${JSON.stringify(STEM)}`), 'the video again');
  await openPanel();
  await js(`document.querySelector('.mp .mp-name').focus()`);
  await key('Enter', 'Enter', 13, { text: '\r' });
  await wait(async () => (await nameLook()).pressed === 'false', 'Enter turns follow off');
  await settled();
  assert.equal(await centred(LONG), false, 'Turning it off does not locate');
  assert.equal(await js('mvCtx.media.follow.on'), false);
  await js(`mvCtx.media.follow.set(false)`);
  await js(`toPage(${JSON.stringify(LONG)})`);
  // 暂停的当前曲目仍是当前文件：清空播放列表取消它，文件行才跟随视窗中心。
  await js(`el(${JSON.stringify(LONG)}).pause();mvClearQueue();reader.focus()`);
  // 图片：文件行里的普通文字，可选中、不是按钮。
  await js(`toPage('07.svg')`);
  await showBar();
  await wait(() => js(`fb().name==='07'`), 'the image');
  assert.deepEqual(
    await js(
      `(()=>{const t=filebar.querySelector('.fb-name > .mid-name');return [!!filebar.querySelector('.fb-name button'),getComputedStyle(t).userSelect,getComputedStyle(t).cursor];})()`,
    ),
    [false, 'text', 'text'],
    'An image name is plain text',
  );
  await js(`toPage(${JSON.stringify(LONG)})`);
  await showBar();
  await wait(() => js(`fb().name===${JSON.stringify(STEM)}`), 'back to the video');

  // ---- 不显示时不更新：收起后时间不再跟着走，显示时立即取当前值。
  await tap('#filebar .fb-play');
  await wait(() => js(`look(${JSON.stringify(LONG)}).playing`));
  await showBar(false);
  const frozen = await js(`filebar.querySelector('.fb-time').textContent`);
  await delay(1200);
  assert.equal(await js(`filebar.querySelector('.fb-time').textContent`), frozen, 'No updates while hidden');
  await showBar();
  assert.notEqual(await js(`filebar.querySelector('.fb-time').textContent`), frozen, 'Updated when shown');
  await js(`el(${JSON.stringify(LONG)}).pause()`);

  t.pass(
    'file row above the control bar zones, one row of 44px for every kind (image: centred name without extension with the full path in the tooltip, bookmark / section / cover at the right end; video and audio: round play button, progress bar, time; no pin, picture-in-picture, fullscreen or registry in the row), media panel opened by hovering the play button or the time (subtitles menu does not close it, dimmed buttons stay for audio and unplayable media, bookmark, fullscreen, the name button toggles follow), section button in the normal colour, current file = the selected media (playing or paused, in view or not) else the centre page, bookmark from the panel and hold D on the selected media, dimming (videos off the reading focus darker, the focused one as before with its big play button filled in (accent disc, dark triangle), hovering changes nothing, selected not dimmed), stepped bars for audio without subtitles (playing / paused / reduced motion), rewind / fast-forward on the time (click 2 s, hold like A / D, keyboard), unplayable media, set as cover, bookmark jump lands without selecting (Space plays it), video fullscreen centred and covering the window (also a tall video with docked thumbnails) and back to the reading position, one row without overflow at 1280–200px (the progress bar gives way, the time goes last, an image name is cut in the middle, the panel fits the bar), no updates while hidden',
  );
} finally {
  await t.close();
}
