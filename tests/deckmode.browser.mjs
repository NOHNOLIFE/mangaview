// 播放器模式（src/media/deck.mjs）：进入（面板在 #deckLayer 里、画面进面板、阅读区被盖住且 inert）、退出（画面回页内、阅读位置不变、层收起）、
// Z 键与视频 / 音频上的中键进入、替身 frame 收到的外框（进入时是播放器的外框，退出时还原）。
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
try {
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('mv2:autoplay','false');` });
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

  // ---- 窗口外框（替身 frame）：进入时改成播放器的外框（没有记录：位置不动、480×540），退出时存下并还原进入前的外框。
  await js(`window.applied=[];window.cur={x:30,y:20,width:700,height:500};
    mvCtx.deck.frame={can:()=>true,rect:()=>({...cur}),apply:r=>{applied.push(r);Object.assign(cur,r);}};
    mvCtx.deck.enter()`);
  await wait(() => js('mvCtx.deck.on'), 'entered with a frame');
  assert.deepEqual(await js('applied'), [{ x: 30, y: 20, width: 480, height: 540 }], 'The player frame');
  await js('cur.x=60;cur.width=520;window.dispatchEvent(new Event("resize"))');
  await js('mvCtx.deck.exit()');
  assert.deepEqual(
    await js('applied.slice(1)'),
    [{ x: 30, y: 20, width: 700, height: 500 }],
    'The frame from before is restored',
  );
  assert.deepEqual(
    await js(`JSON.parse(localStorage.getItem('mv2:deckWindow'))`),
    { x: 60, y: 20, width: 520, height: 540 },
    'The player frame is remembered',
  );
  await js('applied.length=0;mvCtx.deck.enter()');
  assert.deepEqual(
    await js('applied'),
    [{ x: 60, y: 20, width: 520, height: 540 }],
    'Entered with the remembered frame',
  );
  await js('mvCtx.deck.exit()');
  t.pass(
    'player mode: entering puts the panel in the layer with the picture and covers the reader (inert), leaving brings the picture back and keeps the reading position, Z and the middle button enter, the window frame (stub) becomes the remembered player frame on entering and is restored on leaving',
  );
} finally {
  if (t.errors.length) console.error('Page errors:', t.errors);
  await t.close();
}
