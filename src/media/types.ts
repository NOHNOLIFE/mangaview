// media/ 在 ctx 上的成员契约（切片）：播放器、播放列表、播放器模式、文件详情框。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 标「待 P3 填充」的成员目前只定了名字与归属（签名用 Todo 占位），由负责该目录的 P3 组按实际实现补全，并把用到的数据形状回写到 ../types/。
import type { Book, MediaKind, Page, PageKind, Seconds } from '../types/model.ts';
import type { PlayMerge, PlayScope, WindowRect } from '../types/prefs.ts';
import type { Todo } from '../types/runtime.ts';

/** 书与页的引用（播放器、播放列表、定位共用）。 */
export interface MediaFileRef {
  book: Book;
  page: Page;
}
/** 进度条时间轴的一段（与 core/timeline.ts TimelineSpan 结构一致）。 */
export interface MediaTimelineSpan {
  book?: Book | null;
  page: Page;
  a: Seconds;
  b: Seconds;
}
/** 进度条时间轴（与 core/timeline.ts Timeline 结构一致）。 */
export interface MediaTimeline {
  readonly spans: readonly MediaTimelineSpan[];
}
/** 提示浮层实例（media/hud.ts）。 */
export interface MediaHud {
  el: HTMLDivElement;
  show(name: string, text: string, ratio?: number | null, ms?: number): void;
  hide(ms?: number): void;
}
/** 播放器实例（media/shell.ts build）：各模块经 ctx.media / ctx.player 接触的公共形状。 */
export type MediaPlayerState = 'idle' | 'loading' | 'ready' | 'failed';
export type MediaPlayBy = 'user' | 'scroll' | 'auto' | 'walk';
export interface MediaPlayer {
  node: HTMLElement;
  book: Book;
  page: Page;
  kind: MediaKind;
  el: HTMLMediaElement;
  state: MediaPlayerState;
  by: MediaPlayBy | null;
  _line: { d: Seconds | null; a: Seconds | undefined; b: Seconds | undefined; tl: MediaTimeline } | null;
  card: HTMLDivElement | null;
  bar: HTMLDivElement | null;
  fill: HTMLElement | null;
  knob: HTMLElement | null;
  screen: HTMLDivElement | null;
  subs: HTMLDivElement | null;
}
/** 进度条部件（media/seekbar.ts makeBar）。 */
export interface SeekBarParts {
  bar: HTMLDivElement;
  fill: HTMLElement;
  knob: HTMLElement;
  line?: ((p: MediaPlayer) => MediaTimeline | null) | null;
  jump?: ((span: MediaTimelineSpan, t: Seconds) => void) | null;
  hold?: Seconds | null;
  axis?: MediaTimeline;
}
/** 时间与快退 / 快进部件（media/seekbar.ts makeTime）。 */
export interface TimeBox {
  box: HTMLSpanElement;
  text: HTMLSpanElement;
  sync(p: MediaPlayer | null): void;
  size(d: Seconds | null | undefined): boolean;
  labels(): void;
}
/** 播放器的命令与取值接口（ctx.player.api）。 */
export interface PlayerCommandApi {
  play(p: MediaPlayer): void;
  pause(p: MediaPlayer): void;
  seek(p: MediaPlayer, s: Seconds): void;
  duration(p: MediaPlayer): Seconds | null;
  time(p: MediaPlayer): Seconds;
}
/** 登记在 ctx.player.add 的控件状态与定义。 */
export interface PlayerControlState {
  disabled?: boolean;
  pressed?: boolean;
  icon?: string;
  label?: string;
}
export interface PlayerControl {
  id: string;
  icon: string;
  label: string;
  order?: number;
  secondary?: boolean;
  card?: boolean;
  kinds?: readonly MediaKind[];
  click?(p: MediaPlayer | undefined, api: PlayerCommandApi, button: HTMLButtonElement): void;
  state?(p: MediaPlayer, api: PlayerCommandApi, button: HTMLButtonElement): PlayerControlState | null | undefined;
}
/** ctx.media.stage（media/stage.ts）：当前曲目的画面的显示位置。 */
export interface StageApi {
  where(): 'page' | 'out';
  readonly container: HTMLElement | null;
  take(container: HTMLElement): void;
  drop(): void;
  screen(): HTMLDivElement | null;
}
/** ctx.media.follow（media/follow.ts）：跟随与定位。 */
export interface FollowApi {
  locate(item?: MediaFileRef | null): void;
  bind(button: HTMLButtonElement): void;
}
/** ctx.media.surface 的登记选项（media/surface.ts）。 */
export interface SurfaceOptions {
  player(el: Element | null): MediaPlayer | null;
  seek?(e: PointerEvent, p: MediaPlayer): boolean;
  play?(el: Element, p: MediaPlayer): boolean;
  width?(p: MediaPlayer): HTMLElement;
  scroll?(p: MediaPlayer): boolean;
  hud?(p: MediaPlayer): MediaHud;
  press?(p: MediaPlayer): void;
  tap?: boolean;
}
/** 收藏的播放列表接口（media/queuefav.ts）。 */
export interface QueueFavoriteSummary {
  id: string;
  name: string;
  count: number;
}
export interface QueueFavoriteCurrent {
  id: string;
  name: string;
  modified: boolean;
}
export interface QueueFavoritesApi {
  list(): QueueFavoriteSummary[];
  defaultName(): string;
  save(name?: string): QueueFavoriteSummary | null;
  load(id: string): boolean;
  rename(id: string, name: string): boolean;
  remove(id: string): boolean;
  update(id?: string): boolean;
  leave(): boolean;
  current(): QueueFavoriteCurrent | null;
}
export type QueueJoin = 'up' | 'down' | 'both' | null;
export type QueueMarkKind = 'mark' | 'none';
export type QueueEdge = 'top' | 'bottom';
export type QueueBookSort = 'nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'shelf';
export type QueueFileSort = 'nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'pages';
export interface QueueItem {
  book: Book;
  page: Page;
  kind: MediaKind;
  current: boolean;
  filtered: boolean;
  join: QueueJoin;
  marks: QueueMarkKind;
}
export interface QueueTrackInfo {
  book: Book;
  page: Page;
  kind: MediaKind;
  playing: boolean;
  by: MediaPlayBy;
}
/** ctx.media.queue（media/queue.ts）：播放列表。 */
export interface QueueApi {
  items(): QueueItem[];
  track(): QueueTrackInfo | null;
  playing(): boolean;
  play(item: MediaFileRef, opts?: { time?: Seconds | null }): void;
  toggle(): void;
  step(d: number): void;
  prev(): void;
  next(): void;
  canStep(d: number): boolean;
  remove(item: MediaFileRef): void;
  addBook(book: Book): number;
  locate(item?: MediaFileRef | null): void;
  toEdge(item: MediaFileRef, edge: QueueEdge): boolean;
  bookToEdge(item: MediaFileRef, edge: QueueEdge): boolean;
  arrangeBooks(kind: QueueBookSort): Promise<boolean>;
  arrangeFiles(kind: QueueFileSort): Promise<boolean>;
  clear(): boolean;
  readonly scope: PlayScope;
  readonly types: MediaKind[];
  readonly marked: boolean;
  filtering(): boolean;
  setScope(v: PlayScope): void;
  setTypes(v: readonly MediaKind[]): void;
  setMarked(b: boolean): void;
  favorites: QueueFavoritesApi;
}
/** ctx.media.merge（media/merge.ts）：合并进度条。 */
export interface MergeTimeline extends MediaTimeline {
  index: number;
  count: number;
}
export interface MergePending {
  known: number;
  total: number;
}
export interface MergeApi {
  readonly on: boolean;
  readonly minutes: PlayMerge['minutes'];
  readonly force: boolean;
  set(v?: Partial<PlayMerge>): void;
  timelineOf(track: MediaPlayer | MediaFileRef, t?: Seconds): MergeTimeline | null;
  seek(span: MediaTimelineSpan, t: Seconds): void;
  readonly pending: MergePending | null;
  watch(): () => void;
  prepared(): MediaFileRef | null;
  join(book: Book, page: Page): QueueJoin;
}
/** ctx.deck（media/deck.ts / deckview.ts）用到的形状。 */
export interface DeckFile {
  book: Book;
  page: Page;
  kind?: PageKind | null;
}
export interface DeckLook {
  pressed: boolean;
  label: string;
}
export interface DeckMountOptions {
  keys?: Window | HTMLElement;
  resize?: boolean;
}
export interface DeckViewHandle {
  root: HTMLDivElement;
  screen: HTMLDivElement;
  ready: Promise<void>;
  destroy(): void;
}
export interface DeckFrame {
  can(): boolean;
  rect(): WindowRect;
  apply(r: WindowRect): void;
}
/** ctx.fileCard（media/filecard.ts）：文件详情框。 */
export interface FileCardInfo {
  book: Book;
  page: Page;
  mark?: { id: string } | null;
}
export interface FileCardTarget extends FileCardInfo {
  el: HTMLElement;
}
export interface FileCardHook {
  recheck(): void;
}
export interface FileCardInstance {
  attach(
    box: HTMLElement,
    resolve: (el: Element) => FileCardTarget | null,
    opts?: { ready?: (() => boolean) | null },
  ): FileCardHook;
  show(el: HTMLElement, info: FileCardInfo): void;
  hide(): void;
  current(): HTMLElement | null;
}

