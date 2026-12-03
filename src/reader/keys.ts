// 按键：全局快捷键的分派（功能模块的按键经 ctx.keys 接入），W / S 的逐个媒体推进，长按翻页键（交给 ctx.pageHold）。
// 播放器模式开着时（阅读区被盖住，media/deck.ts）全局快捷键一律让路（面板的按键在 media/deckkeys.ts），对话框开着的除外。
// W / S、↑ / ↓（长条）：按住即一个步进（autoscroll.ts 的 walker，与自动滚动同一套，规则在 core/engine.ts 的 stride，按滚动模式：图片模式只匀速滚动，
// 混合在图片上匀速滚动（stepSpeed：650 px/s × 总控的滚动速率）、中线进入停靠媒体即带着当前速度滑到它居中处、落焦并播放（'walk'），
// 影音朝方向滑到下一个停靠媒体）；停留 DWELL 后仍按住就接着走（紧挨的媒体滑过去，图片从居中处滚出去），不等播完；松开后滑完、播完都不自动切。
// 按下时已停在媒体上则不停留、直接接着走；滑动中再按：接着滑向下一个（见 autoscroll.ts）。位置经运动器（ctx.motion）写入，书坐标（超长的书窗口化）。
import type { Ctx } from '../types/ctx.ts';
import { $, main, shelf, safe, showing, openDialog } from '../ui/dom.ts';
import { books } from '../core/books.ts';
import { current, step, flush } from './session.ts';
import { pinned, preview } from './panel.ts';
import { actions } from './actions.ts';
import { bar, showBar } from './toolbar.ts';
import { screenStep, screenSpan, toStart, toEnd, turnTo, turnTarget } from './nav.ts';
import { flip } from './single.ts';
import { walker } from './autoscroll.ts';
import { stepSpeed } from '../core/engine.ts';

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => $(id) as T;
const mainEl = main as HTMLElement,
  shelfEl = shelf as HTMLDialogElement,
  barEl = bar as HTMLElement;

interface PageHoldState {
  code: string;
  d: number;
  done: boolean;
  fire: number;
}

let ctx: Ctx;
let hold: string | null = null, // 按住的 W / S 的键码
  frame = 0;
