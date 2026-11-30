// 对话框的共用部分：关闭收尾（onClosed）、点背景关闭（backdropClose）、标题栏（dialogHeader）。
// - close 事件是异步派发的：对话框关闭后紧接着又打开时，事件到达时它已经是打开的，收尾不该执行；onClosed 内置这个判断。
// - 点背景：按下和松开都落在 <dialog> 自身的矩形之外才算（内容都在子元素里；在框内按下、拖到框外松开不关闭）。
// - 标题栏：<header>标题 + 关闭图标按钮</header>；换语言后调用 sync(标题文字) 同步标题与关闭按钮的提示。
import { t } from '../core/locale.mjs';
import { make, iconButton, setLabel } from './dom.mjs';

export function onClosed(dialog, fn) {
  dialog.addEventListener('close', () => {
    if (!dialog.open) fn();
  });
}

export function backdropClose(dialog, close = () => dialog.close()) {
  const outside = (e) => {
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
export function dialogHeader({ id, onClose }) {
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
