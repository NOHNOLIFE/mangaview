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

// 文件名单行显示、中间省略：开头按宽度省略，结尾（集数、序号、扩展名）始终完整（splitTail，样式见 style.css .mid-name）。
export function midName(name: string): HTMLSpanElement {
  const el = document.createElement('span'),
    head = document.createElement('span'),
    [a, b] = splitTail(name);
  el.className = 'mid-name';
  head.textContent = a;
  el.append(head, b);
  return el;
}
// 一个文件的文件名（文件栏、播放器标题行共用，两处同一表现）：只显示最末一段、不带扩展名，过长省略中间（midName），完整路径在 title；
// 可选中复制的文字（图片的文件名）。视频、音频的文件名是定位按钮（locateName）。
export function fileName(page: NamePage): HTMLSpanElement {
  const full = shownName(page),
    n = midName(stem(full.slice(full.lastIndexOf('/') + 1)));
  n.title = full;
  n.dataset.nodrag = '';
  return n;
}
// 视频、音频的文件名按钮（文件栏、媒体功能面板的头部、播放器标题行共用，同一个按钮）：点击把正文定位到这个文件
// （follow 即 ctx.media.follow，media/follow.ts 的 locate：在播放器模式里先退出），提示写「定位」再换行加完整路径（follow.bind）。文字不可选中。
// file 为 {book, page}；follow 为 null（还没装好）时只是没有动作的按钮。
// 默认建 .name-btn（style.css）；button 给出时填进这个按钮（媒体功能面板的头部有自己的样式，换页时重填）。
// lines 大于 1 时文件名最多这么多行（midLines，放进文档并显示后要调用 fitLines），lead 是首行开头的元素（如类型图标）。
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
// 文件名最多 lines 行（默认两行）、放不下时省略中间：结尾（splitTail 的那段）始终完整，开头按宽度尽量多保留（样式见 style.css .mid-lines）。
// 两行的省略要按容器宽度测量：元素放进文档并显示出来之后调用 fitLines(el) 截断，宽度变了再调用一次（没显示时不动）。
// lead：放在首行开头的元素（如类型图标），之后的行从左缘起。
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
