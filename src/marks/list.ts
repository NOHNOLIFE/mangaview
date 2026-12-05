// 书签排序、折叠与每页汇总的纯逻辑（无 DOM 依赖，可供 Node 测试）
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
export function list(book: Pick<BookBase, 'pages' | 'bookmarks'>): MarkItem[] {
  const pageIndex = new Map(book.pages.map((p, i) => [p.name, i]));
  return (book.bookmarks || [])
    .map((bm): MarkItem => ({ bm, i: pageIndex.get(bm.page) ?? -1 }))
    .sort(
      (a, b) =>
        Number(a.i < 0) - Number(b.i < 0) || a.i - b.i || spot(a.bm) - spot(b.bm) || a.bm.created - b.bm.created,
    );
}
// 按书缓存排序与最近线，避免每 200ms 跟随阅读位置时重复重算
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
// mark / start / end 为既有调用方（core/playlist.ts、全屏缩略图）保留的兼容字段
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
