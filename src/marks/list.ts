// 书签列表的纯逻辑（不操作界面，可在 Node 里测试）：按位置排序的书签、每页的标记汇总、缩略图键、折叠块
// （同一本书内 folds；书架书签栏与全屏书架书签跨书 crossFolds，折叠块占列表里的一格）。
// 书签的数据格式见 bookmarks.ts 开头的说明。
import type { Book, BookBase, Bookmark, MediaBookmark, Page, Seconds } from '../types/model.ts';
import type { Entry } from '../core/recent.ts';
import type { CrossMarkItem, FoldGroup, FoldedEntry, MarkItem, MarkPos, PageMarkSummary } from './types.ts';
import { line } from '../core/recent.ts';

export interface CachedMarks {
  pages: Page[];
  n: number;
  sig: string;
  items: MarkItem[];
  line: Entry[];
}
export interface CrossFoldPart {
  book: Book;
  items: readonly MarkItem[];
  hid: readonly boolean[] | null;
}
export interface BookFoldGroup {
  p: number;
  book: Book;
  tiles: FoldedEntry<MarkItem>[];
  run?: undefined;
}
export interface CrossFoldGroup {
  run: CrossMarkItem[];
  books: Book[];
  book?: undefined;
  tiles?: undefined;
}
export type CrossFoldResult = BookFoldGroup | CrossFoldGroup;

