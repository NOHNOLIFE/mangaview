// reader/ 在 ctx 上的成员契约（切片）：当前书与切书、正文视图、总控栏 / 运行驱动、折叠、导航、全屏缩略图、缩略图缓存的读写。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 标「待 P3 填充」的成员目前只定了名字与归属（签名用 Todo 占位），由负责该目录的 P3 组按实际实现补全，并把用到的数据形状回写到 ../types/。
import type { Book, Page, ThumbRecord } from '../types/model.ts';
import type { KeyHandler, Todo } from '../types/runtime.ts';
import type { LoopMode, PlayMode } from '../types/prefs.ts';

/** select 的选项（reader/session.ts）：auto 表示不是用户的操作（跨书运行、删除后接着读、导航历史恢复）。 */
export interface SelectOptions {
  auto?: boolean;
  /** 待 P3 确认：其余字段（位置、是否记入导航历史等）见 reader/session.ts select。 */
  [k: string]: unknown;
}

/** 正文视图（reader/view.ts 的 Reader 实例，经 createView 建出）。现状字段按 ctx.view.* 的使用列出，待 P3（reader 组）补全。 */
export interface ViewHooks {
  /** 取页文件（现状 = ctx.source；P2 C2 后改为 ResourceResolver）。 */
  file?: (book: Book, page: Page) => Promise<File>;
  /** 媒体 / 图片量到尺寸或时长时回写页记录。 */
  measured?: Todo;
  media?: Todo;
  error?: Todo;
  /** 取帧显示（reader/frames.ts 安装）。 */
  frame?: Todo;
}
export interface ReaderView {
  book: Book | null;
  single: boolean;
  panes: Todo;
  hooks: ViewHooks;
  anchor: Todo;
  base: Todo;
  height: Todo;
  top: Todo;
  max: Todo;
  jump: Todo;
  position: Todo;
  pause: Todo;
  resume: Todo;
  onScroll: Todo;
  folded: Todo;
  correctedTop: Todo;
  busy: Todo;
  sized: Todo;
  go: Todo;
  fromPreview: Todo;
}

/** reader/actions.ts：键盘与按钮共用的命令表（名字即命令名；现状对象，别的目录往里 push 自己的命令）。 */
export type Actions = Record<string, Todo>;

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
  start: Todo;
  stop: Todo;
  toggle(): void;
  /** 登记一个模式的驱动器（reader/engine.ts、media/driver.ts）。 */
  drive: Todo;
  report(name: string, on: boolean): void;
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
  pop: HTMLDivElement;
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
  step(d: number): Promise<void>;
  /** 当前阅读范围里的书（书架筛选 / 页签决定）。 */
  readingList(): Book[];
  /** 立即写阅读位置与页尺寸。 */
  flush(): void;
  view: ReaderView;
  actions: Actions;
  // ---- 键盘处理器登记点（reader/keys.ts 分发）
  keys: KeyHandler[];
  // ---- 缩略图缓存的读写（reader/thumbs.ts）
  getThumb(key: string): Promise<ThumbRecord | undefined>;
  saveThumb(key: string, rec: { blob: Blob; w: number; h: number }): Promise<void>;
  makeThumb(blob: Blob, opts?: { width?: number; crop?: Todo }): Promise<{ blob: Blob; w: number; h: number }>;
  // ---- reader/ 各模块 install 时挂上
  transport: TransportApi;
  /** 运行驱动（reader/engine.ts）：连续阅读 / 自动滚动。 */
  engine: { ended(page: Page): void; goto(i: number): void };
  /** 单文件模式（reader/single.ts）。 */
  single: { readonly active: boolean; index: Todo; go: Todo; next(): boolean; prev(): boolean };
  /** 总控栏（reader/controlbar.ts）。 */
  controlBar: ControlBarApi;
  /** 媒体功能面板（reader/filebar.ts）。 */
  fileBar: FileBarApi;
  /** 折叠规则（reader/fold.ts）。 */
  fold: { readonly on: boolean; hidden(i: number, book?: Book): boolean; fits: Todo; next: Todo; tile: Todo; text: Todo; exit(): void };
  /** 取帧显示（reader/frames.ts）。 */
  frames: { show: Todo; want: Todo; get: Todo; cached: Todo; keep: Todo; quiet: Todo; touches: Todo; src: Todo; BUSY: Todo };
  /** 滚动运动（reader/nav.ts motion）：to(pos, opts)。 */
  motion: { to: Todo; calm: Todo; goal: Todo };
  /** 导航历史（reader/navhistory.ts）。 */
  nav: { back(): void; forward(): void; note: Todo };
  /** 全屏缩略图 / 全屏书签界面（reader/overview.ts）。 */
  overview: { thumbs: Todo; shelfmarks: Todo };
}
// 待 P3（reader 组）填充：ReaderView 的字段签名（现状见 reader/view.ts 的 Reader 与 hooks 约定）、Actions 的具体命令名、
// SelectOptions、各对象的方法签名（用 Todo 占位的成员）。transport 的 get / set 已按 reader/transport.ts 对齐。
