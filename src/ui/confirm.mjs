// 自绘确认框（ctx.confirm），代替浏览器原生的 confirm：confirm(文字, {ok?, danger?}) → Promise<boolean>。
// 模态 <dialog>（top layer，盖在书架、设置等对话框之上），第一次用到时才建，之后复用；文字保留换行（书名列表），长了在框内滚动。
// 确认：Enter（焦点在「取消」上时 Enter 即取消）或点确认按钮；取消：Esc、点遮罩或「取消」。ok 为确认按钮的文字（默认「确定」）；
// danger 为危险操作：确认按钮用危险色，默认焦点在「取消」，否则在确认按钮上。关闭后焦点回到打开前的元素（它已不在或不可见时不动）。
// 打开着时按键不冒泡到窗口（全局快捷键本来也在对话框打开时让路）；上一个还没回答时又来一个，上一个按取消处理。
import { extend } from '../core/lang.mjs';
import { t } from '../core/locale.mjs';
import { make } from './dom.mjs';

extend({
  confirmOk: ['OK', '确定', 'OK', '확인'],
});
let box = null;
function build() {
  const dialog = make('dialog', 'confirm-box'),
    text = make('p', 'cf-text'),
    row = make('div', 'cf-actions'),
    no = make('button', 'cf-cancel'),
    yes = make('button', 'cf-ok');
  dialog.id = 'confirmBox';
  dialog.setAttribute('role', 'alertdialog');
  text.id = 'confirmText';
  dialog.setAttribute('aria-describedby', text.id);
  no.type = yes.type = 'button';
  row.append(no, yes);
  dialog.append(text, row);
  document.body.append(dialog);
  const b = { dialog, text, no, yes, done: null, back: null };
  b.finish = (v) => {
    const done = b.done,
      back = b.back;
    if (!done) return;
    b.done = b.back = null;
    if (dialog.open) dialog.close();
    if (back?.isConnected && back.checkVisibility?.() !== false && !dialog.contains(document.activeElement))
      back.focus({ preventScroll: true });
    done(v);
  };
  yes.onclick = () => b.finish(true);
  no.onclick = () => b.finish(false);
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    b.finish(false);
  });
  dialog.addEventListener('close', () => !dialog.open && b.finish(false)); // 关闭后紧接着又打开的不算
  // 点遮罩：点在 <dialog> 自身的矩形之外（内容都在子元素里）。
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) b.finish(false);
  });
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key !== 'Enter' || e.isComposing || e.repeat) return;
    e.preventDefault();
    b.finish(e.target !== no);
  });
  return b;
}
export function confirm(message, { ok, danger = false } = {}) {
  box ??= build();
  box.finish(false);
  const { dialog, text, no, yes } = box;
  return new Promise((resolve) => {
    box.done = resolve;
    box.back = document.activeElement;
    text.textContent = String(message);
    no.textContent = t('cancel');
    yes.textContent = ok ?? t('confirmOk');
    yes.className = 'cf-ok ' + (danger ? 'danger' : 'primary');
    dialog.showModal();
    text.scrollTop = 0;
    (danger ? no : yes).focus();
  });
}
