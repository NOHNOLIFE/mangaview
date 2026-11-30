// 播放器模式：同一个窗口里，播放器面板（deckview.mjs，装在 #deckLayer）盖满整个窗口，显示后台播放的画面并在里面完成全部播放列表操作；
// 退出后回到进入前的界面。它不是另一套播放：曲目、进度、列表与阅读区是同一份，只是当前曲目的画面显示在哪里不同（ctx.media.stage，stage.mjs）：
// 播放器模式开着，画面就在面板里；关着就在页内。不用浏览器的画中画窗口，面板只存在于主文档。
// - 入口：总控栏媒体功能面板的「播放器模式」（media/mediapanel.mjs：调用 ctx.deck.entry(当前文件)，按下状态与提示取 ctx.deck.look(当前文件)）、
//   音频卡片按钮行上的同一个按钮（ctx.player.add，只上音频卡片）、Z 键（ctx.keys，键位登记在 panels/help.mjs）、视频、音频上的中键。
//   作用的文件：面板 / Z 是当前文件（ctx.media.target()），音频卡片是该卡片。做什么由 core/deck.mjs entry 决定：已在播放器模式 → 退出；
//   否则视频、音频成为当前曲目并开始播放（已在播放的不中断、进度不变）后进入，图片或没有文件只进入。
// - 进入（enter(文件?)）：停止自动滚动、退出视频全屏、ctx.flush()（阅读位置先存下）、收起已弹出的悬浮层；在 #deckLayer（盖满窗口，层级在阅读区与各栏之上、
//   对话框之下，样式在 deck.css）里 mount 面板（deckview.mjs，keys 传 window），面板的内容区登记为显示位置（stage.take）；
//   阅读区停摆：正文视图暂停（ctx.view.pause()：不因窗口尺寸变化重排、不读图，退出时按进入前的锚点重排一次），body 下被盖住的元素 inert
//   （不响应指针与焦点），reader/keys.mjs 的全局快捷键让路；面板的按键在 deckkeys.mjs（Esc、Z 退出）。
// - 退出（exit()）：保存并还原窗口外框、画面收回页内（stage.drop）、销毁面板、取消 inert、恢复正文视图，焦点回到进入前的元素；阅读位置不变。
// - 窗口的外框（只在应用窗口里：!matchMedia('(display-mode: browser)').matches；应用窗口里 resizeTo / moveTo 不需要用户手势，浏览器标签页里无效）：
//   进入时记下当前外框（screenX / screenY / outerWidth / outerHeight，存 sessionStorage，刷新后仍能还原），把窗口改成播放器的外框
//   （布局类偏好 'deckWindow' = {x, y, width, height}，没有记录时位置不动、480×540，夹在当前屏幕的可用区域内，规则见 core/deck.mjs deckRect）；
//   播放器模式期间窗口尺寸变化后去抖（SAVE_AFTER）保存，退出时再存一次并还原进入前的外框。窗口最大化或全屏时不改窗口。
//   真正动窗口的几行经 ctx.deck.frame = {can(), rect(), apply(外框)}，自动化测试用替身（无头浏览器里是标签页，can() 为假）；mount 的 resize 传 frame.can()。
// - 是否在播放器模式记在 sessionStorage：刷新后回到播放器模式（不再改窗口，进入前的外框仍记着）；新开的窗口（window.open 会带上打开者的 sessionStorage，
//   所以只在导航类型为刷新时才接上）从阅读界面开始。
// - 中键：视频、音频上按中键（阅读区的媒体页、缩略图栏与全屏缩略图里的媒体格子，经 ui/middle.mjs 的 middle(容器, resolve, ctx) 接入）= play：
//   成为当前曲目并开始播放（已在播放的不中断），没进入播放器模式就进入；这些元素上按下中键时取消默认动作，不触发浏览器的中键自动滚动。
// - 进入 / 退出时派发 ctx.emit('media', 'deck')；进入 / 退出与显示位置变化（'display'）时重画播放器上登记的按钮（入口按钮的按下状态）。
// 接口 ctx.deck：on（是否在播放器模式）；enter(文件?)、exit()；entry(文件)（入口的动作，文件为 {book, page, kind}，可为 null）；
// look(文件) → {pressed, label}（入口按钮的状态：再按即退出时按下，label 为文案 key）；
// play(文件)（中键的动作，文件为 {book, page}，不是视频、音频的不做）；mount(容器, {keys, resize})（把面板装进容器，见 deckview.mjs）；
// frame：{can(), rect(), apply(外框)}。
import { extend } from '../core/lang.mjs';
import { pageKind } from '../core/model.mjs';
import { prefix } from '../core/prefs.mjs';
import { entry as decide, screenArea, deckRect, backRect, maximized } from '../core/deck.mjs';
import { install as viewer } from './deckview.mjs';

