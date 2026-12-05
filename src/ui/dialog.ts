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

// close 事件异步派发：关闭后紧接着重开时到达的旧事件不应触发收尾
export function onClosed(dialog: HTMLDialogElement, fn: () => void): void {
  dialog.addEventListener('close', () => {
    if (!dialog.open) fn();
  });
}

// 需按下与松开都在框外才关闭，避免框内拖动到框外松手误关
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
