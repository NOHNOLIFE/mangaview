// reader/ 在 ctx 上的成员契约切片（仅类型，零运行时代码）。
import type { Book, Page, PageKind, ReadingAnchor } from '../types/model.ts';
import type { KeyHandler } from '../types/runtime.ts';
import type { LoopMode, PlayMode, TileMode } from '../types/prefs.ts';
import type { ImageOpenOptions, ImageResource } from '../types/provider.ts';

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ThumbView {
  url: string;
  w: number;
  h: number;
}
export interface MadeThumb {
  blob: Blob;
  w: number;
  h: number;
  iw: number;
  ih: number;
}
export type FrameTier = 'point' | 'show' | 'back';
export interface FrameBlob {
  blob: Blob;
  w: number;
  h: number;
  src: string;
}
export interface FramePlayerLike {
  kind?: string;
  state?: string;
  stamp?: string | null;
  el?: HTMLMediaElement | null;
  book: Book;
  page: Page;
}
export interface FramesApi {
  show(slot: Element, book: Book, page: Page, visible: boolean): void;
  want(book: Book, page: Page, signal?: AbortSignal | null): Promise<ThumbView | null>;
  get(book: Book, page: Page, opts?: { tier?: FrameTier }): Promise<FrameBlob | null | symbol>;
  cached(book: Book, page: Page): Promise<ThumbView | null>;
  quiet(): Promise<void>;
  touches(book: Book, page: Page, keys: readonly string[]): boolean;
  readonly BUSY: symbol;
}
export interface SheetBulkHandle {
  btn: HTMLButtonElement;
  badge: HTMLSpanElement;
  pop: HTMLDivElement;
  acts: HTMLDivElement;
  h: {
    show(): void;
    hide(refocus?: boolean): void;
    open(): boolean;
  };
}
export interface OverviewSheet {
  dialog: HTMLDialogElement;
  name: HTMLElement;
  pos: HTMLSpanElement;
  note: HTMLSpanElement;
  bulk: SheetBulkHandle | null;
  scroller: HTMLDivElement;
  body: HTMLDivElement;
  lay: HTMLButtonElement;
  mode(): TileMode;
  query(): string;
  kinds(): Set<PageKind>;
  filtered(): boolean;
  none(on: boolean): void;
  is(e: KeyboardEvent): boolean;
  open(quiet?: boolean): boolean;
  live(): boolean;
  reload(): void;
  close(now?: boolean): void;
}

export interface SelectOptions {
  auto?: boolean;
  /** 不为加密压缩包弹密码框（导入后自动打开第一本时使用）。 */
  quiet?: boolean;
}

export interface PagePos {
  i: number;
  f: number;
}
export interface PageTarget {
  i: number;
  f?: number;
}
export type FoldRun = [start: number, end: number];
export interface FoldResult {
  hide: Uint8Array;
  runs: FoldRun[];
  sig: string;
  fits: boolean;
}
export type ZoneSide = 'top' | 'end';
export interface PageNodeElement extends HTMLDivElement {
  mvBk?: HTMLElement;
}
export interface FoldRowElement extends HTMLDivElement {
  mvEnd?: number;
  mvW?: number;
  mvBook?: Book | null;
}
export interface EdgeZoneElement extends HTMLDivElement {
  mvWhich: ZoneSide;
  mvShown?: boolean;
  mvStale?: boolean;
  mvBook?: Book | null;
  mvK?: number;
  mvPeek?: boolean;
}
export interface ReaderPane {
  el: HTMLElement;
  strip: HTMLElement;
  slots: Map<number, PageNodeElement>;
  rows: Map<number, FoldRowElement>;
  starts: number[];
}
export interface ViewPosition {
  i: number;
  n: number;
  ratio: number;
}

export interface ViewHooks {
  image: (book: Book, page: Page, opts?: ImageOpenOptions) => Promise<ImageResource>;
  invalid: () => string;
  spin?: () => HTMLElement;
  error: (e: unknown, page: Page) => void;
  progress: () => void;
  measured: () => void;
  laid?: () => void;
  media?: (node: HTMLElement, book: Book, page: Page, kind: 'video' | 'audio', k: number, visible: boolean) => void;
  frame?: (slot: HTMLElement, book: Book, page: Page, visible: boolean) => void;
  page?: (node: HTMLElement, i: number, page: Page) => void;
  fold?: (book: Book) => FoldResult | null;
  row?: (row: FoldRowElement, book: Book, a: number, b: number, visible: boolean) => void;
  tile?: (slot: FoldRowElement, book: Book, a: number, b: number, visible: boolean) => void;
  zone?: (el: EdgeZoneElement, book: Book, which: ZoneSide) => void;
}
export interface ReaderView {
  main: HTMLElement;
  preview: HTMLElement;
  hooks: ViewHooks;
  fit: boolean;
  book: Book | null;
  single: boolean;
  browsing?: boolean;
  panes: [ReaderPane, ReaderPane];
  zones: EdgeZoneElement[];
  folded: FoldResult | null;
  base: number;
  goal: number | null;
  go: ((pos: PagePos, focus: number | null) => number | null) | null;
  previousTop: number | undefined;
  correctedTop: number;
  top: number;
  readonly height: number;
  readonly max: number;
  readonly pad: number;
  scrollTo(y: number, smooth?: boolean): void;
  total(): number;
  zonesStale(): void;
  edgeZones(top: number, H: number): void;
  sized(page: Page, w: number, h: number): void;
  stripH(page: Page): number;
  pause(): void;
  resume(): void;
  refold(anchor?: ReadingAnchor | null, fix?: (() => void) | null): boolean;
  busy(): boolean;
  loading(): Page | null;
  show(book: Book | null, anchor?: ReadingAnchor | null): void;
  anchor(h?: number): ReadingAnchor | null;
  setSingle(on: boolean): void;
  layout(anchor?: ReadingAnchor | null, stick?: boolean): void;
  relayout(): void;
  position(): ViewPosition | null;
  onRow(pos: PagePos): PagePos;
  onRow(pos: PageTarget): PageTarget;
  jump(pos: PageTarget): void;
  place(pos: PageTarget): void;
  fromPreview(y: number): void;
  follow(): void;
  schedule(): void;
  onScroll(fn: () => void): () => void;
  paint(): void;
}

