// 播放器模式：同一个窗口里，播放器面板（deckview.ts，装在 #deckLayer）盖满整个窗口，显示后台播放的画面并在里面完成全部播放列表操作；
// 退出后回到进入前的界面。它不是另一套播放：曲目、进度、列表与阅读区是同一份，只是当前曲目的画面显示在哪里不同（ctx.media.stage，stage.ts）：
// 播放器模式开着，画面就在面板里；关着就在页内。面板只存在于本文档（全应用只有一个文档）。
// - 入口：总控栏媒体功能面板的「播放器模式」（media/mediapanel.ts：调用 ctx.deck.entry(当前文件)，按下状态与提示取 ctx.deck.look(当前文件)）、
//   音频卡片按钮行上的同一个按钮（ctx.player.add，只上音频卡片）、Z 键（ctx.keys，键位登记在 panels/help.ts）、视频、音频上的中键。
//   作用的文件：面板 / Z 是当前文件（ctx.media.target()），音频卡片是该卡片。做什么由 core/deck.ts entry 决定：已在播放器模式 → 退出；
//   否则视频、音频成为当前曲目并开始播放（已在播放的不中断、进度不变）后进入，图片或没有文件只进入。
// - 进入（enter(文件?)）：停止自动滚动、退出视频全屏、ctx.flush()（阅读位置先存下）、收起已弹出的悬浮层；在 #deckLayer（盖满窗口，层级在阅读区与各栏之上、
//   对话框之下，样式在 deck.css）里 mount 面板（deckview.ts，keys 传 window），面板的内容区登记为显示位置（stage.take）；
//   阅读区停摆：正文视图暂停（ctx.view.pause()：不因窗口尺寸变化重排、不读图，退出时按进入前的锚点重排一次），body 下被盖住的元素 inert
//   （不响应指针与焦点），reader/keys.ts 的全局快捷键让路；面板的按键在 deckkeys.ts（Esc、Z 退出）。
// - 进入、退出的过渡（veil）：盖一层底色后淡出（只改不透明度，不挡指针），同时遮住窗口改大小时的重排；系统设了减少动态效果、
//   窗口在后台、刷新后接回时没有。窗口外框一步到位，不逐帧改（resizeTo / moveTo 逐帧调用会抖动）。
// - 退出（exit()）：保存播放器窗口大小并还原窗口外框、画面收回页内（stage.drop）、销毁面板、取消 inert、恢复正文视图，焦点回到进入前的元素；阅读位置不变。
// - 窗口的外框（只在应用窗口里：!matchMedia('(display-mode: browser)').matches；应用窗口里 resizeTo / moveTo 不需要用户手势，浏览器标签页里无效）：
//   进入时记下当前外框（screenX / screenY / outerWidth / outerHeight，存 sessionStorage，刷新后仍能还原），把窗口改成播放器的大小
//   （布局类偏好 'deckWindow' = {width, height}，没有记录时 480×540），中心与当前窗口重合，夹在当前屏幕的可用区域内（core/deck.ts deckRect）；
//   播放器模式期间窗口尺寸变化后去抖（SAVE_AFTER）保存大小，退出时再存一次并还原进入前的大小，中心与播放器窗口现在的重合
//   （没挪过就回到原位，backRect）。窗口最大化或全屏时不改窗口。
//   真正动窗口的几行经 ctx.deck.frame = {can(), rect(), apply(外框)}，自动化测试用替身（无头浏览器里是标签页，can() 为假）；mount 的 resize 传 frame.can()。
// - 是否在播放器模式记在 sessionStorage：刷新后回到播放器模式（不再改窗口，进入前的外框仍记着）；新开的窗口（window.open 会带上打开者的 sessionStorage，
//   所以只在导航类型为刷新时才接上）。
// - 关掉应用时是什么样子，再打开还是什么样子：最后关闭的窗口在播放器模式时，localStorage 里留着 {进入前的外框, 播放器窗口的外框}（LAST；进入、窗口大小变化、
//   关闭时写，退出播放器模式与在普通模式里关闭时删掉，所以以最后关闭的窗口为准——浏览器记应用窗口的大小与位置也是这个规则）。启动时应用没有别的窗口开着
//   （Web Locks：每个窗口持有一个共享锁 WINDOW_LOCK）且有这份记录，就回到播放器模式；窗口外框由浏览器恢复，与记录不一致时（应用窗口里）改成记录的
//   （core/deck.ts restoreRect）。两种模式各有各的大小与位置，只有切换时才按中心对齐。别的窗口开着时新开的窗口（含窗口副本）从阅读界面开始。
// - 中键：视频、音频上按中键（阅读区的媒体页、缩略图栏与全屏缩略图里的媒体格子，经 ui/middle.ts 的 middle(容器, resolve, ctx) 接入）= play：
//   成为当前曲目并开始播放（已在播放的不中断），没进入播放器模式就进入；这些元素上按下中键时取消默认动作，不触发浏览器的中键自动滚动。
// - 进入 / 退出时派发 ctx.emit('media', 'deck')；进入 / 退出与显示位置变化（'display'）时重画播放器上登记的按钮（入口按钮的按下状态）。
// 接口 ctx.deck：on（是否在播放器模式）；enter(文件?)、exit()；entry(文件)（入口的动作，文件为 {book, page, kind}，可为 null）；
// look(文件) → {pressed, label}（入口按钮的状态：再按即退出时按下，label 为文案 key）；
// play(文件)（中键的动作，文件为 {book, page}，不是视频、音频的不做）；mount(容器, {keys, resize})（把面板装进容器，见 deckview.ts）；
// frame：{can(), rect(), apply(外框)}。
import { extend } from '../core/lang.ts';
import { pageKind } from '../core/model.ts';
import { prefix } from '../core/prefs.ts';
import {
  entry as decide,
  screenArea,
  deckRect,
  backRect,
  maximized,
  lastState,
  usableRect,
  restoreRect,
} from '../core/deck.ts';
import type { DeckLastState } from '../core/deck.ts';
import { isFrozen } from '../core/store.ts';
import { install as viewer } from './deckview.ts';
import type { Ctx } from '../types/ctx.ts';
import type { WindowRect, WindowSize } from '../types/prefs.ts';
import type { DeckFile, DeckFrame, DeckLook, DeckViewHandle, MediaFileRef } from './types.ts';

