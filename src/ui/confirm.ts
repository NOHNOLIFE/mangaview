// 自绘确认框（ctx.confirm），代替浏览器原生的 confirm：confirm(文字, {ok?, danger?}) → Promise<boolean>。
// 模态 <dialog>（top layer，盖在书架、设置等对话框之上），第一次用到时才建，之后复用；文字保留换行（书名列表），长了在框内滚动。
// 确认：Enter（焦点在「取消」上时 Enter 即取消）或点确认按钮；取消：Esc、点遮罩或「取消」。ok 为确认按钮的文字（默认「确定」）；
// danger 为危险操作：确认按钮用危险色，默认焦点在「取消」，否则在确认按钮上。关闭后焦点回到打开前的元素（它已不在或不可见时不动）。
// 打开着时按键不冒泡到窗口（全局快捷键本来也在对话框打开时让路）；上一个还没回答时又来一个，上一个按取消处理。
import { extend } from '../core/lang.ts';
import { t } from '../core/locale.ts';
import { make } from './dom.ts';
import { onClosed, backdropClose } from './dialog.ts';
import type { ConfirmOptions } from './types.ts';

type Focusable = Element & HTMLOrSVGElement;
interface ConfirmBox {
  dialog: HTMLDialogElement;
  text: HTMLParagraphElement;
  no: HTMLButtonElement;
  yes: HTMLButtonElement;
  done: ((ok: boolean) => void) | null;
  back: Focusable | null;
  finish: (v: boolean) => void;
}

extend({
  confirmOk: ['OK', '确定', 'OK', '확인'],
});
let box: ConfirmBox | null = null;
function build(): ConfirmBox {
  const dialog = make('dialog', 'confirm-box'),
    text = make('p', 'cf-text'),
    row = make('div', 'cf-actions'),
    no = make('button', 'cf-cancel'),
    yes = make('button', 'cf-ok');
  dialog.id = 'confirmBox';
  dialog.setAttribute('role', 'alertdialog');
  text.id = 'confirmText';
  dialog.setAttribute('aria-describedby', text.id);
  row.append(no, yes);
  dialog.append(text, row);
  document.body.append(dialog);
  const b: ConfirmBox = {
    dialog,
    text,
    no,
    yes,
    done: null,
    back: null,
    finish(v) {
      const done = b.done,
        back = b.back;
      if (!done) return;
      b.done = b.back = null;
      if (dialog.open) dialog.close();
      if (back?.isConnected && back.checkVisibility?.() !== false && !dialog.contains(document.activeElement))
        back.focus({ preventScroll: true });
      done(v);
    },
  };
  yes.onclick = () => b.finish(true);
  no.onclick = () => b.finish(false);
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    b.finish(false);
  });
  onClosed(dialog, () => b.finish(false));
  backdropClose(dialog, () => b.finish(false));
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key !== 'Enter' || e.isComposing || e.repeat) return;
    e.preventDefault();
    b.finish(e.target !== no);
  });
  return b;
}
export function confirm(message: string, { ok, danger = false }: ConfirmOptions = {}): Promise<boolean> {
  const b = (box ??= build());
  b.finish(false);
  const { dialog, text, no, yes } = b;
  return new Promise((resolve) => {
    b.done = resolve;
    b.back = document.activeElement as Focusable | null;
    text.textContent = String(message);
    no.textContent = t('cancel');
    yes.textContent = ok ?? t('confirmOk');
    yes.className = 'cf-ok ' + (danger ? 'danger' : 'primary');
    dialog.showModal();
    text.scrollTop = 0;
    (danger ? no : yes).focus();
  });
}
