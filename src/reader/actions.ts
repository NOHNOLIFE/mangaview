// @ts-nocheck
// 按钮动作表（ctx.actions：data-act 属性对应其中的键，其他模块也往里添加）与全局点击分派（含 data-close 关闭对话框）。
// 全局屏蔽系统右键菜单（输入框、可编辑文本除外）：window 上捕获阶段只 preventDefault、不阻止冒泡，
// 各处自己的右键行为（阅读区打开书签面板、书架里点选书籍等）照常收到事件。
import { put } from '../core/prefs.ts';
import { $, shelf, safe } from '../ui/dom.ts';
import { step, view } from './session.ts';
import { toolsState } from './shell.ts';
import { togglePinned } from './panel.ts';
import { openSort } from './sort.ts';
let ctx;
export const actions = {
  // folder、files（shelf/add.ts）、refresh（shelf/refresh.ts）、clear、remove（shelf/remove.ts）、allow、locate（shelf/restore.ts）等由所属模块安装时登记到这里。
  shelf: () => {
    shelf.showModal();
    ctx.drawShelf('open');
  },
  help: () => $('help').showModal(),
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
const editable = (el) =>
  !!el &&
  (el.isContentEditable ||
    el.localName === 'textarea' ||
    (el.localName === 'input' && TEXT_INPUT.test(el.getAttribute('type')?.toLowerCase() ?? '')));
export function install(c) {
  ctx = c;
  window.addEventListener(
    'contextmenu',
    (e) => {
      if (!editable(e.target instanceof Element ? e.target : e.target?.parentElement)) e.preventDefault();
    },
    true,
  );
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) e.target.closest('dialog').close();
    else {
      const action = e.target.closest('[data-act]')?.dataset.act;
      if (action) safe(actions[action])();
    }
  });
}
