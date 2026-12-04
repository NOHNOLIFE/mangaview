// reader/ 在 ctx 上的成员契约（切片）：当前书与切书、正文视图、总控栏 / 运行驱动、折叠、导航、全屏缩略图、缩略图缓存的读写。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 成员签名按各目录的实际实现写全（数据形状在本文件或 ../types/）；新增 ctx 成员先加进本切片，不要直接往 types/ctx.ts 加。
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
  keep(p: FramePlayerLike | null | undefined): void;
  quiet(): Promise<void>;
  touches(book: Book, page: Page, keys: readonly string[]): boolean;
  src(book: Book, page: Page): string;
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

/** select 的选项（reader/session.ts）：auto 表示不是用户的操作（跨书运行、删除后接着读、导航历史恢复）；quiet 见下。 */
export interface SelectOptions {
  auto?: boolean;
  /** 不为加密压缩包弹密码框（导入后自动打开第一本）：解不开就不打开（shelf/packpass.ts 的 gate）。 */
  quiet?: boolean;
}

/** 页内坐标：第 i 页的纵向比例 f（0..1）。 */
export interface PagePos {
  i: number;
  f: number;
}
/** 跳页坐标：单文件模式下可只给页序号 i。 */
export interface PageTarget {
  i: number;
  f?: number;
}
/** 一段连续被折叠的页 [start, end)。 */
export type FoldRun = [start: number, end: number];
/** 折叠计算结果（reader/fold.ts → reader/view.ts）。 */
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

/** 正文视图（reader/view.ts 的 Reader 实例，经 createView 建出）。 */
export interface ViewHooks {
  /** 取页的图片资源（= ctx.resolver.openImage，reader/session.ts）：消费者是 reader/imagequeue.ts 的读取队列。 */
  image: (book: Book, page: Page, opts?: ImageOpenOptions) => Promise<ImageResource>;
  /** 图片无法显示时的提示文字（reader/session.ts）。 */
  invalid: () => string;
  /** 正文图片读取中叠在页上的加载动画（ui/spinner.ts，reader/session.ts 给出带文案的）；省略则只有占位扫光。 */
  spin?: () => HTMLElement;
  /** 读取失败（reader/session.ts）。 */
  error: (e: unknown, page: Page) => void;
  /** 正文滚动后的进度更新（reader/session.ts）。 */
  progress: () => void;
  /** 媒体 / 图片量到尺寸或时长时回写页记录（reader/session.ts）。 */
  measured: () => void;
  /** 重新排版完成（reader/session.ts）。 */
  laid?: () => void;
  /** 媒体页渲染（media/media.ts 安装）。 */
  media?: (node: HTMLElement, book: Book, page: Page, kind: 'video' | 'audio', k: number, visible: boolean) => void;
  /** 取帧显示（reader/frames.ts 安装）。 */
  frame?: (slot: HTMLElement, book: Book, page: Page, visible: boolean) => void;
  /** 缩略图栏页格装饰（marks/pagemarks.ts 安装）。 */
  page?: (node: HTMLElement, i: number, page: Page) => void;
  /** 折叠规则（reader/fold.ts 安装）。 */
  fold?: (book: Book) => FoldResult | null;
  /** 正文折叠行填充（reader/fold.ts 安装）。 */
  row?: (row: FoldRowElement, book: Book, a: number, b: number, visible: boolean) => void;
  /** 缩略图栏折叠块填充（reader/fold.ts 安装）。 */
  tile?: (slot: FoldRowElement, book: Book, a: number, b: number, visible: boolean) => void;
  /** 首尾保险区填充（reader/zones.ts 安装）。 */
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
  /** 一页在竖向上占的高度（reader/view.ts；marks 取书签位置的像素高度用）。 */
  stripH(page: Page): number;
  pause(): void;
  resume(): void;
  refold(anchor?: ReadingAnchor | null, fix?: (() => void) | null): boolean;
  busy(): boolean;
  /** 第一屏还没显示出来时，视窗里第一张还没画出或仍在读取的图片页；都显示了（或读不出）为 null（reader/bookload.ts 的打开书弹窗用）。 */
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

/** reader/actions.ts：键盘与按钮共用的命令表（名字即命令名；别的目录也往里添加自己的命令）。 */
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
/** 设为封面、设置为视频的图由 shelf/cover.ts 装上（参数是当前媒体播放器，可省略）。 */
export type Actions = ActionTable & {
  setCover?: (player?: unknown) => unknown;
  setVideoArt?: (player?: unknown) => unknown;
};

/** 总控驱动器（reader/engine.ts、media/driver.ts）。 */
export interface TransportDriver {
  start(): boolean | void;
  stop(): void;
}
/** ctx.transport（reader/transport.ts）：总控状态与驱动器注册。 */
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
  /** 登记一个模式的驱动器（reader/engine.ts、media/driver.ts）。 */
  drive(mode: PlayMode, driver: TransportDriver): void;
  report(name: string, on: boolean): void;
}