export function isMedia(m: Bookmark | null | undefined): m is MediaBookmark;
export function isMedia(m: MarkPos | null | undefined): m is { t: Seconds; f?: undefined };
export function isMedia(m: { t?: unknown } | null | undefined): m is { t: Seconds };
export function isMedia(m: { t?: unknown } | null | undefined): boolean {
  return Number.isFinite(m?.t);
}
const spot = (m: Bookmark): number => (isMedia(m) ? m.t : m.f);
export const key = (book: Pick<BookBase, 'id'>, bm: Pick<Bookmark, 'id'>): string => book.id + ':bm:' + bm.id;
// 按当前页序排列的书签 [{bm, i}]：i 为所在页的序号，文件名已不存在的排在最后，i 为 -1；同一页内按位置（媒体按时间）与创建时间。
export function list(book: Pick<BookBase, 'pages' | 'bookmarks'>): MarkItem[] {
  const pageIndex = new Map(book.pages.map((p, i) => [p.name, i]));
  return (book.bookmarks || [])
    .map((bm): MarkItem => ({ bm, i: pageIndex.get(bm.page) ?? -1 }))
    .sort(
      (a, b) =>
        Number(a.i < 0) - Number(b.i < 0) || a.i - b.i || spot(a.bm) - spot(b.bm) || a.bm.created - b.bm.created,
    );
}
// 每本书整理好的书签按书缓存（list 与最近书签用的 line）：页表与书签（含位置）没变就沿用，
// 阅读位置跟随（每 200ms）、重画、跳转都不必重新整理。返回 {items: list 的结果, line: core/recent.ts 的线}；结果只读。
const cache = new WeakMap<Book, CachedMarks>();
const sigOf = (bms: readonly Bookmark[]): string => JSON.stringify(bms.map((b) => [b.id, b.page, b.t ?? b.f]));
export function cached(book: Book): CachedMarks {
  const bms = book.bookmarks || [],
    sig = sigOf(bms);
  let c = cache.get(book);
  if (!c || c.pages !== book.pages || c.n !== book.pages.length || c.sig !== sig) {
    const items = list(book);
    cache.set(book, (c = { pages: book.pages, n: book.pages.length, sig, items, line: line(items) }));
  }
  return c;
}
// 折叠块（书签面板、书架书签栏、全屏书架书签）：list 的结果里所在页被折叠的项（hidden(项) 为真），同一本书里连续的一串合成一项 {fold: [项…]}，
// 其余原样。所在页已不存在的项不算被折叠（hidden 由调用方给出，见 tile.ts 的 hides）。折叠块在列表里占一格，与普通的格子一样大。
export function folds<T extends object>(items: readonly T[], hidden: (item: T) => boolean): FoldedEntry<T>[] {
  const out: FoldedEntry<T>[] = [];
  for (const x of items) {
    if (!hidden(x)) out.push(x);
    else {
      const prev = out.at(-1);
      if (prev && 'fold' in prev && Array.isArray((prev as FoldGroup<T>).fold)) (prev as FoldGroup<T>).fold.push(x);
      else out.push({ fold: [x] });
    }
  }
  return out;
}
// 跨书折叠（书架书签栏、全屏书架书签）：把阅读列表里各书的项首尾相接当成一条长列表，任何一段连续被折叠的项合成一个折叠块，不分书：
// 一段只在一本书里的，仍是该书分组里的折叠块（与 folds 相同）；跨了书的（前一本书结尾被折叠的 + 中间整本被折叠的若干本 + 后一本书开头被折叠的）
// 合成一个折叠块，独立成组、不属于任何一本书、没有书名小标题，无论多少本只占一格；整本都在这一段里的书不再有自己的分组。
// parts：[{book, items（list 的结果，可以是搜索、筛选之后的）, hid（与 items 等长的真假数组：该项是否被折叠；没有折叠规则为 null）}]，按阅读列表的顺序。
// 返回按顺序排列的组：{book, tiles}（书的分组，tiles 同 folds 的结果）或 {run, books}（跨书折叠块：run 为各项 {bm, i, book}（book 是项所在的书），books 为涉及的书，去重、按顺序）。
export function crossFolds(parts: readonly CrossFoldPart[]): CrossFoldResult[] {
  const flat: Array<{ p: number; x: MarkItem; h: boolean }> = [];
  parts.forEach(({ items, hid }, p) => items.forEach((x, j) => flat.push({ p, x, h: !!hid?.[j] })));
  const out: CrossFoldResult[] = [];
  let group: BookFoldGroup | null = null;
  const into = (p: number): FoldedEntry<MarkItem>[] => {
    if (!group || group.p !== p) out.push((group = { p, book: parts[p].book, tiles: [] }));
    return group.tiles;
  };
  for (let i = 0; i < flat.length;) {
    if (!flat[i].h) {
      into(flat[i].p).push(flat[i].x);
      i++;
      continue;
    }
    let j = i;
    while (j < flat.length && flat[j].h) j++;
    const run = flat.slice(i, j);
    if (run[0].p === run[run.length - 1].p) into(run[0].p).push({ fold: run.map((r) => r.x) });
    else {
      const books: Book[] = [];
      for (const r of run) if (books.at(-1) !== parts[r.p].book) books.push(parts[r.p].book);
      out.push({ run: run.map((r): CrossMarkItem => ({ ...r.x, book: parts[r.p].book })), books });
      group = null;
    }
    i = j;
  }
  return out;
}
// 每页一份：n 为书签数；ticks 为页内位置的细标记 [{f, kind: 'mark', id}]（只在缩略图栏画，媒体页不画位置标记）。
// mark / start / end 只为还没改的使用方（core/playlist.ts、全屏缩略图）留着：mark 恒为真，start、end 恒为假。
export function pageMarks(book: Pick<BookBase, 'pages' | 'bookmarks'>): Map<number, PageMarkSummary> {
  const out = new Map<number, PageMarkSummary>();
  for (const x of list(book)) {
    if (x.i < 0) continue;
    let m = out.get(x.i);
    if (!m) out.set(x.i, (m = { n: 0, mark: true, start: false, end: false, ticks: [] }));
    m.n++;
    if (!isMedia(x.bm)) m.ticks.push({ f: x.bm.f, kind: 'mark', id: x.bm.id });
  }
  return out;
}
export const sig = (m: PageMarkSummary): string => [m.n, ...m.ticks.map((t) => t.kind + t.f + t.id)].join('|');
