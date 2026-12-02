// marks/ 在 ctx 上的成员契约（切片）：书签（图片 / 媒体）、标记范围、「添加到」、书架书签栏、.pbf 导入。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
import type { Book, BookBase, Bookmark, MediaBookmark, Page, PageName, Seconds } from '../types/model.ts';

/** 书签面板 / 书架书签栏里的一项：书签、书签所在页序号（i < 0 表示页已不在书里）。 */
export interface MarkItem {
  i: number;
  bm: Bookmark;
  fold?: undefined;
}
/** 跨书折叠块里的一项：带所在书。 */
export interface CrossMarkItem extends MarkItem {
  book: Book;
}
/** 折叠块里的一串项（同一本书或跨书）。 */
export type FoldRunItem = MarkItem & { book?: Book };
/** 折叠块（占列表一格）。 */
export interface FoldGroup<T = MarkItem> {
  fold: T[];
}
export type FoldedEntry<T = MarkItem> = T | FoldGroup<T>;

export interface BookMarkGroup {
  book: Book;
  items: MarkItem[];
}
/** 「最近书签」：书与书签 id。 */
export interface MarkRef {
  book: Book;
  id: string;
}
/** 标记范围的起点（前置标记）。 */
export interface RangeFront {
  book: Book;
  page: Page;
  f?: number;
  t?: Seconds;
}
/** 页内或媒体时间定位。 */
export type MarkPos = { f: number; t?: undefined } | { t: Seconds; f?: undefined };
/** 屏幕中心所在图片页与页内位置（marks/actions.ts here）。 */
export interface HerePos {
  i: number;
  f: number;
  page: PageName;
  h: number;
  player?: undefined;
  t?: undefined;
}
/** 媒体书签定位目标（marks/actions.ts target）。 */
export interface MediaTargetPos {
  i: number;
  page: PageName;
  t: Seconds;
  player: object;
  f?: undefined;
  h?: undefined;
}
export type TargetPos = HerePos | MediaTargetPos;
/** 缩略图栏页内位置的刻线。 */
export interface PageMarkTick {
  f: number;
  kind: 'mark';
  id: string;
}
/** 每页书签汇总（marks/list.ts pageMarks）。 */
export interface PageMarkSummary {
  n: number;
  mark: true;
  start: false;
  end: false;
  ticks: PageMarkTick[];
}
/** 「在原书中显示」按钮的状态（marks/origin.ts）。 */
export interface OriginLook {
  shown: boolean;
  why: string;
  label: string;
}
/** 「添加到虚拟书」的一项（marks/addto.ts）。 */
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

/** ctx.marks（marks/bookmarks.ts）：书签的读取、命名、绘制与编辑。 */
export interface MarksApi {
  list(book: Pick<BookBase, 'pages' | 'bookmarks'>): MarkItem[];
  pages(book: Pick<BookBase, 'pages' | 'bookmarks'>): Map<number, PageMarkSummary>;
  sig(m: PageMarkSummary): string;
  badge(m: Pick<PageMarkSummary, 'n'>): HTMLSpanElement;
  /** 书签缩略图键 `${bookId}:bm:${bmId}`。 */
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
/** ctx.shelfmarks（marks/dock.ts）：书架书签栏。 */
export interface ShelfMarksApi {
  groups(): BookMarkGroup[];
  go(book: Book, x: MarkItem): void;
  thumbKey(book: Pick<BookBase, 'id'>, bm: Pick<Bookmark, 'id'>): string;
  ratio(): string;
  emptyKey(): string;
  nearest(): MarkRef | null;
  /** 打开时选中的书签；没有为 null。 */
  start(): MarkRef | null;
}
/** ctx.range（marks/range.ts）：标记范围。 */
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
  /** 「添加到…」面板。 */
  addTo: { open(items: AddToItem[], opts?: AddToOptions): Promise<Book | null> };
  /** .pbf 配对检查（marks/pbf.ts）：检查这些书配对的 .pbf；fresh 为真时只读从未读过的。 */
  pbf: { check(books: readonly (Book | null | undefined)[] | null | undefined, fresh?: boolean): void };
}
