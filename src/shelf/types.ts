// shelf/ 在 ctx 上的成员契约（切片）：书架页：排序、筛选、卡片、封面、虚拟书。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 标「待 P3 填充」的成员目前只定了名字与归属（签名用 Todo 占位），由负责该目录的 P3 组按实际实现补全，并把用到的数据形状回写到 ../types/。
import type {
  Book,
  BookId,
  FolderBook,
  LooseBook,
  Page,
  PageName,
  Place,
  SearchPreset,
  Seconds,
  ShelfFilter,
  VirtualBook,
  VirtualPage,
} from '../types/model.ts';
import type { ShelfView, TileMode } from '../types/prefs.ts';
import type { HotTrackerHandle } from '../ui/tilekit.ts';
import type { PresetStore } from './presetstore.ts';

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

/** ctx.virtual（shelf/virtual.ts）：虚拟书（页为对其他书的页的引用）。 */
export interface VirtualApi {
  /** 是否虚拟书（Book 判别式 virtual: true 的类型守卫，见 ../types/model.ts BookGuard）。 */
  is(book: Book | null | undefined): book is VirtualBook;
  list(): VirtualBook[];
  /** 虚拟页对应的原书与原页；原书找不到为 null。 */
  originOf(book: Book, page: Page): VirtualOrigin | null;
  /** 失效的页数。 */
  lost(book: Book | null | undefined): number;
  create(opts?: VirtualCreateOptions): VirtualBook;
  append(book: Book, items: readonly VirtualItemInput[], where?: 'start' | 'end'): VirtualPage[];
  move(book: Book, names: readonly PageName[], at: number | 'start' | 'end'): void;
  remove(book: Book, names: Iterable<PageName>): number;
  /** 引用失效的页移出页表（须在句柄探测之后、打开书之前）。 */
  settle(): VirtualBook[];
}

export interface ShelfCtx {
  // ---- 默认值先放在 app.ts，shelf/ 的模块安装后覆盖
  /** 按书的位次排成显示顺序（shelf/sort.ts）。 */
  orderBooks(list: Book[]): Book[];
  /** 是否符合书架页的筛选条件（shelf/filter.ts）。 */
  matchFilter(book: Book): boolean;
  /** 重绘书架页；书架没打开时什么也不做。 */
  drawShelf(reason?: ShelfDrawReason): void;
  redrawShelf(): void;
  // ---- shelf/shelf.ts
  /** 当前阅读列表对应的页签（选中「过期书籍」时沿用之前的页签）。 */
  listView(): ShelfView;
  shelfGo(view: ShelfViewTab): void;
  shelfView(): ShelfViewTab;
  clearFilters(): void;
  // ---- shelf/filter.ts、sort.ts
  /** 是否正在筛选（总控栏据此标出「只在筛选结果内切书」）。 */
  filtering(): boolean;
  /** 读取文件夹时间（排序用）。 */
  readFolderTimes(list: readonly Book[], active: () => boolean): Promise<void>;
  // ---- shelf/card.ts、bookcover.ts、cover.ts、bookpeek.ts
  refreshCard(book: Book): void;
  bookCover(book: Book | null | undefined): Promise<string | null>;
  coverBg(el: HTMLElement, book: Book | null | undefined): void;
  coverChanged(id: BookId): void;
  pickCover(book: Book | null | undefined): void;
  /** 播放器当前位置是否可设为封面。 */
  canSetCover(player?: unknown): boolean;
  bookPeek: BookPeekApi;
  virtual: VirtualApi;
}

// ---- shelf/ 子模块之间共享的内部状态 S（shelf.ts 建立，各子模块 install(ctx, S) 读写）--------------------------------

export interface ShelfCounts {
  shelf: number;
  library: number;
  all: number;
  expired: number;
}

export type FilterPart =
  { type: 'tag'; tag: string } | { type: 'pages' } | { type: 'rate' } | { type: 'marked' } | { type: 'kinds' };

export interface SetFilterOptions {
  preset?: string | null;
  inputs?: boolean;
  soon?: boolean;
}

export interface SetActiveOptions {
  focus?: boolean;
  scroll?: 'center' | 'nearest' | null;
  pointer?: boolean;
}

export interface TagCount {
  tag: string;
  n: number;
}

