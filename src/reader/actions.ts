// 按钮动作表（ctx.actions：data-act 属性对应其中的键，其他模块也往里添加）与全局点击分派（含 data-close 关闭对话框）。
// 全局屏蔽系统右键菜单（输入框、可编辑文本除外）：window 上捕获阶段只 preventDefault、不阻止冒泡，
// 各处自己的右键行为（阅读区打开书签面板、书架里点选书籍等）照常收到事件。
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
  // folder、files（shelf/add.ts）、refresh（shelf/refresh.ts）、clear、remove（shelf/remove.ts）、allow、locate（shelf/restore.ts）等由所属模块安装时登记到这里。
  shelf: () => {
    shelfEl.showModal();
    (ctx.drawShelf as (reason?: string) => void)('open');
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
// 可以输入文字的元素：保留系统右键菜单（粘贴、拼写检查等）。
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
