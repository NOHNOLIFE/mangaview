// 播放器面板的按键（media/deckview.ts 装配）：装在 keys 上（播放器模式里是 window，普通容器是容器本身），
// 处理过的按键不再冒泡，不会作用到全局快捷键。
// 空格 播放 / 暂停；← → / A D 点按 2 秒、按住递增快退 / 快进（ctx.pageHold，与长按 A / D 同一份逻辑）；↑ ↓ 在列表里移动选中项，Enter 播放它；
// Q / ; 、E / ' 音量（提示带音量条）；Shift+Q / ; 、Shift+E / ' 播放列表的上一个 / 下一个（按住不连续切换）；Z 退出播放器模式，Esc 也是
// （没有弹出层开着、焦点不在输入框时；有弹出层时 Esc 先留给它收起）。焦点在按钮上时空格、Enter 交给按钮；
// 菜单、输入框里的按键不在这里处理。窗口失去焦点时结束按住。
// deckKeys(ctx, {keys, player, hud, list}) → {destroy()}：player() 为当前曲目的播放器；hud 为这个面板的提示浮层；
// list 为播放列表（decklist.ts）：move(d)、enter()。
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
  let holding: string | null = null; // 正在按住的键（e.code）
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
  // Esc 退出播放器模式：有弹出层（悬停浮层、菜单、字幕菜单、对话框）开着时留给它们收起；
  // 在捕获阶段判断（悬停浮层的 Esc 监听在 window 上，先收起了就会误判成没有弹出层）。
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