/** ctx.media.focus() 的结果：阅读焦点所在的文件。 */
export interface ReadFocus {
  book: Book;
  page: Page;
  i: number;
  kind: PageKind;
  player: MediaPlayer | null;
}
/** ctx.player.position(book, page)：不读文件；有播放器用实时值，否则取本次会话记下或已保存的位置。d 未知为 null。 */
export interface PlayPosition {
  t: Seconds;
  d: Seconds | null;
  playing: boolean;
}

/** ctx.media（media/media.ts 与 driver / queue / follow / subtitles / surface / fullscreen 追加的字段）。 */
export interface MediaApi {
  current(): MediaPlayer | null;
  here(): MediaPlayer | null;
  /** 当前曲目的播放器（没有为 null）。 */
  track(): MediaPlayer | null;
  stage: StageApi;
  focus(): ReadFocus | null;
  land(i: number, to?: unknown): void;
  /** 别处顺手读到的时长（悬停预览取帧）：页上还没有时记下并保存。 */
  noteDuration(book: Book, page: Page, d: Seconds): void;
  hud(host: HTMLElement | (() => HTMLElement)): MediaHud;
  goto(book: Book, page: Page, s: Seconds): void;
  // 以下由 media/ 内别的文件追加
  queue: QueueApi;
  merge: MergeApi;
  subs: Todo;
  surface(root: HTMLElement, opts: SurfaceOptions): () => void;
  tap: Todo;
  target(): ReadFocus | null;
  align: Todo;
  follow: FollowApi;
  run: Todo;
  fullscreen(p: MediaPlayer): void;
  isFull(p: MediaPlayer | null | undefined): boolean;
  step: Todo;
  readonly volume: number;
  readonly muted: boolean;
  setVolume(v: number, hud?: MediaHud | boolean | null): void;
  setMuted(b: boolean): void;
  volIcon(): string;
}
/** ctx.player（media/media.ts）：播放器的扩展点与读取。 */
export interface PlayerApi {
  add(control: PlayerControl): void;
  controls(): PlayerControl[];
  seekBar(get: () => MediaPlayer | null): SeekBarParts;
  timeBox(get: () => MediaPlayer | null, cls: string, hud?: MediaHud): TimeBox;
  paintBar(parts: SeekBarParts, p: MediaPlayer | null, at?: Seconds): string;
  paintLine(
    parts: SeekBarParts,
    tl: MediaTimeline,
    book: Book | null | undefined,
    page: Page | null | undefined,
    t: Seconds,
  ): string;
  decorate(fn: (p: MediaPlayer) => void): void;
  refresh(): void;
  list(): MediaPlayer[];
  position(book: Book, page: Page): PlayPosition;
  /** 播放器的命令与取值接口。 */
  api: PlayerCommandApi;
  /** 进度条上的书签标记（media/marks.ts 经 ctx.marks.attachPlayer 挂上）。 */
  drawMarks(
    bar: HTMLElement,
    p: MediaPlayer | null,
    tl?: MediaTimeline | null,
    seek?: ((s: Seconds, file?: MediaFileRef | null) => void) | null,
  ): void;
}
/** ctx.deck（media/deck.ts）：播放器模式。 */
export interface DeckApi {
  readonly on: boolean;
  enter(file?: DeckFile | null, resume?: boolean, at?: WindowRect | null): void;
  exit(): void;
  entry(file?: DeckFile | null): void;
  look(file?: DeckFile | null): DeckLook;
  play(file?: MediaFileRef | null): void;
  mount(box: HTMLElement, opts?: DeckMountOptions): DeckViewHandle;
  /** 应用窗口的外框操作（现状 realFrame；P2 C1 并入 PlatformHost.windows.frame）。 */
  frame: DeckFrame;
}
/** ctx.fileCard（media/filecard.ts）：文件详情框。 */
export interface FileCardApi extends FileCardInstance {
  /** 带缩略图的版本（播放器的播放列表）；第一次取用时才建。 */
  thumbed(): FileCardInstance;
}

export interface MediaCtx {
  media: MediaApi;
  player: PlayerApi;
  /** 建一个媒体文件的格子（缩略图格，见 guide/tile-ui.md）。book 默认为当前书。 */
  mediaTile(page: Page, book?: Book | null): HTMLElement;
  /** 按住翻页（media/keys.ts）。 */
  pageHold: { start(d: -1 | 1, p?: MediaPlayer | null, hud?: MediaHud): boolean; stop(): void };
  deck: DeckApi;
  fileCard: FileCardApi;
}
// 待 P3（media 组）填充：Todo 占位成员的签名；播放器对象 p（media/player.ts）与队列项的形状；MediaApi 里字段的归属（queue / merge / subs ... 各来自 media/ 内的哪个文件）。
// 媒体读取走 ../types/provider.ts 的 MediaResource（只有 url，不读字节）。