extend({
  deckClose: ['Exit player mode', '退出播放器模式', 'プレーヤーモードを終了', '플레이어 모드 종료'],
});
const FRAME_KEY = 'deckWindow', // 布局类偏好：播放器的外框 {x, y, width, height}
  MODE = prefix + 'deckMode', // sessionStorage：{before: 进入前的外框 | null}，在播放器模式时才有
  SAVE_AFTER = 500; // 窗口大小停止变化这么久后保存
const rect = () => ({ x: window.screenX, y: window.screenY, width: window.outerWidth, height: window.outerHeight });
const area = () => screenArea(globalThis.screen);
// 真正动窗口的几行（应用窗口里 resizeTo / moveTo 不需要用户手势；浏览器标签页里无效，can() 为假）。
const realFrame = () => ({
  can: () =>
    !matchMedia('(display-mode: browser)').matches && !document.fullscreenElement && !maximized(rect(), area()),
  rect,
  apply(r) {
    try {
      window.resizeTo(r.width, r.height);
      window.moveTo(r.x, r.y);
    } catch {
      // 窗口不允许改（标签页）：保持原样
    }
  },
});
function recorded() {
  try {
    return JSON.parse(sessionStorage.getItem(MODE));
  } catch {
    return null;
  }
}
function record(v) {
  try {
    if (v) sessionStorage.setItem(MODE, JSON.stringify(v));
    else sessionStorage.removeItem(MODE);
  } catch {}
}
// 这次载入是刷新（或前进 / 后退）：只有这时才回到播放器模式，新开的窗口从阅读界面开始。
const reloaded = () => {
  const t = performance.getEntriesByType?.('navigation')?.[0]?.type;
  return t === 'reload' || t === 'back_forward';
};
// 进入时不盖住、也不设 inert 的 body 子元素：对话框（照常在上面打开）、提示条、停放媒体的容器、窗口拖动条、图标 sprite、脚本。
const KEEP = 'dialog,script,svg.sprite,#notice,#mv-park,#win-drag,[popover]';

