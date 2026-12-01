// 播放器模式（src/media/deck.mjs）：进入（面板在 #deckLayer 里、画面进面板、阅读区被盖住且 inert）、退出（画面回页内、阅读位置不变、层收起）、
// Z 键与视频 / 音频上的中键进入、替身 frame 收到的外框（进入、退出时中心不动，只记播放器窗口的大小），切换时的过渡层。
// 独立临时配置 + OPFS 测试数据；视频、音频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';

const t = await openBrowser({
  name: 'deckmode',
  size: '1280,900',
  autoplay: true,
  media: true,
  lang: 'en-US',
  open: false,
});
const { cdp, js, wait, origin } = t;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  const CLIP = '01 clip.webm',
    SONG = '02 song.wav';
  await js(`(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Mode',{create:true});
    await mvMedia.write(dir,'01 clip.webm',await mvMedia.webm({seconds:8,width:640,height:360}));
    await mvMedia.write(dir,'02 song.wav',mvMedia.wav({seconds:9}));
    await mvMedia.write(dir,'03.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="teal"/></svg>'],{type:'image/svg+xml'}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js(`!!document.querySelector('#reader .page[data-name="${CLIP}"]')`), 'book opened');
  await js(`window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.P=name=>mvCtx.player.list().find(p=>p.page.name===name)??null;
    window.elOf=name=>P(name)?.el??null;
    window.track=()=>mvCtx.media.queue.track()?.page.name??null;
    window.layer=()=>document.getElementById('deckLayer');
    window.playFile=name=>mvCtx.media.queue.play({book:mvCtx.current,page:mvCtx.current.pages.find(p=>p.name===name)});`);

  // ---- 进入：入口按文件决定（音频成为当前曲目并播放）；面板在层里，画面进面板，阅读区被盖住（inert）。
  await js(`playFile('${SONG}')`);
  await wait(() => js(`track()==='${SONG}'&&!!elOf('${SONG}')&&!elOf('${SONG}').paused`), 'song plays');
  await js('mvCtx.media.queue.toggle()');
  await js(`reader.scrollTop=reader.scrollTop+120`);
  await wait(() => js('mvCtx.view.top>0'), 'scrolled');
  const top = await js('reader.scrollTop');
  const before = await js('mvCtx.view.anchor().name');
  await js('mvCtx.deck.entry(mvCtx.media.target())');
  await wait(() => js(`!!layer().querySelector(':scope>.deck .deck-screen audio')`), 'the picture is in the panel');
  assert.deepEqual(
    await js(
      `(()=>{const r=layer().getBoundingClientRect();return [mvCtx.deck.on,layer().hidden,r.width,r.height,reader.inert,document.getElementById('toolbar').inert,mvCtx.media.stage.where(),track(),mvCtx.deck.look().pressed];})()`,
    ),
    [true, false, 1280, 900, true, true, 'out', SONG, true],
    'The panel covers the window, the reader is inert, the track is in the panel',
  );
  assert.equal(
    await js('document.elementFromPoint(640,450).closest("#deckLayer")!==null'),
    true,
    'Nothing above the panel',
  );

  // ---- 退出：画面回页内、层收起、阅读位置不变。
  await js('mvCtx.deck.exit()');
  await wait(() => js('!mvCtx.deck.on'), 'exited');
  assert.deepEqual(
    await js(
      `[layer().hidden,!layer().querySelector('.deck'),reader.inert,document.getElementById('toolbar').inert,mvCtx.media.stage.where(),mvCtx.media.stage.container,!!node('${SONG}')?.contains(elOf('${SONG}')),mvCtx.view.anchor().name]`,
    ),
    [true, true, false, false, 'page', null, true, before],
    'The picture is back in the page and the reading position is kept',
  );
  await wait(() => js(`Math.abs(reader.scrollTop-${top})<2`), 'same scroll position');

  // ---- Z：进入（按当前文件），视频成为当前曲目并播放；在播放器模式里全局快捷键让路（reader/keys.mjs），退出用入口。
  await js(`playFile('${CLIP}')`);
  await wait(() => js(`track()==='${CLIP}'&&!!elOf('${CLIP}')&&!elOf('${CLIP}').paused`), 'clip plays');
  await cdp('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'z',
    code: 'KeyZ',
    windowsVirtualKeyCode: 90,
    text: 'z',
  });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90 });
  await wait(() => js(`mvCtx.deck.on&&!!layer().querySelector('.deck-screen video')`), 'Z enters with the video');
  assert.equal(await js(`!elOf('${CLIP}').paused`), true, 'Playing is not interrupted');
  await js('mvCtx.deck.exit()');
  await wait(() => js('!mvCtx.deck.on'), 'exited again');

  // ---- 中键：音频上按中键 = 进入播放器模式并播放它。
  await js(`mvCtx.media.queue.stop?.();reader.scrollTop=node('${SONG}').offsetTop-100`);
  await wait(() => js(`!!node('${SONG}')`), 'song page');
  const c = await js(
    `(()=>{const r=node('${SONG}').querySelector('.mv-card')?.getBoundingClientRect()??node('${SONG}').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
  );
  await cdp('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: c[0],
    y: c[1],
    button: 'middle',
    buttons: 4,
    clickCount: 1,
  });
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: c[0],
    y: c[1],
    button: 'middle',
    buttons: 0,
    clickCount: 1,
  });
  await wait(() => js(`mvCtx.deck.on&&track()==='${SONG}'&&!elOf('${SONG}').paused`), 'middle click enters and plays');
  await js('mvCtx.deck.exit()');

  // ---- 过渡层：切换时出现、不挡指针，播完即移除。
  await js('mvCtx.deck.exit()');
  await js('mvCtx.deck.enter()');
  assert.equal(
    await js(`getComputedStyle(document.getElementById('deckVeil')).pointerEvents`),
    'none',
    'Transition layer',
  );
  await wait(() => js(`!document.getElementById('deckVeil')`), 'the transition layer is removed');
  await js('mvCtx.deck.exit()');
  await wait(() => js(`!document.getElementById('deckVeil')`), 'removed after leaving too');

  // ---- 窗口外框（替身 frame）：进入时改成播放器的大小（没有记录：480×540）、中心不动，退出时存下大小并还原进入前的大小。
  await js(`window.applied=[];window.cur={x:30,y:20,width:700,height:500};
    mvCtx.deck.frame={can:()=>true,rect:()=>({...cur}),apply:r=>{applied.push(r);Object.assign(cur,r);}};
    mvCtx.deck.enter()`);
  await wait(() => js('mvCtx.deck.on'), 'entered with a frame');
  assert.deepEqual(await js('applied'), [{ x: 140, y: 0, width: 480, height: 540 }], 'The player frame, same centre');
  await js('cur.x=150;cur.width=520;window.dispatchEvent(new Event("resize"))');
  await js('mvCtx.deck.exit()');
  assert.deepEqual(
    await js('applied.slice(1)'),
    [{ x: 60, y: 20, width: 700, height: 500 }],
    'The size from before, centred on the player',
  );
  assert.deepEqual(
    await js(`JSON.parse(localStorage.getItem('mv2:deckWindow'))`),
    { width: 520, height: 540 },
    'The player size is remembered',
  );
  await js('applied.length=0;mvCtx.deck.enter()');
  assert.deepEqual(
    await js('applied'),
    [{ x: 150, y: 0, width: 520, height: 540 }],
    'Entered with the remembered size, same centre',
  );
  await js('mvCtx.deck.exit()');

  // ---- 关掉应用时是什么样子，重新打开还是什么样子。重新打开：先离开到空白页（旧文档销毁、锁释放），再打开应用（一次新的导航，不是刷新）。
  // 应用窗口用页面脚本之前装好的替身（无头浏览器里是标签页：resizeTo / moveTo 无效）：外框 __f 起初从 sessionStorage 的 testFrame 读（即浏览器恢复出的窗口）。
  assert.equal(await js(`localStorage.getItem('mv2:deckLast')`), null, 'Closed in the reading view: nothing kept');
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(()=>{let f=null;try{f=JSON.parse(sessionStorage.getItem('testFrame')||'null');}catch{}if(!f)return;window.__f=f;window.__calls=[];
      const mm=window.matchMedia.bind(window);window.matchMedia=q=>q==='(display-mode: browser)'?{matches:false,addEventListener(){},removeEventListener(){}}:mm(q);
      for(const [k,key] of [['screenX','x'],['screenY','y'],['outerWidth','width'],['outerHeight','height']])Object.defineProperty(window,k,{get:()=>f[key],configurable:true});
      window.resizeTo=(w,h)=>{f.width=w;f.height=h;__calls.push(['size',w,h]);};window.moveTo=(x,y)=>{f.x=x;f.y=y;__calls.push(['move',x,y]);};
      if(sessionStorage.getItem('testSecond'))navigator.locks.request('mangaview-window',{mode:'shared'},()=>new Promise(()=>{}));})()`,
  });
  const frameNow = `[screenX,screenY,outerWidth,outerHeight]`,
    kept = () => js(`JSON.parse(localStorage.getItem('mv2:deckLast'))`);
  const reopen = async (browserFrame, second = false) => {
    await js(
      `sessionStorage.setItem('testFrame',JSON.stringify(${JSON.stringify(browserFrame)}));${second ? "sessionStorage.setItem('testSecond','1')" : "sessionStorage.removeItem('testSecond')"}`,
    );
    await cdp('Page.navigate', { url: 'about:blank' });
    await wait(() => js(`location.href==='about:blank'`), 'closed');
    await cdp('Page.navigate', { url: origin });
    await wait(() => js('!!window.mvCtx?.started'), 'reopened');
  };
  // 屏幕可用区域是 800×600。
  const normal = { x: 20, y: 20, width: 700, height: 500 },
    player = { x: 130, y: 0, width: 480, height: 540 };
  await js(`localStorage.removeItem('mv2:deckWindow')`);
  await reopen(normal);
  await delay(300);
  assert.deepEqual(
    await js(`[mvCtx.deck.on,__calls]`),
    [false, []],
    'Closed in the reading view: opens there, window untouched',
  );
  await js('mvCtx.deck.enter()');
  assert.deepEqual(await kept(), { before: normal, frame: player }, 'Entering keeps both frames');
  // 在播放器模式里挪了窗口之后关掉：记下关闭时的位置。浏览器自己恢复好了：不动窗口。
  const moved = { ...player, x: 40, y: 60 };
  await js(`Object.assign(__f,${JSON.stringify(moved)})`);
  await reopen(moved);
  await wait(() => js('mvCtx.deck.on'), 'reopens in player mode');
  assert.deepEqual(await js('__calls'), [], 'Restored by the browser: the window is left as it is');
  assert.deepEqual(await kept(), { before: normal, frame: moved });
  // 退出：大小还原为进入前的，中心与播放器窗口现在的重合（夹进屏幕）。
  await js('mvCtx.deck.exit()');
  assert.deepEqual(await js(frameNow), [0, 80, 700, 500], 'Exit after reopening: the reading size again');
  assert.equal(await kept(), null);
  // 浏览器恢复出来的窗口与记录不一致：改成记下的播放器外框。（阅读界面里关闭会删掉记录，这里在它之后再写回。）
  await js(
    `addEventListener('pagehide',()=>localStorage.setItem('mv2:deckLast',JSON.stringify(${JSON.stringify({ before: normal, frame: player })})))`,
  );
  await reopen(normal);
  await wait(() => js('mvCtx.deck.on'), 'reopens in player mode again');
  assert.deepEqual(
    await js(frameNow),
    [player.x, player.y, player.width, player.height],
    'The player frame is restored',
  );
  // 刷新：仍在播放器模式，不动窗口。
  await js(`sessionStorage.setItem('testFrame',JSON.stringify(__f));window.__old=1`);
  await cdp('Page.reload');
  await wait(() => js('!window.__old&&!!window.mvCtx?.started&&mvCtx.deck.on'), 'a reload stays in player mode');
  assert.deepEqual(await js('__calls'), []);
  // 别的窗口开着时新开的窗口从阅读界面开始。
  await reopen(normal, true);
  await delay(600);
  assert.deepEqual(
    await js(`[mvCtx.deck.on,__calls]`),
    [false, []],
    'Another window is open: the new one starts in the reading view',
  );

  t.pass(
    'player mode: entering puts the panel in the layer with the picture and covers the reader (inert), leaving brings the picture back and keeps the reading position, Z and the middle button enter, the window frame (stub) takes the remembered player size on entering and the previous size on leaving, keeping the centre, closing and reopening comes back in the same mode with the same window frame (not in a second window)',
  );
} finally {
  if (t.errors.length) console.error('Page errors:', t.errors);
  await t.close();
}