export interface ChipOptions {
  onclick?: ((e: MouseEvent) => void) | null;
  pressed?: boolean;
  count?: number;
  remove?: ((e: MouseEvent) => void) | null;
  plain?: boolean;
}

export interface CardEl extends HTMLElement {
  _pick: HTMLButtonElement;
  _sig?: string;
  _cover?: HTMLSpanElement;
  _hash?: string | null;
  _text?: boolean;
  _act?: string | null;
}

export interface ShelfState {
  // shelf.ts
  draw(reason?: string): void;
  onEscape(fn: (e: KeyboardEvent) => boolean): void;
  changed(reason?: string): void;
  cardChanged(book: Book): void;
  drawSoon(reason: string): void;
  view: ShelfViewTab;
  // sort.ts
  lift(list: Book[]): Book[];
  arrangeAs(list: Book[]): Book[];
  saveAll(list: Book[], keys?: string[]): Promise<void>;
  toTop(list: Book[]): Promise<void>;
  move(list: Book[], place: Place): Promise<void>;
  inOrder(list: Book[]): Book[];
  drawSortBtn(): void;
  // covercache.ts
  queue<T>(fn: () => T | PromiseLike<T>): Promise<T | void>;
  needs(book: Book, visible?: boolean): boolean;
  ensureCover(book: Book, visible?: boolean | 'back'): Promise<'busy' | void>;
  picFresh(book: Book): boolean;
  // filter.ts
  F: ShelfFilter;
  presets: PresetStore<SearchPreset>;
  inView(book: Book, view?: ShelfViewTab, expired?: (book: Book) => boolean): boolean;
  storeFilter(): void;
  flushFilter(): void;
  filtering(): boolean;
  extraFilters(): number;
  setFilter(next: Partial<ShelfFilter> | null | undefined, opts?: SetFilterOptions): void;
  filtered(expired?: (book: Book) => boolean): Book[];
  partText(part: FilterPart, filter?: ShelfFilter): string;
  describe(filter: ShelfFilter): string;
  // layout.ts
  shown: Book[];
  activeId: BookId | null;
  viewMode: TileMode;
  grid: HTMLDivElement;
  empty: HTMLDivElement;
  nodes: Map<BookId, CardEl>;
  setViewMode(mode: unknown): void;
  place(animate?: boolean): void;
  relayoutSoon(): void;
  mark(el: CardEl, on: boolean): void;
  setActive(id: BookId | null, opts?: SetActiveOptions): void;
  unpin?: () => void;
  hot: HotTrackerHandle;
  // card.ts
  freshProgress(): void;
  tools?: (el: CardEl) => void;
  attachPeek(): void;
  ratioOf(book: Book): number;
  sig(book: Book): string;
  card(book: Book): CardEl;
  fill(el: CardEl, book: Book): void;
  // actions.ts
  cardActions(book: Book, expired: boolean, lost: number): HTMLSpanElement;
  queueable(book: Book, expired: boolean): boolean;
  addToQueue(list: Book[]): void;
  menuFor(): BookId | null;
  closeMenu(): void;
  actionKey(book: Book, expired: boolean, lost: number): string;
  // rating.ts
  rateButton(book: Book): HTMLButtonElement;
  closeRate(): void;
  openRate(book: Book, btn: HTMLElement): void;
  rating?: () => BookId | null;
  // select.ts
  picked: Set<BookId>;
  picking(): boolean;
  paintPick(el: CardEl): void;
  clearPicks(): void;
  prunePicks(): void;
  pickedBooks(): Book[];
  // bulk.ts
  drawBulk(counts?: ShelfCounts): void;
  // filterbar.ts
  panelOpen(): boolean;
  drawFilterUI(): void;
  clearFilters(): void;
  // presets.ts
  syncPresets(): void;
  // shelfsets.ts
  drawSets(): void;
  // tags.ts
  editName(book: Book): void;
  allTags(filter?: (book: Book) => boolean): Array<[string, TagCount]>;
  chip(tag: string, opts?: ChipOptions): HTMLButtonElement | HTMLSpanElement;
  editTags(book: Book): void;
  // restore.ts
  restoreOne(book: Book): Promise<void>;
  restoreBatch(): Promise<void>;
}
