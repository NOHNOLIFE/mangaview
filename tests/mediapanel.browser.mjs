// 媒体功能面板（src/media/mediapanel.ts、src/core/mediapanel.ts）：悬停或聚焦文件行的播放键 / 时间时在其上方弹出；位置（播放键触发左缘对齐总控栏、时间触发右缘对齐）、三段结构、
// 各控件的动作与状态（上一个 / 下一个媒体、音量与静音、播放速率按钮与它的小面板、书签 / 标记范围 / 封面、循环范围、合并进度条、字幕、播放器模式、全屏、文件名按钮开关跟随）、嵌套弹层不收起面板、
// 只在开着时更新、总控栏收起时面板随之收起、窄窗口。文件行本身见 filebar.browser.mjs。
// 独立临时配置 + OPFS 测试数据；视频、音频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
const t = await openBrowser({
  name: 'mediapanel',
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
    await mvMedia.write(dir,'08 an extremely long image file name that has to be shortened in the middle.svg',svg(600,900,'#456'));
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
    await js("document.activeElement?.closest?.('.mp')&&document.activeElement.blur()"); // 焦点在面板里时面板不收起（键盘用户）
    await hover('#filebar .mv-bar');
    await wait(async () => !(await panelOpen()), 'the media panel closes when the pointer leaves the triggers');
  };

  // 无头浏览器不允许真正进入全屏：替换成立即生效的模拟（只验证请求全屏的对象与页面的反应）；播放器模式的入口换成记录调用的替身（真实的进入 / 退出见 deckmode.browser.mjs）。
  await js(`(()=>{let fs=null;Object.defineProperty(Document.prototype,'fullscreenElement',{get:()=>fs,configurable:true});
    const change=()=>document.dispatchEvent(new Event('fullscreenchange'));
    Element.prototype.requestFullscreen=function(){fs=this;window.fsCalls=(window.fsCalls||0)+1;setTimeout(change);return Promise.resolve();};
    Document.prototype.exitFullscreen=function(){fs=null;setTimeout(change);return Promise.resolve();};
    window.deckCalls=[];mvCtx.deck.entry=f=>deckCalls.push(f?.page?.name??f?.page);})()`);
  const rectOf = (sel) =>
    js(
      `(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};})()`,
    );
  const btnState = (id) =>
    js(
      `(b=>({disabled:b.disabled,aria:b.getAttribute('aria-disabled'),pressed:b.getAttribute('aria-pressed'),label:b.getAttribute('aria-label'),hidden:b.hidden}))(${MP(id)})`,
    );

  // ---- 位置：播放键触发时左缘对齐总控栏左缘，时间触发时右缘对齐总控栏右缘；320 × 124，在触发处上方，不宽于总控栏。
  await js(`toPage(${JSON.stringify(LONG)})`);
  await showBar();
  await wait(() => js(`fb().name===${JSON.stringify(STEM)}`), 'the video');
  assert.equal(await panelOpen(), false, 'Closed until a trigger is hovered');
  await openPanel('play');
  let bar = await rectOf('#controlbar'),
    p = await rectOf('.mp'),
    tr = await rectOf('#filebar .fb-play');
  assert.ok(Math.abs(p.left - bar.left) <= 1, 'Play trigger: left edges aligned: ' + JSON.stringify([p, bar]));
  assert.deepEqual([p.width, p.height], [320, 124]);
  assert.ok(p.bottom <= tr.top && tr.top - p.bottom <= 16, 'Above the trigger: ' + JSON.stringify([p, tr]));
  assert.ok(p.right <= bar.right + 0.5, 'Not wider than the bar');
  await shot('mediapanel-play');
  await closePanel();
  await openPanel('time');
  p = await rectOf('.mp');
  tr = await rectOf('#filebar .fb-time');
  assert.ok(Math.abs(p.right - bar.right) <= 1, 'Time trigger: right edges aligned: ' + JSON.stringify([p, bar]));
  assert.deepEqual([p.width, p.height], [320, 124]);
  assert.ok(p.bottom <= tr.top && tr.top - p.bottom <= 16, 'Above the time: ' + JSON.stringify([p, tr]));
  await shot('mediapanel-time');
  // 三行同一套列：头部（文件名块 + 全屏）、主区（音量：静音键 + 短滑杆，不标数值 | 上一个 / 下一个 + 占两格的播放器模式，没有播放速率的滑杆与档位）、底部（32px 按钮，标记组 | 播放方式组）。
  const parts = await js(
    `(()=>{const q=s=>document.querySelector('.mp '+s),h=s=>Math.round(q(s).getBoundingClientRect().height);
      return {head:h('.mp-head'),foot:h('.mp-foot'),icon:q('.mp-name .i use')?.getAttribute('href')??q('.mp-name .i')?.innerHTML.slice(0,80),
        big:[...document.querySelectorAll('.mp [data-id="mp-prev"],.mp [data-id="mp-next"]')].map(b=>[b.dataset.id,b.offsetWidth,b.offsetHeight]),
        foot32:[...document.querySelectorAll('.mp-foot .mp-btn')].map(b=>[b.dataset.id,b.offsetWidth,b.offsetHeight]),
        groups:[...document.querySelectorAll('.mp-foot > *')].map(e=>e.className),
        marks:[...document.querySelectorAll('.mp-marks .mp-btn')].map(b=>b.dataset.id),modes:[...document.querySelectorAll('.mp-modes .mp-btn,.mp-modes [data-id]')].map(b=>b.dataset.id),
        head3:[...document.querySelectorAll('.mp-head > *')].map(b=>b.dataset.id??b.className),
        sliders:[...document.querySelectorAll('.mp .mp-main input[type=range]')].map(r=>r.dataset.id)};})()`,
  );
  assert.equal(parts.head, 36);
  assert.deepEqual(parts.big, [
    ['mp-prev', 32, 32],
    ['mp-next', 32, 32],
  ]);
  assert.ok(
    parts.foot32.every(([, w, h]) => w === 32 && h === 32),
    'Footer buttons are 32px: ' + JSON.stringify(parts.foot32),
  );
  assert.deepEqual(parts.groups, ['mp-group mp-marks', 'mp-sep', 'mp-group mp-modes']);
  assert.deepEqual(parts.marks, ['mp-bookmark', 'mp-section', 'mp-cover', 'mp-vart']);
  assert.deepEqual(parts.modes, ['mp-rate', 'mp-scope', 'mp-merge', 'mp-subs']);
  assert.deepEqual(parts.head3, ['mp-name', 'mp-full']);
  // 上下行逐列对齐：主区与底部的按钮左缘逐格相同，两道分隔线在同一处；播放器模式是占两格的普通按钮，右缘与全屏、字幕对齐；
  // 文件名块的左缘与第一列对齐；没有横向分割线，没有音量数值；内容不超出面板。
  const cols = await js(
    `(()=>{const P=document.querySelector('.mp'),p=P.getBoundingClientRect(),r=id=>{const b=P.querySelector('[data-id="mp-'+id+'"]').getBoundingClientRect();return [Math.round(b.left-p.left),Math.round(b.right-p.left),Math.round(b.height)];},
      seps=[...P.querySelectorAll('.mp-sep')].map(s=>Math.round(s.getBoundingClientRect().left-p.left)),name=P.querySelector('.mp-name').getBoundingClientRect(),deck=P.querySelector('.mp-deck');
      return {mute:r('mute'),volume:r('volume'),prev:r('prev'),next:r('next'),deck:r('deck'),full:r('full'),bookmark:r('bookmark'),section:r('section'),cover:r('cover'),vart:r('vart'),rate:r('rate'),scope:r('scope'),merge:r('merge'),subs:r('subs'),seps,
        name:[Math.round(name.left-p.left),Math.round(name.right-p.left)],value:!!P.querySelector('.mp-main .dial-value'),
        lines:[...P.querySelectorAll('.mp-head,.mp-main,.mp-foot,.mp-group')].map(e=>getComputedStyle(e)).filter(s=>parseFloat(s.borderTopWidth)||parseFloat(s.borderBottomWidth)||parseFloat(s.borderRightWidth)).length,
        deckLook:[getComputedStyle(deck).backgroundColor,getComputedStyle(deck).borderTopColor,getComputedStyle(P.querySelector('[data-id="mp-prev"]')).backgroundColor,getComputedStyle(P.querySelector('[data-id="mp-prev"]')).borderTopColor],
        inside:[...P.querySelectorAll('.mp-btn,.mp-rate,.mp-name,input')].filter(e=>e.offsetParent).every(e=>{const b=e.getBoundingClientRect();return b.left>=p.left&&b.right<=p.right&&b.top>=p.top&&b.bottom<=p.bottom;})};})()`,
  );
  const L = (k) => cols[k][0],
    R = (k) => cols[k][1];
  assert.deepEqual(
    [L('mute'), L('prev'), L('next'), L('deck'), R('deck'), R('deck')],
    [L('bookmark'), L('rate'), L('scope'), L('merge'), R('subs'), R('full')],
    'Columns line up between the rows: ' + JSON.stringify(cols),
  );
  assert.equal(cols.name[0], L('bookmark'), 'The name block starts at the first column');
  assert.ok(cols.name[1] < L('full'), 'The name block ends before the fullscreen button');
  assert.ok(cols.seps.length === 2 && cols.seps[0] === cols.seps[1], 'One separator position: ' + cols.seps);
  assert.ok(R('vart') < cols.seps[0] && cols.seps[0] < L('rate'), 'The separator sits between the two groups');
  assert.ok(
    R('bookmark') < L('section') && R('section') < L('cover') && R('cover') < L('vart'),
    'Set as video thumbnail sits right of Set as cover',
  );
  assert.ok(R('volume') < cols.seps[0] && L('volume') >= R('mute'), 'A short slider inside the left group');
  assert.ok(R('volume') - L('volume') <= 100, 'The slider is short: ' + cols.volume);
  assert.equal(R('deck') - L('deck'), 66, 'Player mode spans two cells (a larger target)');
  assert.equal(cols.deck[2], 32);
  assert.deepEqual(cols.deckLook.slice(0, 2), cols.deckLook.slice(2), 'Player mode looks like the other buttons');
  assert.deepEqual([cols.value, cols.lines, cols.inside], [false, 0, true]);
  assert.deepEqual(parts.sliders, ['mp-volume'], 'Only the volume slider is on the panel itself');
  assert.equal(await js(`document.querySelector('.mp .mp-name').title`), 'Locate\n' + LONG);
  assert.equal(
    await js(
      `document.querySelectorAll('.mp .dial-preset').length>0&&!!document.querySelector('.mp .mp-main .dial-preset')`,
    ),
    false,
    'No speed presets in the main area',
  );
  assert.deepEqual(
    await js(`(b=>[b.hasAttribute('aria-pressed'),b.title,b.dataset.path])(document.querySelector('.mp .mp-name'))`),
    [false, 'Locate\n' + LONG, LONG],
    'The name is the locate button',
  );
  assert.equal(await js(`document.querySelector('.mp').getAttribute('role')`), 'group');
  await closePanel();

  // ---- 键盘：聚焦播放键（键盘）弹出面板，↑ 进入面板，Esc 收起并回到触发处。
  await js('reader.focus()');
  await key('Shift', 'ShiftLeft', 16);
  await js(`filebar.querySelector('.fb-play').focus()`);
  await wait(panelOpen, 'keyboard focus opens the panel');
  await key('ArrowUp', 'ArrowUp', 38);
  assert.equal(
    await js(`document.querySelector('.mp').contains(document.activeElement)`),
    true,
    'Arrow up enters the panel',
  );
  await key('Escape', 'Escape', 27); // Esc：收起面板（与其他浮层一样，总控栏也随之收起）
  await wait(async () => !(await panelOpen()), 'Esc closes the panel');
  await reshow();

  // ---- 上一个 / 下一个媒体：在播放列表里切换；没有可去的一端变暗（位置不变、不移除）。
  await openPanel();
  await tap('#filebar .fb-play'); // 选中并播放当前的视频
  await wait(() => js(`look(${JSON.stringify(LONG)}).playing`), 'plays');
  await js(`el(${JSON.stringify(LONG)}).pause()`);
  await openPanel();
  // 列表两端是回绕的：第一个之前也有上一个，不变暗（没有可切换的项时才变暗，规则见 tests/core/mediapanel.test.mjs）。
  assert.deepEqual([(await btnState('prev')).disabled, (await btnState('next')).disabled], [false, false]);
  await tap('.mp [data-id="mp-next"]');
  await wait(
    () => js(`(p=>p?.name??p)(mvCtx.media.target()?.page)==='03 song.wav'`),
    'next media becomes the current file',
  );
  assert.equal(
    await js(`document.querySelector('.mp .mp-name').textContent`),
    '03 song',
    'The header follows the file',
  );
  await tap('.mp [data-id="mp-prev"]');
  await wait(() => js(`(p=>p?.name??p)(mvCtx.media.target()?.page)===${JSON.stringify(LONG)}`), 'previous media');
  await js(`mvClearQueue();reader.focus()`);
  await js(`toPage(${JSON.stringify(LONG)})`);
  await wait(() => js(`fb().name===${JSON.stringify(STEM)}`));
  await showBar();

  // ---- 音量：静音键 + 短滑杆；滚轮、方向键逐档；静音键的状态与提示。
  await openPanel();
  const vol = () => js('[mvCtx.media.volume,mvCtx.media.muted]');
  await js(`(r=>{r.value=50;r.dispatchEvent(new Event('input',{bubbles:true}));})(${MP('volume')})`);
  await wait(async () => (await vol())[0] === 0.5, 'the slider sets the volume');
  await tap('.mp [data-id="mp-mute"]');
  await wait(async () => (await vol())[1] === true, 'mute');
  assert.deepEqual(
    [(await btnState('mute')).pressed, (await btnState('mute')).label],
    ['true', 'Unmute'],
    'The mute button shows its state',
  );
  await tap('.mp [data-id="mp-mute"]');
  await wait(async () => (await vol())[1] === false, 'unmute');
  const [vx, vy] = await center('.mp .mp-vol');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: vx, y: vy, deltaX: 0, deltaY: -100 });
  await wait(async () => (await vol())[0] > 0.5, 'the wheel raises the volume');
  await js(`${MP('mute')}.focus()`);
  const v1 = (await vol())[0];
  await key('ArrowDown', 'ArrowDown', 40);
  await wait(async () => (await vol())[0] < v1, 'arrow keys nudge the volume');
  await closePanel();

  // ---- 播放速率：显示当前倍数的按钮（总控栏滚动速率按钮的同一个组件）：悬停弹出滑杆与常用档位（嵌套弹层，面板不收起），点击回到 1.0，滚轮、方向键逐档。
  await openPanel();
  const RATE_POP = '.dial-pop[data-for="mp-rate"]';
  assert.equal(
    await js(`${MP('rate')}.classList.contains('cb-rate')&&${MP('rate')}.classList.contains('cb-dial')`),
    true,
  );
  assert.equal(await js(`${MP('rate')}.textContent`), '1.0', 'The button shows the speed');
  assert.deepEqual(
    await js(`[${MP('rate')}.offsetWidth,${MP('rate')}.offsetHeight]`),
    [32, 32],
    'Same size as the other footer buttons',
  );
  await hover('.mp [data-id="mp-rate"]');
  await wait(
    () => js(`!!document.querySelector('${RATE_POP}:popover-open')`),
    'hovering the speed button opens its pop',
  );
  assert.deepEqual(await js(`[...document.querySelectorAll('${RATE_POP} .dial-preset')].map(b=>b.textContent)`), [
    '0.8×',
    '1.0×',
    '1.2×',
    '1.5×',
    '2.0×',
  ]);
  {
    const [x, y] = await center(RATE_POP + ' .dial-preset:nth-child(4)');
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await delay(500);
    assert.equal(await panelOpen(), true, 'The panel stays while the speed pop is open');
  }
  await tap(RATE_POP + ' .dial-preset:nth-child(4)');
  await wait(() => js('mvCtx.transport.playRate===1.5'), 'a preset sets the speed');
  assert.equal(await js(`${MP('rate')}.textContent`), '1.5', 'The button shows the speed');
  assert.equal(
    await js(`document.querySelector('${RATE_POP} .dial-preset[aria-pressed="true"]')?.textContent`),
    '1.5×',
    'The current preset is marked',
  );
  assert.equal(await js(`${MP('rate')}.getAttribute('aria-label')`), 'Playback speed 1.5×');
  await js(
    `(r=>{r.value=1.2;r.dispatchEvent(new Event('input',{bubbles:true}));})(document.querySelector('${RATE_POP} input'))`,
  );
  await wait(() => js('mvCtx.transport.playRate===1.2'), 'the slider sets the speed');
  await js(`${MP('rate')}.focus()`);
  await key('ArrowUp', 'ArrowUp', 38);
  await wait(() => js('mvCtx.transport.playRate===1.3'), 'arrow keys step the speed');
  const [rx, ry] = await center('.mp [data-id="mp-rate"]');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: rx, y: ry, deltaX: 0, deltaY: 100 });
  await wait(() => js('mvCtx.transport.playRate===1.2'), 'the wheel steps the speed');
  await tap('.mp [data-id="mp-rate"]');
  await wait(() => js('mvCtx.transport.playRate===1'), 'clicking resets to 1.0');
  assert.equal(await js(`${MP('rate')}.textContent`), '1.0');
  await closePanel();

  // ---- 标记：书签（视频的当前时间）、标记范围、封面；与文件行同一个组件。
  await openPanel();
  assert.equal((await btnState('cover')).disabled, false, 'A video can be the cover');
  await js(`el(${JSON.stringify(LONG)}).currentTime=1`);
  await tap('.mp [data-slot="bookmark"]');
  await wait(() => js(`fb().marks===1`), 'the bookmark appears on the progress bar');
  assert.deepEqual(
    await js(`import('./src/reader/session.ts').then(s=>s.current.bookmarks.map(b=>[b.page,typeof b.t]))`),
    [[LONG, 'number']],
  );
  await tap('.mp [data-slot="cover"]');
  await wait(
    () => js(`import('./src/reader/session.ts').then(s=>!!s.current.customCover)`),
    'cover set from the panel',
  );
  await closePanel();
  // 设置为视频的图：以当前画面写入这个视频的图（:vt:），完成后提示。
  await openPanel();
  assert.deepEqual(
    [(await btnState('vart')).disabled, (await btnState('vart')).label],
    [false, 'Set as video thumbnail'],
    'A video can set its thumbnail',
  );
  await tap('.mp [data-slot="vart"]');
  await wait(
    () =>
      js(
        `import('./src/reader/session.ts').then(async s=>{const {storage}=await import('./src/core/store.ts'),r=await storage().thumbs.get(s.current.id+':vt:'+${JSON.stringify(LONG)});return /^set@\\d+$/.test(r?.src??'')&&!r.stamp&&r.w===320;})`,
      ),
    'video thumbnail set from the panel',
  );
  await wait(() => js(`document.getElementById('notice').textContent==='Video thumbnail set'`), 'notice');
  await closePanel();

  // ---- 循环范围（播放列表的 queue.scope 轮换，与播放器面板同一个偏好）。
  await openPanel();
  const scope0 = await js('mvCtx.media.queue.scope');
  await tap('.mp [data-id="mp-scope"]');
  await wait(async () => (await js('mvCtx.media.queue.scope')) !== scope0, 'the loop scope rotates');
  const scope1 = await js('mvCtx.media.queue.scope');
  assert.equal(await js(`${MP('scope')}.getAttribute('aria-label').length>0`), true);
  await tap('.mp [data-id="mp-scope"]');
  await wait(async () => (await js('mvCtx.media.queue.scope')) !== scope1, 'rotates again');
  await js(`mvCtx.media.queue.setScope(${JSON.stringify(scope0)})`);
  await wait(async () => (await js('mvCtx.media.queue.scope')) === scope0);

  // ---- 合并进度条：按钮与选项在面板里，选项弹层开着时面板不收起；媒体功能面板不登记读时长的许可（合并开着也不读）。
  await js(`mvCtx.media.merge.set({on:true})`);
  await openPanel();
  await hover('.mp [data-id="mp-merge"]');
  await wait(() => js(`!!document.querySelector('.deck-merge-pop:popover-open')`), 'the merge options open');
  {
    const [x, y] = await center('.deck-merge-pop');
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await delay(600);
    assert.equal(await panelOpen(), true, 'The panel stays while its nested pop is open');
  }
  await delay(300);
  assert.equal(await js('mvCtx.media.merge.pending'), null, 'No duration reading without the player panel');
  assert.equal(await js(`${MP('merge')}.dataset.pending===undefined`), true);
  await js(`mvCtx.media.merge.set({on:false})`);
  await closePanel();

  // ---- 播放器模式与全屏：主区右端的按钮、头部右端；播放器模式入口作用于当前文件，全屏只有视频。
  await openPanel();
  assert.equal((await btnState('deck')).hidden, false);
  await tap('.mp [data-id="mp-deck"]');
  await wait(() => js('deckCalls.length===1'), 'the player mode entry is called');
  assert.deepEqual(await js('deckCalls'), [LONG]);
  assert.equal((await btnState('full')).disabled, false);
  await tap('.mp [data-id="mp-full"]');
  await wait(
    () =>
      js(
        `document.fullscreenElement===document.documentElement&&node(${JSON.stringify(LONG)}).classList.contains('mv-full')`,
      ),
    'fullscreen',
  );
  assert.equal(await js('fsCalls'), 1);
  await wait(async () => (await btnState('full')).label === 'Exit fullscreen', 'the button turns into exit');
  await tap('.mp [data-id="mp-full"]');
  await wait(() => js(`!document.fullscreenElement`), 'leaves fullscreen');
  await closePanel();

  // ---- 状态只在面板开着时更新：关着时改音量，打开时才取当前值；总控栏收起时面板随之收起。
  await js(`mvCtx.media.setVolume?.(0.2)`);
  const stale = await js(`${MP('volume')}.value`);
  await js(`mvCtx.media.setVolume(0.9)`);
  await wait(async () => (await vol())[0] === 0.9, 'the volume changed');
  assert.equal(await js(`${MP('volume')}.value`), stale, 'Not updated while closed');
  await openPanel();
  assert.equal(await js(`Number(${MP('volume')}.value)`), 90, 'Current when opened');
  await showBar(false);
  assert.equal(await panelOpen(), false, 'The panel closes with the control bar');
  await showBar();

  t.pass(
    'media panel: opens above the play button (left edges aligned) or the time (right edges aligned), 320 x 124, three rows on one column grid (name block and fullscreen, volume | previous / next and player mode, marks | play mode), keyboard entry, previous / next media, volume (slider, mute, wheel, arrows), playback speed button (the dial component: pop with slider and presets that keeps the panel open, wheel, arrows, reset), bookmark / section / cover, loop scope, merge options without the duration permit and without closing the panel, player mode entry and fullscreen, updates only while open, closes with the control bar',
  );
} finally {
  await t.close();
}
