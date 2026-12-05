// shelf/ 在 ctx 上的成员契约切片（仅类型，零运行时代码，禁止 import 非 ../types/）。
import type {
  Book,
  BookId,
  FolderBook,
  LooseBook,
  Page,
  PageName,
  Seconds,
  Source,
  VirtualBook,
  VirtualPage,
} from '../types/model.ts';
import type { ShelfView } from '../types/prefs.ts';

export type ShelfViewTab = ShelfView | 'expired';
export type ShelfDrawReason = 'open' | 'view' | 'filter' | 'sort' | 'layout' | 'update';

export interface BookPeekInfo {
  book: Book;
  note?: string;
  over?: Element | null;
}
export interface BookPeekTarget extends BookPeekInfo {
  el: Element;
}
export interface BookPeekAttachOptions {
  ready?: (() => boolean) | null;
}
export interface BookPeekApi {
  attach(
    box: Element,
    resolve: (target: Element) => BookPeekTarget | null | undefined,
    opts?: BookPeekAttachOptions,
  ): void;
  show(el: Element, info: BookPeekInfo | null | undefined): void;
  hide(): void;
}

export interface VirtualOrigin {
  book: FolderBook | LooseBook;
  page: Page;
}
export interface VirtualItemInput {
  book: Book;
  page: Page;
  a?: Seconds | null;
  b?: Seconds | null;
}
export interface VirtualCreateOptions {
  title?: string;
  items?: readonly VirtualItemInput[];
  where?: 'start' | 'end';
}

export interface VirtualApi {
  is(book: Book | null | undefined): book is VirtualBook;
  list(): VirtualBook[];
  originOf(book: Book, page: Page): VirtualOrigin | null;
  lost(book: Book | null | undefined): number;
  create(opts?: VirtualCreateOptions): VirtualBook;
  append(book: Book, items: readonly VirtualItemInput[], where?: 'start' | 'end'): VirtualPage[];
  move(book: Book, names: readonly PageName[], at: number | 'start' | 'end'): void;
  remove(book: Book, names: Iterable<PageName>): number;
  /** 须在句柄探测之后、打开书之前调用。 */
  settle(): VirtualBook[];
}

export interface ShelfCtx {
  // 默认在 app.ts 兜底，由各子模块 install 覆盖
  orderBooks(list: Book[]): Book[];
  matchFilter(book: Book): boolean;
  drawShelf(reason?: ShelfDrawReason): void;
  redrawShelf(): void;
  /** 选中「过期书籍」时沿用之前的有效页签。 */
  listView(): ShelfView;
  shelfGo(view: ShelfViewTab): void;
  shelfView(): ShelfViewTab;
  clearFilters(): void;
  /** 总控栏据此标出「只在筛选结果内切书」。 */
  filtering(): boolean;
  readFolderTimes(list: readonly Book[], active: () => boolean): Promise<void>;
  refreshCard(book: Book): void;
  bookCover(book: Book | null | undefined): Promise<string | null>;
  coverBg(el: HTMLElement, book: Book | null | undefined): void;
  coverChanged(id: BookId): void;
  pickCover(book: Book | null | undefined): void;
  canSetCover(player?: unknown): boolean;
  canSetVideoArt?(player?: unknown): boolean;
  bookPeek: BookPeekApi;
  virtual: VirtualApi;
  packPass: PackPassApi;
}

export interface PackPassApi {
  locked(book: Book): boolean;
  pending(book: Book): boolean;
  /** ask 为 false 时不弹密码框。 */
  unlock(book: Book, ask?: boolean): Promise<boolean>;
  /** 须先解锁时返回 true，并在解锁后调用 go（期间切走则不调用）；无需解锁返回 false。 */
  gate(book: Book | null, go: () => void, quiet?: boolean): boolean;
  candidates(src: Source, fingerprint: string): string[];
  /** 须等后台读盘轮次与空闲后调用，清理未记住密码的加密包缓存。 */
  clean(): Promise<void>;
}