/** ctx.single（reader/single.ts）：单文件模式。 */
export interface SingleApi {
  readonly active: boolean;
  index(): number;
  go(i: number): boolean;
  next(): boolean;
  prev(): boolean;
}

/** ctx.fold（reader/fold.ts）：折叠规则与折叠块。 */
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

/** ctx.motion（reader/motion.ts，reader/nav.ts 安装）：正文运动器。 */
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

/** ctx.nav（reader/navhistory.ts）：导航历史。 */
export interface NavApi {
  back(): boolean;
  forward(): boolean;
  note(auto?: boolean): void;
}

/** 总控栏（reader/controlbar.ts）。 */
export interface ControlBarApi {
  show(on?: boolean): void;
  fileRow: HTMLDivElement;
  showing(): boolean;
  pinned(): boolean;
  pin(on: boolean): void;
}
/** 文件栏的媒体功能面板（media/mediapanel.ts，经 reader/filebar.ts 挂在 ctx.fileBar.panel）。 */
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
  // ---- reader/session.ts
  readonly current: Book | null;
  select(book: Book | null, opts?: SelectOptions): void;
  /** 当前阅读范围里的书（书架筛选 / 页签决定）。 */
  readingList(book?: Book | null): Book[];
  /** 立即写阅读位置与页尺寸。 */
  flush(): void;
  view: ReaderView;
  actions: Actions;
  // ---- 键盘处理器登记点（reader/keys.ts 分发）
  keys: KeyHandler[];
  // ---- 缩略图缓存的读写（reader/thumbs.ts）
  getThumb(key: string): Promise<ThumbView | null>;
  saveThumb(key: string, rec: { blob: Blob; w: number; h: number }): Promise<void>;
  makeThumb(src: Blob | ImageResource, opts?: { width?: number; crop?: CropRect | null }): Promise<MadeThumb>;
  // ---- reader/ 各模块 install 时挂上
  transport: TransportApi;
  /** 运行驱动（reader/engine.ts）：连续阅读 / 自动滚动。 */
  engine: { ended(page: Page): void; goto(i: number): void };
  /** 单文件模式（reader/single.ts）。 */
  single: SingleApi;
  /** 总控栏（reader/controlbar.ts）。 */
  controlBar: ControlBarApi;
  /** 媒体功能面板（reader/filebar.ts）。 */
  fileBar: FileBarApi;
  /** 折叠规则（reader/fold.ts）。 */
  fold: FoldApi;
  /** 取帧显示（reader/frames.ts）。 */
  frames: FramesApi;
  /** 滚动运动（reader/nav.ts motion）：to(pos, opts)。 */
  motion: MotionApi;
  /** 导航历史（reader/navhistory.ts）。 */
  nav: NavApi;
  /** 全屏缩略图 / 全屏书签界面（reader/overview.ts）。 */
  overview: { thumbs: OverviewSheet; shelfmarks: OverviewSheet };
}
