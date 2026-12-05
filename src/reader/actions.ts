// window 捕获阶段仅 preventDefault 屏蔽系统右键菜单（可编辑元素除外），不阻断冒泡以保留各处自定义右键。
import type { Ctx } from '../types/ctx.ts';
import type { Actions } from './types.ts';
import { put } from '../core/prefs.ts';
import { $, shelf, safe } from '../ui/dom.ts';
import { step, view } from './session.ts';
import { toolsState } from './shell.ts';
import { togglePinned } from './panel.ts';
import { openSort } from './sort.ts';

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => $(id) as T;
const shelfEl = shelf as HTMLDialogElement;

let ctx: Ctx;
export const actions: Actions = {
  shelf: () => {
    shelfEl.showModal();
    ctx.drawShelf('open');
  },
  help: () => byId<HTMLDialogElement>('help').showModal(),
  prev: () => step(-1),
  next: () => step(1),
  sort: openSort,
  fit: () => {
    view.fit = !view.fit;
    put('fit', view.fit);
    view.layout();
    toolsState();
  },
  full: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
  preview: () => togglePinned(),
};
const TEXT_INPUT = /^(?:|text|search|url|email|tel|password|number)$/;
const editable = (el: Element | null | undefined): boolean =>
  !!el &&
  ((el instanceof HTMLElement && el.isContentEditable) ||
    el.localName === 'textarea' ||
    (el.localName === 'input' && TEXT_INPUT.test(el.getAttribute('type')?.toLowerCase() ?? '')));
export function install(c: Ctx): void {
  ctx = c;
  window.addEventListener(
    'contextmenu',
    (e) => {
      const target = e.target;
      if (!editable(target instanceof Element ? target : target instanceof Node ? target.parentElement : null))
        e.preventDefault();
    },
    true,
  );
  document.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    if (target.closest('[data-close]')) target.closest<HTMLDialogElement>('dialog')?.close();
    else {
      const action = target.closest<HTMLElement>('[data-act]')?.dataset.act;
      if (action) safe(actions[action])();
    }
  });
}