export function install(ctx) {
  const mount = viewer(ctx);
  const P = { view: null, before: null, focus: null, inert: [], saving: 0 };
  const layer = ctx.make('div');
  layer.id = 'deckLayer';
  layer.hidden = true;
  document.body.append(layer);
  ctx.prefs.add(FRAME_KEY);
  const Q = () => ctx.media.queue,
    stage = () => ctx.media.stage,
    frame = () => ctx.deck.frame;
  ctx.deck = {
    get on() {
      return !!P.view;
    },
    enter,
    exit,
    entry: act,
    look,
    play,
    mount,
    frame: realFrame(),
  };

  // 入口按钮的状态：再按即退出时按下、提示写「退出播放器模式」。
  function look() {
    const on = !!P.view;
    return { pressed: on, label: on ? 'deckClose' : 'deckPanel' };
  }
  function act(file) {
    const w = decide({ on: !!P.view, kind: file?.kind ?? null });
    if (w === 'exit') return exit();
    enter(w === 'play' ? file : null);
  }
  // 让 file 成为当前曲目并在播放（已是当前曲目的不重新开始，暂停着的继续）。
  function startOn(file) {
    const tr = Q().track();
    if (!tr || tr.book !== file.book || tr.page !== file.page) Q().play({ book: file.book, page: file.page });
    else if (!Q().playing()) Q().toggle();
  }
  // 中键：成为当前曲目并播放（已在播放的不中断），没进入播放器模式就进入。
  function play(file) {
    const kind = file?.page && pageKind(file.page);
    if (kind !== 'video' && kind !== 'audio') return;
    if (P.view) startOn(file);
    else enter(file);
  }

  // ---- 进入
  // file：视频、音频时成为当前曲目并播放；resume：刷新后回到播放器模式（不改窗口，进入前的外框沿用记录）。
  function enter(file = null, resume = false) {
    if (P.view) {
      if (file) startOn(file);
      return;
    }
    if (ctx.transport.running) ctx.transport.stop();
    const full = ctx.player.list().find((p) => ctx.media.isFull(p));
    if (full) ctx.media.fullscreen(full);
    ctx.flush();
    for (const el of document.querySelectorAll(':popover-open')) {
      try {
        el.hidePopover();
      } catch {}
    }
    P.focus = document.activeElement;
    const can = frame().can();
    if (resume) P.before = recorded()?.before ?? null;
    else {
      P.before = can ? frame().rect() : null;
      record({ before: P.before });
    }
    layer.hidden = false;
    P.inert = [...document.body.children].filter((el) => el !== layer && !el.inert && !el.matches(KEEP));
    for (const el of P.inert) el.inert = true;
    ctx.view.pause();
    P.view = mount(layer, { keys: window, resize: can });
    stage().take(P.view.screen);
    if (file) startOn(file);
    if (!resume && can) frame().apply(deckRect(ctx.get(FRAME_KEY), P.before, area()));
    window.addEventListener('resize', onResize);
    changed();
  }

  // ---- 退出
  function exit() {
    const view = P.view;
    if (!view) return;
    P.view = null;
    window.removeEventListener('resize', onResize);
    clearTimeout(P.saving);
    P.saving = 0;
    const before = P.before;
    P.before = null;
    if (before && frame().can()) {
      ctx.put(FRAME_KEY, frame().rect());
      const back = backRect(before, area());
      if (back) frame().apply(back);
    }
    record(null);
    view.destroy();
    stage().drop();
    layer.hidden = true;
    for (const el of P.inert) el.inert = false;
    P.inert = [];
    ctx.view.resume();
    const back = P.focus;
    P.focus = null;
    if (back?.isConnected && back !== document.body) back.focus({ preventScroll: true });
    else ctx.main.focus({ preventScroll: true });
    changed();
  }

  // 播放器模式期间窗口大小变了：去抖保存（退出时再存一次）。
  function onResize() {
    clearTimeout(P.saving);
    P.saving = setTimeout(save, SAVE_AFTER);
  }
  function save() {
    P.saving = 0;
    if (P.view && P.before && frame().can()) ctx.put(FRAME_KEY, frame().rect());
  }
  window.addEventListener('pagehide', () => P.saving && save());

  function changed() {
    ctx.emit('media', 'deck');
    ctx.player.refresh();
  }
  ctx.on('media', (key) => {
    if (key === 'display') ctx.player.refresh();
  });

  // 刷新后回到播放器模式（应用启动完成之后）。
  if (recorded() && reloaded()) {
    (async () => {
      for (let i = 0; i < 200 && !ctx.started; i++) await new Promise((r) => setTimeout(r, 50));
      if (ctx.started && !P.view) enter(null, true);
    })();
  } else record(null);

  // ---- 入口（面板的按钮在 media/mediapanel.mjs，经 ctx.deck.entry / look）
  ctx.player.add({
    id: 'deck',
    icon: 'deck',
    label: 'deckPanel',
    order: 30,
    kinds: ['audio'],
    click: (p) => act(p),
    state: () => look(),
  });
  // Z：等同面板里的「播放器模式」（作用于当前文件）；在播放器模式里 reader/keys.mjs 不再分派，退出由面板的按键处理（deckkeys.mjs）。
  ctx.keys.push({
    down(e) {
      if (e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return false;
      e.preventDefault();
      if (!e.repeat) act(ctx.media.target());
      return true;
    },
  });
}