extend({
  deckClose: ['Exit player mode', '退出播放器模式', 'プレーヤーモードを終了', '플레이어 모드 종료'],
});
const FRAME_KEY = 'deckWindow', // 布局类偏好：播放器窗口的大小 {width, height}
  MODE = prefix + 'deckMode', // sessionStorage：{before: 进入前的外框 | null}，在播放器模式时才有
  LAST = prefix + 'deckLast', // localStorage：{before, frame}，最后关闭的窗口在播放器模式时才有（见文件开头）
  WINDOW_LOCK = 'mangaview-window', // 每个打开着的窗口持有的共享锁
  SAVE_AFTER = 500, // 窗口大小停止变化这么久后保存
  VEIL_MS = 240; // 切换过渡的时长

interface ModeRecord {
  before: WindowRect | null;
}

const rect = (): WindowRect => ({
  x: window.screenX,
  y: window.screenY,
  width: window.outerWidth,
  height: window.outerHeight,
});
const area = (): WindowRect | null => screenArea(globalThis.screen);
// 真正动窗口的几行（应用窗口里 resizeTo / moveTo 不需要用户手势；浏览器标签页里无效，can() 为假）。
const realFrame = (): DeckFrame => ({
  can: () =>
    !matchMedia('(display-mode: browser)').matches && !document.fullscreenElement && !maximized(rect(), area()),
  rect,
  apply(r: WindowRect) {
    try {
      window.resizeTo(r.width, r.height);
      window.moveTo(r.x, r.y);
    } catch {
      // 窗口不允许改（标签页）：保持原样
    }
  },
});
function recorded(): ModeRecord | null {
  try {
    return JSON.parse(sessionStorage.getItem(MODE) ?? 'null') as ModeRecord | null;
  } catch {
    return null;
  }
}
function record(v: ModeRecord | null): void {
  try {
    if (v) sessionStorage.setItem(MODE, JSON.stringify(v));
    else sessionStorage.removeItem(MODE);
  } catch {}
}
function remembered(): DeckLastState | null {
  try {
    return lastState(JSON.parse(localStorage.getItem(LAST) ?? 'null'));
  } catch {
    return null;
  }
}
// 应用此前没有别的窗口开着；顺带登记本窗口（锁一直持有到窗口关闭或重新载入）。没有 Web Locks 时当作只有本窗口。
async function firstWindow(): Promise<boolean> {
  const locks = navigator.locks;
  if (!locks) return true;
  const { held } = await locks.query();
  locks.request(WINDOW_LOCK, { mode: 'shared' }, () => new Promise<never>(() => {}));
  return !(held ?? []).some((l) => l.name === WINDOW_LOCK);
}
// 这次载入是刷新（或前进 / 后退）：只有这时才回到播放器模式，新开的窗口从阅读界面开始。
const reloaded = (): boolean => {
  const nav = performance.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined;
  const t = nav?.type;
  return t === 'reload' || t === 'back_forward';
};
// 进入时不盖住、也不设 inert 的 body 子元素：对话框（照常在上面打开）、提示条、停放媒体的容器、窗口拖动条、图标 sprite、脚本。
const KEEP = 'dialog,script,svg.sprite,#notice,#mv-park,#win-drag,[popover]';

