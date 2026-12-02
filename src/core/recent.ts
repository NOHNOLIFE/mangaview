// 最近书签的规则，纯函数，不碰界面和存储（tests/core/recent.test.mjs 覆盖）。书签面板、书架书签列表、全屏书架书签打开时的选中项共用。
// 把书签排成一条线：阅读列表里书的顺序 → 页序 → 页内位置（图片按页内位置，视频、音频按时间）。
// 最近书签 = 当前阅读位置之前（含正好在这里）最近的一项，后面的不参与；本书前面没有时取列表里前面最近一本有书签的书的最后一项，都没有则为 null。
import type { Bookmark } from '../types/model.ts';
// 线上的一项：id 书签 id；i 所在页序号；v 页内位置或时间。
export interface Entry {
  id: string;
  i: number;
  v: number;
}
// marks/list.ts 的 list 结果里的一项（本文件只用到这几个字段）。
export interface ListItem {
  bm: Bookmark;
  i: number;
}
export interface Here {
  i: number;
  v: number;
}
const spot = (m: Bookmark): number => (Number.isFinite(m?.t) ? (m.t as number) : (m?.f as number));

// 一本书的线：items 为 marks/list.ts 的 list 结果，返回 [{id, i, v}]，按 (i, v) 排序；
// i：所在的页序号；v：页内位置或时间（秒）。所在页已不存在的项不算。
export function line(items: ListItem[]): Entry[] {
  const out: Entry[] = [];
  for (const x of items) if (x.i >= 0) out.push({ id: x.bm.id, i: x.i, v: spot(x.bm) });
  return out.sort((p, q) => p.i - q.i || p.v - q.v);
}

// 这一项是否在阅读位置 here = {i, v} 之前（含正好在这里）。here.v 由调用方算好容差：图片为视窗中线的页内位置加上几像素，
// 媒体页为当前播放时间加半秒；单文件模式下这一页上的都算（Infinity）。
export const before = (e: Entry, here: Here): boolean => e.i < here.i || (e.i === here.i && e.v <= here.v);

// books：阅读列表（书的顺序，可以只有当前书）；cur：当前书；entries(book)：这本书的线（line）；here：当前书里的阅读位置。
// 返回 {book, id}；当前书不在 books 里时只看当前书。
export function recent<B>(
  books: B[],
  cur: B,
  entries: (book: B) => Entry[],
  here: Here,
): { book: B; id: string } | null {
  const own = entries(cur).findLast((e) => before(e, here));
  if (own) return { book: cur, id: own.id };
  for (let k = books.indexOf(cur) - 1; k >= 0; k--) {
    const last = entries(books[k]).at(-1);
    if (last) return { book: books[k], id: last.id };
  }
  return null;
}
