// marks/ 挂载到 Ctx 的类型契约（零运行时代码，仅可 import type 自 ../types/*.ts）
import type { Book, BookBase, Bookmark, MediaBookmark, Page, PageName, Seconds } from '../types/model.ts';

/** i < 0 表示所在页已不在书里。 */
export interface MarkItem {
  i: number;
  bm: Bookmark;
  fold?: undefined;
}
export interface CrossMarkItem extends MarkItem {
  book: Book;
}
export type FoldRunItem = MarkItem & { book?: Book };
export interface FoldGroup<T = MarkItem> {
  fold: T[];
}
export type FoldedEntry<T = MarkItem> = T | FoldGroup<T>;

export interface BookMarkGroup {
  book: Book;
  items: MarkItem[];
}
export interface MarkRef {
  book: Book;
  id: string;
}
export interface RangeFront {
  book: Book;
  page: Page;
  f?: number;
  t?: Seconds;
}
export type MarkPos = { f: number; t?: undefined } | { t: Seconds; f?: undefined };
export interface HerePos {
  i: number;
  f: number;
  page: PageName;
  h: number;
  player?: undefined;
  t?: undefined;
}
export interface MediaTargetPos {
  i: number;
  page: PageName;
  t: Seconds;
  player: object;
  f?: undefined;
  h?: undefined;
}
export type TargetPos = HerePos | MediaTargetPos;
export interface PageMarkTick {
  f: number;
  kind: 'mark';
  id: string;
}
export interface PageMarkSummary {
  n: number;
  mark: true;
  start: false;
  end: false;
  ticks: PageMarkTick[];
}
export interface OriginLook {
  shown: boolean;
  why: string;
  label: string;
}
export interface AddToItem {
  book: Book;
  page: Page;
  a?: Seconds;
  b?: Seconds;
}
export interface AddToOptions {
  title?: string;
}
export type MarkHideFn = (item: MarkItem) => boolean;

export interface MarksApi {
  list(book: Pick<BookBase, 'pages' | 'bookmarks'>): MarkItem[];
  pages(book: Pick<BookBase, 'pages' | 'bookmarks'>): Map<number, PageMarkSummary>;
  sig(m: PageMarkSummary): string;
  badge(m: Pick<PageMarkSummary, 'n'>): HTMLSpanElement;
  thumbKey(book: Pick<BookBase, 'id'>, bm: Pick<Bookmark, 'id'>): string;
  isMedia: {
    (m: Bookmark | null | undefined): m is MediaBookmark;
    (m: MarkPos | null | undefined): m is { t: Seconds; f?: undefined };
    (m: { t?: unknown } | null | undefined): m is { t: Seconds };
  };
  face(tile: HTMLElement, img: HTMLImageElement, book: Book, x: MarkItem, profile?: 'lite' | 'full'): void;
  named(tile: HTMLElement, book: Book, bm: Bookmark): void;
  drawBar(
    bar: HTMLElement,
    book: Book | null,
    page: Page | null,
    d: Seconds | null | undefined,
    seek: ((t: Seconds, file?: { book?: Book | null; page: Page } | null) => void) | null,
    tl?: unknown,
  ): void;
  attachPlayer(player: unknown): void;
  where(book: Book, x: MarkItem): string;
  name(book: Book | null | undefined, bm: Bookmark | null | undefined): string;
  edit(item: HTMLElement, book: Book | null | undefined, bm: Bookmark | null | undefined, after?: () => void): void;
  release(el: HTMLElement): void;
  changed(book: Book): void;
  markRange(player?: unknown): Promise<boolean> | undefined;
  target(player?: unknown): TargetPos | null;
  here(): HerePos | null;
  seat(i: number, pos: MarkPos | Bookmark): number;
  starts(): boolean;
  originLook(book: Book | null | undefined, page: Page): OriginLook;
  showOrigin(book: Book | null | undefined, page: Page, player?: unknown): boolean;
  hides(book: Book | null | undefined): MarkHideFn | null;
  folds<T extends object>(items: readonly T[], hidden: (item: T) => boolean): FoldedEntry<T>[];
  foldItem(book: Book, run: readonly FoldRunItem[], cls: string): HTMLElement;
}
export interface ShelfMarksApi {
  groups(): BookMarkGroup[];
  go(book: Book, x: MarkItem): void;
  thumbKey(book: Pick<BookBase, 'id'>, bm: Pick<Bookmark, 'id'>): string;
  ratio(): string;
  emptyKey(): string;
  nearest(): MarkRef | null;
  start(): MarkRef | null;
}
export interface RangeApi {
  mark(player?: unknown): Promise<boolean>;
  front(): RangeFront | null;
  clear(): void;
  jump(): void;
}

export interface MarksCtx {
  marks: MarksApi;
  shelfmarks: ShelfMarksApi;
  range: RangeApi;
  addTo: { open(items: AddToItem[], opts?: AddToOptions): Promise<Book | null> };
  pbf: { check(books: readonly (Book | null | undefined)[] | null | undefined, fresh?: boolean): void };
}
