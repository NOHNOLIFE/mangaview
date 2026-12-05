import { nudge } from '../core/model.ts';
import { volumeKey } from '../core/mediakeys.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaPlayer } from './types.ts';

export interface DeckKeysList {
  move(d: -1 | 1): void;
  enter(): void;
}
export interface DeckKeysOptions {
  keys: Window | HTMLElement;
  player(): MediaPlayer | null;
  hud: MediaHud;
  list: DeckKeysList;
}
export interface DeckKeysHandle {
  destroy(): void;
}

const listenKey = (
  target: Window | HTMLElement,
  type: 'keydown' | 'keyup',
  fn: (e: KeyboardEvent) => void,
  capture?: boolean,
): void => {
  if (target instanceof HTMLElement) target.addEventListener(type, fn, capture);
  else target.addEventListener(type, fn, capture);
};
const unlistenKey = (
  target: Window | HTMLElement,
  type: 'keydown' | 'keyup',
  fn: (e: KeyboardEvent) => void,
  capture?: boolean,
): void => {
  if (target instanceof HTMLElement) target.removeEventListener(type, fn, capture);
  else target.removeEventListener(type, fn, capture);
};

export function deckKeys(ctx: Ctx, { keys, player, hud, list }: DeckKeysOptions): DeckKeysHandle {
  const Q = () => ctx.media.queue,
    M = () => ctx.media;
  let holding: string | null = null;
  function stopHold(): void {
    if (!holding) return;
    holding = null;
    ctx.pageHold.stop();
  }
  function down(e: KeyboardEvent): void {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const tg = e.target instanceof Element ? e.target : null;
    if (tg?.closest('input,textarea,[contenteditable="true"],.deck-menu')) return;
    const k = e.key,
      low = k.toLowerCase();
    if (tg?.closest('button') && (k === ' ' || k === 'Enter')) return e.stopPropagation();
    if (low === 'z' && !e.shiftKey) {
      if (!e.repeat) ctx.deck.exit();
    } else if (k === ' ') {
      if (!e.repeat) Q().toggle();
    } else if (['arrowleft', 'arrowright', 'a', 'd'].includes(low)) {
      if (!e.repeat && !holding && Q().track()) {
        holding = e.code;
        ctx.pageHold.start(low === 'arrowleft' || low === 'a' ? -1 : 1, player(), hud);
      }
    } else if (low === 'arrowup' || low === 'arrowdown') {
      list.move(low === 'arrowup' ? -1 : 1);
    } else if (k === 'Enter') {
      if (!e.repeat) list.enter();
    } else if (volumeKey(e)) {
      const d = volumeKey(e);
      if (!e.shiftKey) M().setVolume(nudge(M().volume, d), hud);
      else if (!e.repeat) Q().step(d);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  // 在捕获阶段判断：悬停浮层的 Esc 监听在 window 上，冒泡阶段判断会因浮层已先收起而误判。
  function esc(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.target instanceof Element && e.target.closest('input,textarea,[contenteditable="true"]')) return;
    if (document.querySelector('.hover-pop:popover-open, [popover="auto"]:popover-open, dialog[open]')) return;
    e.preventDefault();
    e.stopPropagation();
    ctx.deck.exit();
  }
  function up(e: KeyboardEvent): void {
    if (!holding || e.code !== holding) return;
    stopHold();
    e.stopPropagation();
  }
  listenKey(keys, 'keydown', esc, true);
  listenKey(keys, 'keydown', down);
  listenKey(keys, 'keyup', up);
  window.addEventListener('blur', stopHold);
  return {
    destroy() {
      stopHold();
      unlistenKey(keys, 'keydown', esc, true);
      unlistenKey(keys, 'keydown', down);
      unlistenKey(keys, 'keyup', up);
      window.removeEventListener('blur', stopHold);
    },
  };
}
