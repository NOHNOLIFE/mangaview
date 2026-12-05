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