// 松开、换了按键、窗口失焦：停下推进（正在滑向媒体的照常滑完、到位后播放）。
function stop(): void {
  hold = null;
  cancelAnimationFrame(frame);
  frame = 0;
}
// 长按翻页键（A / D / ← / →）：按满 HOLD_LONG 算长按，松开时不翻屏，交给 ctx.pageHold（{start(d),stop()}，留给媒体快进 / 快退；未接入时长按无功能）。
const HOLD_LONG = 550;
let pageHold: PageHoldState | null = null;
function cancelPage(): void {
  const p = pageHold;
  if (!p) return;
  clearTimeout(p.fire);
  if (p.done) ctx.pageHold.stop();
  pageHold = null;
}
// 翻屏（A / D / ← / → 短按）：滑过去，不瞬移（nav.ts turnTo）；翻过去之后有视频进入播放范围时，这一次直接落在该视频居中处（位置由 ctx.media.align 算出），
// 否则照常翻一屏；滑动中再按，从正在滑向的位置再翻一屏、接着滑过去（不再对齐）；单文件模式下是翻页（screenStep）。
function turn(d: number): void {
  const to: number | null =
    ctx.single.active || turnTarget() != null ? null : (ctx.media.align(d, screenSpan()) as number | null);
  if (to == null) return screenStep(d);
  turnTo(to);
}
// 按住 W / S（d：1 向下、-1 向上）：逐帧推进，直到松开。
function startHold(code: string, d: number): void {
  if (hold === code) return;
  stop();
  hold = code;
  const w = walker(ctx, { dir: d, speed: () => stepSpeed(ctx.transport.scrollRate) });
  w.press();
  const loop = (now: number): void => {
    frame = requestAnimationFrame(loop);
    w.tick(now);
  };
  frame = requestAnimationFrame(loop);
}
export function install(c: Ctx): void {
  ctx = c;
  window.addEventListener('keydown', (e) => {
    if (ctx.deck?.on && !openDialog()) return; // 播放器模式盖住了阅读区：全局快捷键让路（面板的按键在 media/deckkeys.ts）
    const target = e.target instanceof Element ? e.target : null;
    if (e.isComposing || target?.closest('input,textarea,[contenteditable="true"]')) return;
    if (e.ctrlKey || e.metaKey) {
      if (
        books.size &&
        !byId<HTMLDialogElement>('help').open &&
        e.key.toLowerCase() === 'c' &&
        !window.getSelection()?.toString()
      ) {
        e.preventDefault();
        safe(actions.copy)();
      }
      return;
    }
    // B：打开 / 关闭书架（书架页的搜索框等输入框内不拦截，上面已经返回）。
    if (
      shelfEl.open &&
      !e.altKey &&
      e.key.toLowerCase() === 'b' &&
      [...document.querySelectorAll('dialog[open]')].every((d) => d === shelfEl || d.classList.contains('overview'))
    ) {
      e.preventDefault();
      if (!e.repeat) shelfEl.close();
      return;
    }
    if (openDialog()) return;
    if (e.key === 'Escape') {
      showBar(false);
      if (!pinned) preview(false);
      mainEl.focus();
      return;
    }
    if (e.altKey) return;
    if (e.key.toLowerCase() === 'b') {
      e.preventDefault();
      if (!e.repeat) actions.shelf();
      return;
    }
    if (e.key.toLowerCase() === 't') {
      e.preventDefault();
      // T：顶部工具栏与底部总控栏（含文件栏）一起开关：任一个没显示时两者都显示，否则都收起。没有打开的书时只有工具栏。
      if (!e.repeat) {
        const cb = current ? ctx.controlBar : null,
          open = !showing(barEl) || (!!cb && !cb.showing());
        showBar(open);
        cb?.show(open);
        (open ? barEl.querySelector('button') : mainEl)?.focus();
      }
      return;
    }
    if (!current || (target?.closest('button') && [' ', 'Enter'].includes(e.key))) return;
    for (const h of ctx.keys) if (h.down?.(e)) return; // 功能模块的按键（书签 F / Enter、全屏总览 C / V 等）
    const k = e.key.toLowerCase();
    // Shift+W / Shift+↑ 上一作品、Shift+S / Shift+↓ 下一作品：按下切换一次，按住不连续触发。
    if (e.shiftKey && ['w', 'arrowup', 's', 'arrowdown'].includes(k)) {
      e.preventDefault();
      if (!e.repeat) step(['w', 'arrowup'].includes(k) ? -1 : 1);
      return;
    }
    // S / ↓ 向下、W / ↑ 向上：逐个媒体推进（stepper）；单文件模式下是下一个 / 上一个文件，按住按间隔连续翻页。空格（含 Shift）是总控栏的「自动滚动」（media/keys.ts），任何书里都有效，不滚动。
    if (['s', 'arrowdown', 'w', 'arrowup'].includes(k)) {
      e.preventDefault();
      const d = ['w', 'arrowup'].includes(k) ? -1 : 1;
      if (ctx.single.active) flip(d, e.repeat);
      else startHold(e.code, d);
      return;
    }
    // D / → 、A / ←：短按（松开时）翻一屏；长按见 HOLD_LONG。
    if (['d', 'arrowright', 'a', 'arrowleft'].includes(k)) {
      e.preventDefault();
      if (e.repeat || pageHold) return;
      const p: PageHoldState = { code: e.code, d: ['a', 'arrowleft'].includes(k) ? -1 : 1, done: false, fire: 0 };
      pageHold = p;
      p.fire = setTimeout(() => {
        p.done = true;
        ctx.pageHold.start(p.d);
      }, HOLD_LONG);
      return;
    }
    if (!['home', 'end', 'pageup', 'pagedown', 'delete'].includes(k)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (k === 'home') toStart();
    else if (k === 'end') toEnd();
    else if (k === 'delete') safe(actions.remove)();
    else if (ctx.single.active)
      flip(k === 'pageup' ? -1 : 1); // 单文件模式：上一个 / 下一个文件
    else step(k === 'pageup' ? -1 : 1);
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === hold) stop();
    if (pageHold?.code === e.code) {
      const p = pageHold;
      cancelPage();
      if (!p.done) turn(p.d);
    }
    for (const h of ctx.keys) h.up?.(e);
  });
  window.addEventListener('blur', () => {
    stop();
    cancelPage();
    for (const h of ctx.keys) h.blur?.();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flush();
      stop();
    }
  });
}