export function install(ctx: Ctx): void {
  const mount = viewer(ctx);
  const P: {
    view: DeckViewHandle | null;
    before: WindowRect | null;
    frame: WindowRect | null;
    focus: Element | null;
    inert: HTMLElement[];
    saving: number;
  } = { view: null, before: null, frame: null, focus: null, inert: [], saving: 0 };
  const layer = ctx.make('div');
  layer.id = 'deckLayer';
  layer.hidden = true;
  document.body.append(layer);
  ctx.prefs.add(FRAME_KEY);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)'),
    veil = ctx.make('div');
  veil.id = 'deckVeil';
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
  function look(): DeckLook {
    const on = !!P.view;
    return { pressed: on, label: on ? 'deckClose' : 'deckPanel' };
  }
  function act(file?: DeckFile | null): void {
    const w = decide({ on: !!P.view, kind: file?.kind ?? null });
    if (w === 'exit') return exit();
    enter(w === 'play' ? (file ?? null) : null);
  }
  // 让 file 成为当前曲目并在播放（已是当前曲目的不重新开始，暂停着的继续）。
  function startOn(file: MediaFileRef): void {
    const tr = Q().track();
    if (!tr || tr.book !== file.book || tr.page !== file.page) Q().play({ book: file.book, page: file.page });
    else if (!Q().playing()) Q().toggle();
  }
  // 中键：成为当前曲目并播放（已在播放的不中断），没进入播放器模式就进入。
  function play(file?: MediaFileRef | null): void {
    const kind = file?.page && pageKind(file.page);
    if (!file || (kind !== 'video' && kind !== 'audio')) return;
    if (P.view) startOn(file);
    else enter(file);
  }

  // ---- 进入
  // file：视频、音频时成为当前曲目并播放；resume：刷新或重新打开后回到播放器模式（进入前的外框沿用记录，不按切换来摆窗口）；
  // at：重新打开时记下的播放器窗口外框（浏览器没恢复成这样的改过去）。
  function enter(file: DeckFile | null = null, resume = false, at: WindowRect | null = null): void {
    if (P.view) {
      if (file) startOn(file);
      return;
    }
    if (ctx.transport.running) ctx.transport.stop();
    const full = ctx.player.list().find((p) => ctx.media.isFull(p));
    if (full) ctx.media.fullscreen(full);
    ctx.flush();
    for (const el of document.querySelectorAll<HTMLElement>(':popover-open')) {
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
    P.inert = [...document.body.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== layer && !el.inert && !el.matches(KEEP),
    );
    for (const el of P.inert) el.inert = true;
    ctx.view.pause();
    P.view = mount(layer, { keys: window, resize: can });
    stage().take(P.view.screen);
    if (file) startOn(file);
    P.frame = at;
    const to = !can
      ? null
      : resume
        ? restoreRect(at, frame().rect(), area())
        : P.before
          ? deckRect(ctx.get(FRAME_KEY), P.before, area())
          : null;
    if (to) frame().apply(to);
    window.addEventListener('resize', onResize);
    if (!resume) {
      keepLast();
      transition();
    }
    changed();
  }

  // ---- 退出
  function exit(): void {
    const view = P.view;
    if (!view) return;
    P.view = null;
    window.removeEventListener('resize', onResize);
    clearTimeout(P.saving);
    P.saving = 0;
    const before = P.before;
    P.before = P.frame = null;
    if (before && frame().can()) {
      const cur = frame().rect();
      keepSize(cur);
      const back = backRect(before, cur, area());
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
    if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
    else ctx.main.focus({ preventScroll: true });
    keepLast();
    transition();
    changed();
  }

  // 记下关掉应用时的样子（见文件开头）。清除、导入数据期间（isFrozen）不写。
  function keepLast(): void {
    if (isFrozen()) return;
    try {
      if (!P.view) {
        localStorage.removeItem(LAST);
        return;
      }
      if (frame().can()) {
        const now = frame().rect();
        if (usableRect(now)) P.frame = now;
      }
      localStorage.setItem(LAST, JSON.stringify({ before: P.before, frame: P.frame }));
    } catch {}
  }

  // 切换过渡：底色盖住刚换好的界面，停一小段（等窗口改完大小）后淡出。连续切换时从头再来。
  function transition(): void {
    for (const a of veil.getAnimations()) a.cancel();
    veil.remove();
    if (reduced.matches || document.hidden) return;
    document.body.append(veil);
    const fade = veil.animate([{ opacity: 1 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], {
      duration: VEIL_MS,
      easing: 'ease-out',
    });
    fade.onfinish = () => veil.remove();
  }

  // 播放器模式期间窗口大小变了：去抖保存（退出时再存一次）。
  function onResize(): void {
    clearTimeout(P.saving);
    P.saving = setTimeout(save, SAVE_AFTER);
  }
  function save(): void {
    P.saving = 0;
    if (P.view && P.before && frame().can()) keepSize(frame().rect());
    keepLast();
  }
  function keepSize({ width, height }: WindowSize): void {
    ctx.put(FRAME_KEY, { width, height });
  }
  window.addEventListener('pagehide', () => (P.saving ? save() : keepLast()));

  function changed(): void {
    ctx.emit('media', 'deck');
    ctx.player.refresh();
  }
  ctx.on('media', (key) => {
    if (key === 'display') ctx.player.refresh();
  });

  // 刷新、重新打开后回到播放器模式（应用启动完成之后）。
  const first = firstWindow(),
    refreshed = reloaded() ? recorded() : null;
  if (!refreshed) record(null);
  (async () => {
    // 刷新：接上本窗口原来的；否则只有应用重新打开（没有别的窗口）时按最后关闭的窗口来。
    const alone = await first,
      last = !refreshed && alone ? remembered() : null;
    if (!refreshed && !last) return;
    for (let i = 0; i < 200 && !ctx.started; i++) await new Promise<void>((r) => setTimeout(r, 50));
    if (!ctx.started || P.view) return;
    if (last) record({ before: last.before });
    enter(null, true, last?.frame ?? null);
  })();

  // ---- 入口（面板的按钮在 media/mediapanel.ts，经 ctx.deck.entry / look）
  ctx.player.add({
    id: 'deck',
    icon: 'deck',
    label: 'deckPanel',
    order: 30,
    kinds: ['audio'],
    click: (p) => act(p),
    state: () => look(),
  });
  // Z：等同面板里的「播放器模式」（作用于当前文件）；在播放器模式里 reader/keys.ts 不再分派，退出由面板的按键处理（deckkeys.ts）。
  ctx.keys.push({
    down(e) {
      if (e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return false;
      e.preventDefault();
      if (!e.repeat) act(ctx.media.target());
      return true;
    },
  });
}
