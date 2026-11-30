import { shownName, stem, splitTail } from '../core/model.mjs';

// 文件名单行显示、中间省略：开头按宽度省略，结尾（集数、序号、扩展名）始终完整（splitTail，样式见 style.css .mid-name）。
export function midName(name) {
  const el = document.createElement('span'),
    head = document.createElement('span'),
    [a, b] = splitTail(name);
  el.className = 'mid-name';
  head.textContent = a;
  el.append(head, b);
  return el;
}
// 一个文件的文件名（文件栏、画中画标题行共用，两处同一表现）：只显示最末一段、不带扩展名，过长省略中间（midName），完整路径在 title。
// locate 给出时是按钮（.name-btn，style.css：手形指针，悬停 / 键盘聚焦高亮，点击或 Enter 调用 locate，文字不可选中）；
// 否则是可选中的文字。
export function fileName(page, locate) {
  const full = shownName(page),
    n = midName(stem(full.slice(full.lastIndexOf('/') + 1)));
  n.title = full;
  n.dataset.nodrag = '';
  if (!locate) return n;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'name-btn';
  b.title = full;
  b.dataset.nodrag = '';
  b.append(n);
  b.addEventListener('click', () => locate());
  return b;
}
// 文件名最多 lines 行（默认两行）、放不下时省略中间：结尾（splitTail 的那段）始终完整，开头按宽度尽量多保留（样式见 style.css .mid-lines）。
// 两行的省略要按容器宽度测量：元素放进文档并显示出来之后调用 fitLines(el) 截断，宽度变了再调用一次（没显示时不动）。
// lead：放在首行开头的元素（如类型图标），之后的行从左缘起。
export function midLines(name, { lines = 2, lead = null } = {}) {
  const el = document.createElement('span'),
    text = document.createElement('span');
  el.className = 'mid-lines';
  el.mvName = name;
  el.mvLines = lines;
  text.textContent = name;
  if (lead) el.append(lead);
  el.append(text);
  return el;
}
export function fitLines(el) {
  const text = el.lastChild,
    name = el.mvName;
  text.textContent = name;
  const s = el.ownerDocument.defaultView.getComputedStyle(el),
    lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2,
    max = el.mvLines * lh + 1;
  if (!el.offsetWidth || el.offsetHeight <= max) return;
  const [a, b] = splitTail(name),
    head = [...a],
    put = (k) => (text.textContent = head.slice(0, k).join('').trimEnd() + '…' + b);
  // 二分找能放下的最长开头（每次测量一次重排，十次以内）。
  let lo = 0,
    hi = head.length - 1;
  while (lo < hi) {
    const k = (lo + hi + 1) >> 1;
    put(k);
    if (el.offsetHeight <= max) lo = k;
    else hi = k - 1;
  }
  put(lo);
}
