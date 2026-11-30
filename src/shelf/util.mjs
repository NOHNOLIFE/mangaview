// 书架各模块共用的小工具：按 id 取元素（ui/dom.mjs 的 $）、弹出层定位。
export { $ } from '../ui/dom.mjs';
// 弹出层放在按钮下方（不超出窗口）。
export function anchor(popEl, btn, right = false) {
  popEl.addEventListener('toggle', (e) => {
    if (e.newState !== 'open') return;
    const r = btn.getBoundingClientRect(),
      w = popEl.offsetWidth;
    popEl.style.top = Math.max(8, Math.min(r.bottom + 6, innerHeight - popEl.offsetHeight - 8)) + 'px';
    popEl.style.left =
      Math.max(8, Math.min(right ? r.right - w : r.left, document.documentElement.clientWidth - w - 8)) + 'px';
  });
}