export type ActionFn = () => unknown;
export interface ActionTable {
  shelf: () => void;
  help: () => void;
  prev: () => Promise<void>;
  next: () => Promise<void>;
  sort: () => void;
  fit: () => void;
  full: () => Promise<void>;
  preview: () => void;
  [name: string]: ActionFn;
}
export type Actions = ActionTable & {
  setCover?: (player?: unknown) => unknown;
  setVideoArt?: (player?: unknown) => unknown;
};

export interface TransportDriver {
  start(): boolean | void;
  stop(): void;
}
export interface TransportApi {
  readonly mode: PlayMode;
  readonly scrollRate: number;
  readonly playRate: number;
  readonly single: boolean;
  readonly loop: LoopMode;
  readonly running: boolean;
  setMode(m: PlayMode): void;
  setScrollRate(x: number): void;
  setPlayRate(x: number): void;
  setSingle(b: boolean): void;
  setLoop(v: LoopMode): void;
  start(): boolean;
  stop(): void;
  toggle(): void;
  drive(mode: PlayMode, driver: TransportDriver): void;
  report(name: string, on: boolean): void;
}

export interface SingleApi {
  readonly active: boolean;
  index(): number;
  go(i: number): boolean;
  next(): boolean;
  prev(): boolean;
}

export type FoldTextKey = 'exit' | 'none' | 'others' | 'all';
export type FoldTileEntry = number | { book: Book; i: number };
export interface FoldTileOptions {
  n?: number;
  caption?: boolean;
  label?: string;
}
export interface FoldTileElement extends HTMLDivElement {
  release(): void;
}
export interface FoldApi {
  readonly on: boolean;
  hidden(i: number, book?: Book | null): boolean;
  fits(book: Book | null | undefined): boolean;
  next(d: number, book?: Book | null): Book | null;
  tile(book: Book | null, pages: readonly FoldTileEntry[], opts?: FoldTileOptions): FoldTileElement;
  text(key: FoldTextKey): string;
  exit(): void;
}

export type MotionCancelReason = 'user' | 'taken' | 'book' | 'stop';
export interface MotionToOptions {
  focus?: number | null;
  far?: boolean;
  instant?: boolean;
  owner?: string;
  done?: (() => void) | null;
  cancel?: ((why: MotionCancelReason) => void) | null;
  now?: number;
}
export interface MotionApi {
  readonly goal: number | null;
  readonly owner: string | null;
  readonly sliding: boolean;
  here(): { y: number; moves: number };
  calm(owner: string, now?: number): number;
  cruise(y: number, now?: number, owner?: string): void;
  to(target: number | PagePos, opts?: MotionToOptions): number | null;
  stop(owner?: string): void;
}

export interface NavApi {
  back(): boolean;
  forward(): boolean;
  note(auto?: boolean): void;
}

export interface ControlBarApi {
  show(on?: boolean): void;
  fileRow: HTMLDivElement;
  showing(): boolean;
  pinned(): boolean;
  pin(on: boolean): void;
}
export interface FileBarPanel {
  pop: HTMLElement;
  attach(el: HTMLElement, trigger: 'play' | 'time'): void;
  show(el?: HTMLElement): void;
  hide(): void;
  open(): boolean;
  sync(force?: boolean): void;
}
export interface FileBarApi {
  panel: FileBarPanel;
}

export interface ReaderCtx {
  readonly current: Book | null;
  select(book: Book | null, opts?: SelectOptions): void;
  readingList(book?: Book | null): Book[];
  flush(): void;
  view: ReaderView;
  actions: Actions;
  keys: KeyHandler[];
  getThumb(key: string): Promise<ThumbView | null>;
  saveThumb(key: string, rec: { blob: Blob; w: number; h: number }): Promise<void>;
  makeThumb(src: Blob | ImageResource, opts?: { width?: number; crop?: CropRect | null }): Promise<MadeThumb>;
  transport: TransportApi;
  engine: { ended(page: Page): void; goto(i: number): void };
  single: SingleApi;
  controlBar: ControlBarApi;
  fileBar: FileBarApi;
  fold: FoldApi;
  frames: FramesApi;
  motion: MotionApi;
  nav: NavApi;
  overview: { thumbs: OverviewSheet; shelfmarks: OverviewSheet };
}
