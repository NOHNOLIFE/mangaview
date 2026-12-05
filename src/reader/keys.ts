// 全局快捷键分派、W/S 连续媒体步进与长按翻页（播放器模式打开时让路给 media/deckkeys.ts）。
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
let hold: string | null = null,
  frame = 0;
function stop(): void {
  hold = null;
  cancelAnimationFrame(frame);
  frame = 0;
}
// 长按翻页键（A/D/←/→）满 HOLD_LONG 触发 ctx.pageHold，松开后不再翻屏。
const HOLD_LONG = 550;
let pageHold: PageHoldState | null = null;
function cancelPage(): void {
  const p = pageHold;
  if (!p) return;
  clearTimeout(p.fire);
  if (p.done) ctx.pageHold.stop();
  pageHold = null;
}
// 未在连续翻屏中时优先对齐进入范围的视频居中，否则按常规翻一屏或翻页。
function turn(d: number): void {
  const to: number | null =
    ctx.single.active || turnTarget() != null ? null : (ctx.media.align(d, screenSpan()) as number | null);
  if (to == null) return screenStep(d);
  turnTo(to);
}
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
    if (ctx.deck?.on && !openDialog()) return; // 播放器模式盖住阅读区且无对话框时让路给 deckkeys.ts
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
    for (const h of ctx.keys) if (h.down?.(e)) return;
    const k = e.key.toLowerCase();
    if (e.shiftKey && ['w', 'arrowup', 's', 'arrowdown'].includes(k)) {
      e.preventDefault();
      if (!e.repeat) step(['w', 'arrowup'].includes(k) ? -1 : 1);
      return;
    }
    if (['s', 'arrowdown', 'w', 'arrowup'].includes(k)) {
      e.preventDefault();
      const d = ['w', 'arrowup'].includes(k) ? -1 : 1;
      if (ctx.single.active) flip(d, e.repeat);
      else startHold(e.code, d);
      return;
    }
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
      flip(k === 'pageup' ? -1 : 1);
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
