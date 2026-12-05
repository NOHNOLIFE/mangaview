import { shownName, stem, splitTail } from '../core/model.ts';
import type { PageNames } from '../core/model.ts';
import type { Book, Page } from '../types/model.ts';

export type NamePage = PageNames & { path?: string };
export interface LocateFile {
  book: Book;
  page: Page;
}
export interface FollowHandle {
  locate(file: LocateFile): void;
  bind(btn: HTMLElement): void;
}
export interface LocateNameOptions {
  lines?: number;
  lead?: Node | null;
  button?: HTMLButtonElement | null;
}
export interface MidLinesOptions {
  lines?: number;
  lead?: Node | null;
}
export interface MidLinesElement extends HTMLSpanElement {
  mvName: string;
  mvLines: number;
}

export function midName(name: string): HTMLSpanElement {
  const el = document.createElement('span'),
    head = document.createElement('span'),
    [a, b] = splitTail(name);
  el.className = 'mid-name';
  head.textContent = a;
  el.append(head, b);
  return el;
}
export function fileName(page: NamePage): HTMLSpanElement {
  const full = shownName(page),
    n = midName(stem(full.slice(full.lastIndexOf('/') + 1)));
  n.title = full;
  n.dataset.nodrag = '';
  return n;
}
export function locateName(
  file: LocateFile,
  follow: FollowHandle | null | undefined,
  { lines = 1, lead = null, button = null }: LocateNameOptions = {},
): HTMLButtonElement {
  const { book, page } = file,
    full = shownName(page),
    short = stem(full.slice(full.lastIndexOf('/') + 1)),
    b = button ?? document.createElement('button');
  b.type = 'button';
  if (!button) b.classList.add('name-btn');
  b.dataset.nodrag = '';
  b.dataset.path = full;
  b.replaceChildren(lines > 1 ? midLines(short, { lines, lead }) : midName(short));
  b.onclick = () => follow?.locate({ book, page });
  follow?.bind(b);
  return b;
}
export function midLines(name: string, { lines = 2, lead = null }: MidLinesOptions = {}): MidLinesElement {
  const el = document.createElement('span') as MidLinesElement,
    text = document.createElement('span');
  el.className = 'mid-lines';
  el.mvName = name;
  el.mvLines = lines;
  text.textContent = name;
  if (lead) el.append(lead);
  el.append(text);
  return el;
}
// 须在元素挂载且可见后调用（宽度变化时重调）
export function fitLines(el: HTMLElement & { mvName?: string; mvLines?: number }): void {
  const text = el.lastChild,
    name = el.mvName;
  if (!text || name == null || !el.mvLines) return;
  text.textContent = name;
  const s = getComputedStyle(el),
    lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2,
    max = el.mvLines * lh + 1;
  if (!el.offsetWidth || el.offsetHeight <= max) return;
  const [a, b] = splitTail(name),
    head = [...a],
    put = (k: number): string => (text.textContent = head.slice(0, k).join('').trimEnd() + '…' + b);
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
