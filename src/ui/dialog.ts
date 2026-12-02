// 对话框的共用部分：关闭收尾（onClosed）、点背景关闭（backdropClose）、标题栏（dialogHeader）、标准的模态对话框（modal）。
// - close 事件是异步派发的：对话框关闭后紧接着又打开时，事件到达时它已经是打开的，收尾不该执行；onClosed 内置这个判断。
// - 点背景：按下和松开都落在 <dialog> 自身的矩形之外才算（内容都在子元素里；在框内按下、拖到框外松开不关闭）。
// - 标题栏：<header>标题 + 关闭图标按钮</header>；换语言后调用 sync(标题文字) 同步标题与关闭按钮的提示。
import { t } from '../core/locale.ts';
import { make, icon, iconButton, setLabel, localizeTree } from './dom.ts';

export interface DialogHeaderOptions {
  id?: string;
  onClose: (e: MouseEvent) => unknown;
}
export interface DialogHeader {
  head: HTMLElement;
  title: HTMLHeadingElement;
  close: HTMLButtonElement;
  sync(text: string): void;
}
export interface ModalOptions {
  id: string;
  titleId: string;
  titleKey?: string | null;
  className?: string;
  html?: string;
}

export function onClosed(dialog: HTMLDialogElement, fn: () => void): void {
  dialog.addEventListener('close', () => {
    if (!dialog.open) fn();
  });
}

export function backdropClose(dialog: HTMLDialogElement, close: () => void = () => dialog.close()): void {
  const outside = (e: MouseEvent): boolean => {
    const r = dialog.getBoundingClientRect();
    return (
      e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    );
  };
  let armed = false;
  dialog.addEventListener('pointerdown', (e) => (armed = outside(e)));
  dialog.addEventListener('click', (e) => {
    const hit = armed && outside(e);
    armed = false;
    if (hit) close();
  });
}

// dialogHeader({id: 标题元素的 id（对话框的 aria-labelledby 指向它）, onClose}) → {head, title, close, sync(标题文字)}
export function dialogHeader({ id, onClose }: DialogHeaderOptions): DialogHeader {
  const head = make('header'),
    title = make('h2'),
    close = iconButton('close', '', onClose);
  if (id) title.id = id;
  head.append(title, close);
  return {
    head,
    title,
    close,
    sync(text) {
      title.textContent = text;
      setLabel(close, t('close'));
    },
  };
}

// 标准的模态对话框：<dialog id>[<header><h2 id=titleId>标题</h2>关闭按钮</header>] + 模块给的内容标记 html，放进文档。
// 关闭按钮带 data-close（reader/actions.ts 的全局点击分派关闭它）；titleKey 是标题的文案 key（随语言刷新），标题随状态变的不给，由模块写 #titleId 的文字；
// html 里的 data-t / data-label / data-aria / data-placeholder 在这里按当前语言写好，之后随界面语言由 localize 刷新。→ dialog
export function modal({ id, titleId, titleKey = null, className = '', html = '' }: ModalOptions): HTMLDialogElement {
  const dialog = make('dialog', className),
    head = make('header'),
    title = make('h2'),
    close = make('button', 'icon-btn');
  dialog.id = id;
  dialog.setAttribute('aria-labelledby', titleId);
  title.id = titleId;
  if (titleKey) title.dataset.t = titleKey;
  close.dataset.close = '';
  close.dataset.label = 'close';
  close.append(icon('close'));
  head.append(title, close);
  dialog.append(head);
  dialog.insertAdjacentHTML('beforeend', html);
  localizeTree(dialog);
  document.body.append(dialog);
  return dialog;
}
