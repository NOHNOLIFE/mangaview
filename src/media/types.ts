// media/ 在 ctx 上的成员契约（切片）：播放器、播放列表、播放器模式、文件详情框。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 成员签名按各目录的实际实现写全（数据形状在本文件或 ../types/）；新增 ctx 成员先加进本切片，不要直接往 types/ctx.ts 加。
import type { Book, BookId, MediaKind, Page, PageKind, PageName, Seconds } from '../types/model.ts';
import type { PlayMerge, PlayScope, WindowRect } from '../types/prefs.ts';
import type { MediaResource } from '../types/provider.ts';

// ---- 基础形状（与 core/timeline.ts、core/subtitles.ts 结构等价，避免目录切片跨层 import） ----
export interface MediaFileRef {
  book: Book;
  page: Page;
}
export interface MediaTimeRange {
  a: Seconds;
  b: Seconds;
}
export interface MediaTimelineSpan {
  book?: Book | null;
  page: Page;
  a: Seconds;
  b: Seconds;
}
export interface MediaTimeline {
  readonly spans: readonly MediaTimelineSpan[];
}
/** 合并进度条的一段（media/merge.ts timelineOf）。 */
export interface MergeSpan {
  book: Book;
  page: Page;
  a: Seconds;
  b: Seconds;
}
export interface MergedTimeline extends MediaTimeline {
  readonly spans: readonly MergeSpan[];
  index: number;
  count: number;
}
export interface MergePending {
  known: number;
  total: number;
}
export interface MediaCue {
  start: number;
  end: number;
  text: string;
}

// ---- 播放器与组件 ---------------------------------------------------------------------------------------
export type PlayerState = 'idle' | 'loading' | 'ready' | 'failed';
export type PlayOrigin = 'user' | 'scroll' | 'auto' | 'walk';
export type PressFrom = 'page' | 'bar';
export type StageWhere = 'page' | 'out';
export type VolumeIcon = 'volume-x' | 'volume-low' | 'volume';
export type RunMediaState = 'wait' | 'playing' | 'done' | 'failed' | 'away' | 'paused';
export type MediaNotifyType = 'play' | 'pause' | 'ended' | 'emptied' | 'time' | 'durationchange' | 'meta';

export interface PageNode extends HTMLElement {
  _dispose?: () => void;
}
export interface MediaHud {
  el: HTMLDivElement;
  show(name: string, text: string, ratio?: number | null, ms?: number): void;
  hide(ms?: number): void;
}
export type HudHost = Element | (() => Element);

export interface SeekBarTarget {
  bar: HTMLDivElement;
  fill: HTMLElement;
  knob: HTMLElement;
  line?: ((p: MediaPlayer) => MediaTimeline | null) | null;
  jump?: ((span: MediaTimelineSpan, s: Seconds) => void) | null;
  hold?: Seconds | null;
  axis?: MediaTimeline | null;
}
export interface SeekBarParts extends SeekBarTarget {
  line: ((p: MediaPlayer) => MediaTimeline | null) | null;
  jump: ((span: MediaTimelineSpan, s: Seconds) => void) | null;
  hold: Seconds | null;
}
export interface TimeBox {
  box: HTMLSpanElement;
  text: HTMLSpanElement;
  sync(p: MediaPlayer | null): void;
  size(d: Seconds | null | undefined): boolean;
  labels(): void;
}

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
  click?(p: MediaPlayer | undefined, api: PlayerApiCore, btn: HTMLButtonElement): void;
  state?(p: MediaPlayer, api: PlayerApiCore, btn: HTMLButtonElement): PlayerControlState | void;
}
export type PlayerDecorator = (p: MediaPlayer) => void;

export interface PlayerApiCore {
  play(p: MediaPlayer): void;
  pause(p: MediaPlayer): void;
  seek(p: MediaPlayer, s: Seconds): void;
  duration(p: MediaPlayer): Seconds | null;
  time(p: MediaPlayer): Seconds;
}
export interface WaveController {
  kick(): void;
  seen(v: boolean): void;
  resized(): void;
}
export interface MorePopHandle {
  show(): void;
  hide(): void;
  open(): boolean;
}
/** 单个媒体页的播放器实例（shell.ts build() 建出）。 */
export interface MediaPlayer {
  node: PageNode;
  book: Book;
  page: Page;
  kind: MediaKind;
  el: HTMLVideoElement | HTMLAudioElement;
  state: PlayerState;
  /** 挂在元素上的地址（= res.url()）；没挂源为 null。 */
  url: string | null;
  /** 取到的媒体资源（ctx.resolver.openMedia）：卸载时 release()。 */
  res: MediaResource | null;
  stamp: string | null;
  timer: number;
  wantPlay: boolean;
  userPaused: boolean;
  done: boolean;
  narrow: boolean | null;
  extra: Map<PlayerControl, HTMLButtonElement>;
  by: PlayOrigin | null;
  visible: boolean;
  hop: boolean;
  _line: { d: Seconds | null; a: Seconds | undefined; b: Seconds | undefined; tl: MediaTimeline } | null;
  posEvery: number;
  screen: HTMLDivElement | null;
  lifted: boolean;
  subs: HTMLDivElement | null;
  big: HTMLSpanElement | null;
  fail: HTMLDivElement | null;
  card: HTMLDivElement | null;
  art: HTMLSpanElement | null;
  wave: WaveController | null;
  shell: HTMLDivElement | null;
  bar: HTMLDivElement | null;
  fill: HTMLElement | null;
  knob: HTMLElement | null;
  timeEl: HTMLSpanElement | null;
  clockEl: TimeBox | null;
  play: HTMLButtonElement | null;
  more: HTMLButtonElement | null;
  pop: HTMLDivElement | null;
  moreH: MorePopHandle | null;
}

/** ctx.media.focus() / target() 的结果：阅读焦点或当前文件。 */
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

/** ctx.media.stage（stage.ts）：当前曲目画面的显示位置。 */
export interface MediaStage {
  where(): StageWhere;
  readonly container: HTMLElement | null;
  take(container: HTMLElement | null): void;
  drop(): void;
  screen(): HTMLDivElement | null;
}
/** ctx.media.surface 的登记选项（surface.ts）。 */
export interface MediaSurfaceOptions {
  player(el: Element): MediaPlayer | null;
  seek?(e: PointerEvent, p: MediaPlayer): boolean;
  play?(el: Element, p: MediaPlayer): boolean;
  width?(p: MediaPlayer): Element;
  scroll?(p: MediaPlayer): boolean;
  hud?(p: MediaPlayer): MediaHud;
  press?(p: MediaPlayer): void;
  tap?: boolean;
}
/** ctx.media.follow（follow.ts）。 */
export interface MediaFollowApi {
  locate(item?: MediaFileRef | null): void;
  bind(btn: HTMLElement): void;
}
/** ctx.media.subs（subtitles.ts）。 */
export interface MediaSubsApi {
  cues(p: MediaPlayer): readonly MediaCue[] | null;
  open(p: MediaPlayer, cue?: Element | null): boolean;
}
/** ctx.media.run（driver.ts）：自动滚动与 W / S 用的播放控制。 */
export interface MediaRunApi {
  playable(page: Page | null | undefined): boolean;
  first(): Page | null;
  play(page: Page, by?: PlayOrigin, fresh?: boolean): void;
  busy(): boolean;
  state(page: Page): RunMediaState;
  pause(): void;
}

// ---- 播放列表与合并进度条（queue.ts / merge.ts） --------------------------------------------------------
export type QueueEdge = 'top' | 'bottom';
export type QueueJoin = 'up' | 'down' | 'both' | null;
export type QueueMarkKind = 'none' | 'mark';
export type QueueBookArrange = 'nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'shelf';
export type QueueFileArrange = 'nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'pages';
/** 播放列表内部项（按页名指称）。 */
export interface QueueEntry {
  book: Book;
  name: PageName;
}
export interface QueueItemView {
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
  by: PlayOrigin;
}
export interface FavoriteSummary {
  id: string;
  name: string;
  count: number;
}
export interface FavoriteCurrent {
  id: string;
  name: string;
  modified: boolean;
}
export interface QueueFavoritesApi {
  list(): FavoriteSummary[];
  defaultName(): string;
  save(name?: string | null): FavoriteSummary | null;
  load(id: string): boolean;
  rename(id: string, name?: string | null): boolean;
  remove(id: string): boolean;
  update(id?: string): boolean;
  leave(): boolean;
  current(): FavoriteCurrent | null;
}
/** ctx.media.queue（media/queue.ts）：播放列表。 */
export interface MediaQueueApi {
  items(): QueueItemView[];
  track(): QueueTrackInfo | null;
  playing(): boolean;
  play(item: MediaFileRef | null | undefined, opts?: { time?: Seconds | null }): void;
  toggle(): void;
  step(d: number): void;
  prev(): void;
  next(): void;
  canStep(d: number): boolean;
  remove(item: MediaFileRef | null | undefined): void;
  addBook(book: Book | null | undefined): number;
  locate(item?: MediaFileRef | null): void;
  toEdge(item: MediaFileRef | null | undefined, edge: QueueEdge): boolean;
  bookToEdge(item: MediaFileRef | null | undefined, edge: QueueEdge): boolean;
  arrangeBooks(kind: QueueBookArrange): Promise<boolean>;
  arrangeFiles(kind: QueueFileArrange): Promise<boolean>;
  clear(): boolean;
  /**
   * 页名换算（启用新文件包后，shelf/export.ts 调用）：当前播放列表与收藏列表里这本书的项换成新页名，换算为 null 的去掉；
   * 正在播的项随之换成新页名。
   */
  remap(book: BookId, map: ReadonlyMap<PageName, PageName | null>): void;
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
export interface MediaMergeApi {
  readonly on: boolean;
  readonly minutes: PlayMerge['minutes'];
  readonly force: boolean;
  set(v?: Partial<PlayMerge>): void;
  timelineOf(track: MediaFileRef | MediaPlayer | null | undefined, t?: Seconds): MergedTimeline | null;
  seek(span: { book?: Book | null; page?: Page | null } | null | undefined, t: Seconds): void;
  readonly pending: MergePending | null;
  watch(): () => void;
  prepared(): MediaFileRef | null;
  join(book: Book, page: Page): QueueJoin;
}

// ---- media/ 内部共享状态 S --------------------------------------------------
export interface MediaSelectEvent {
  type: string;
  player?: MediaPlayer | null;
  auto?: boolean;
  inView?: boolean;
  full?: boolean;
}
export interface MediaState {
  // media.ts
  players: Map<Element, MediaPlayer>;
  times: WeakMap<Page, Seconds>;
  controls: PlayerControl[];
  decorators: PlayerDecorator[];
  failedPages: WeakSet<Page>;
  track: MediaPlayer | null;
  api: PlayerApiCore;
  playable(page: Page | null | undefined): boolean;
  all(): MediaPlayer[];
  find(book: Book, page: Page): MediaPlayer | null;
  // volume.ts
  volume: number;
  muted: boolean;
  setVolume(v: unknown, hud?: MediaHud | boolean | null): void;
  setMuted(on: boolean): void;
  volIcon(): VolumeIcon;
  // sections.ts
  clipOf(p: MediaPlayer | null | undefined): MediaTimeRange | null;
  clipStart(p: MediaPlayer, t: Seconds): Seconds;
  clipTick(p: MediaPlayer): void;
  clipAim(p: MediaPlayer, from: Seconds, to: Seconds): Seconds | null;
  // position.ts
  savedPos(book: Book | null | undefined, page: Page): Seconds;
  resume(book: Book | null | undefined, page: Page): Seconds;
  rest(page: Page, t: Seconds): void;
  forget(page: Page): void;
  remember(p: MediaPlayer, t: Seconds): void;
  // hud.ts
  hud: MediaHud;
  makeHud(host: HudHost): MediaHud;
  // seekbar.ts
  makeBar(get: () => MediaPlayer | null): SeekBarParts;
  makeTime(get: () => MediaPlayer | null, cls: string, hud?: MediaHud): TimeBox;
  paintBar(parts: SeekBarTarget | MediaPlayer, p: MediaPlayer | null, at?: Seconds): string;
  paintLine(
    parts: SeekBarTarget | MediaPlayer,
    tl: MediaTimeline,
    book: Book | null | undefined,
    page: Page | null | undefined,
    t: Seconds,
  ): string;
  // shell.ts
  button(name: string, label: string, action: (e: MouseEvent) => unknown, cls?: string): HTMLButtonElement;
  build(node: PageNode | null, book: Book, page: Page, kind: MediaKind): MediaPlayer;
  layoutControls(p: MediaPlayer): void;
  fitter: ResizeObserver;
  sizeTime(p: MediaPlayer): void;
  progress(p: MediaPlayer, at?: Seconds): void;
  render(p: MediaPlayer): void;
  decorate(p: MediaPlayer): void;
  refreshAll(): void;
  // fullscreen.ts
  full: MediaPlayer | null;
  fullscreen(p: MediaPlayer): void;
  leaveFull(): void;
  follow(old: MediaPlayer | null, p: MediaPlayer | null): void;
  // player.ts
  moveTo(p: MediaPlayer, t: Seconds, opts?: { snap?: boolean }): Seconds;
  seek(p: MediaPlayer, t: Seconds): void;
  selfSeek(p: MediaPlayer, t: Seconds): void;
  events(p: MediaPlayer): void;
  load(p: MediaPlayer): Promise<void>;
  unload(p: MediaPlayer): void;
  dispose(p: MediaPlayer): void;
  start(p: MediaPlayer): void;
  // audiofix.ts（老音轨兜底：视频读到元数据时 meta，卸载 / 换源时 release，统一音量变化时 volume）
  fix: { meta(p: MediaPlayer): void; release(p: MediaPlayer): void; volume(): void };
  // stage.ts
  stage: MediaStage;
  hosted(p: MediaPlayer | null | undefined): boolean;
  host(p: MediaPlayer, node: PageNode): void;
  lift(p: MediaPlayer | null): void;
  unlift(p: MediaPlayer | null): void;
  playerOf(node: Element | null | undefined): MediaPlayer | null;
  letGo(p: MediaPlayer): void;
  unpark(p: MediaPlayer): void;
  seat(p: MediaPlayer): void;
  chooseStage(p: MediaPlayer | null, page: boolean): void;
  stageChanged(): void;
  // track.ts
  select(p: MediaPlayer | null, type?: string, opts?: { stay?: boolean; page?: boolean }): void;
  release(p: MediaPlayer): void;
  after(e: MediaSelectEvent): void;
  stop(): void;
  inView(p: MediaPlayer): boolean;
  target(): ReadFocus | null;
  current(): MediaPlayer | null;
  here(): MediaPlayer | null;
  pick(): MediaPlayer | null;
  // readfocus.ts
  focusFile(): ReadFocus | null;
  land(i: number, to?: number | null): void;
  focusSoon(): void;
  // autoplay.ts
  autoplayOn(): boolean;
  // keys.ts
  axisOf(p: MediaPlayer): MediaTimeline;
  axisGo(tl: MediaTimeline, u: Seconds, p: MediaPlayer): void;
  hold: {
    start(p: MediaPlayer | null | undefined, d: number, hud?: MediaHud): boolean;
    stop(): void;
  };
  // driver.ts
  press(p: MediaPlayer, from?: PressFrom): void;
  mark(): void;
  markNow(): void;
  on(p: MediaPlayer): boolean;
  pause(p: MediaPlayer): void;
  changed(): void;
  notify(p: MediaPlayer, type: MediaNotifyType): void;
  finished(p: MediaPlayer): void;
  claim(p: MediaPlayer): void;
  // follow.ts
  trail(old: MediaPlayer | null): void;
  inFront(tr: MediaFileRef): boolean;
  leftFull(first: MediaPlayer | null): boolean;
  // queue.ts
  proceed(p: MediaPlayer): void;
  ensure(p: MediaPlayer): boolean | void;
  routeItems(): MediaFileRef[];
  playItem(book: Book, page: Page, opts?: { time?: Seconds | null; play?: boolean; hop?: boolean }): MediaPlayer | null;
  // merge.ts
  onDuration(p?: MediaPlayer): void;
  mergeNext(p: MediaPlayer): MergeNextTarget | null;
  takeWarm(book: Book, page: Page): MediaPlayer | null;
}

// ---- ctx 切片 -------------------------------------------------------------------------------------------
/** ctx.media（media/media.ts 与 driver / queue / follow / subtitles / surface / merge 追加的字段）。 */
export interface MediaApi {
  // media.ts
  current(): MediaPlayer | null;
  here(): MediaPlayer | null;
  /** 当前曲目的播放器（没有为 null）。 */
  track(): MediaPlayer | null;
  stage: MediaStage;
  focus(): ReadFocus | null;
  land(i: number, to?: number | null): void;
  /** 别处顺手读到的时长（悬停预览取帧）：页上还没有时记下并保存。 */
  noteDuration(book: Book, page: Page, d: Seconds): void;
  hud(host: HudHost): MediaHud;
  goto(book: Book, page: Page, s: Seconds): void;
  // driver.ts
  press(x: MediaPlayer | Element | null | undefined, from?: PressFrom): void;
  target(): ReadFocus | null;
  fullscreen(p: MediaPlayer): void;
  isFull(p: MediaPlayer | null | undefined): boolean;
  readonly volume: number;
  readonly muted: boolean;
  setVolume(v: unknown, hud?: MediaHud | boolean | null): void;
  setMuted(b: boolean): void;
  volIcon(): VolumeIcon;
  step(d: number): void;
  canStep(d: number): boolean;
  hasMedia(book: Book | null | undefined): boolean;
  hasTrack(): boolean;
  run: MediaRunApi;
  align(d: number, step: number): number | null;
  // queue.ts / merge.ts / subtitles.ts / surface.ts / follow.ts
  queue: MediaQueueApi;
  merge: MediaMergeApi;
  subs: MediaSubsApi;
  surface(root: Element, opts: MediaSurfaceOptions): () => void;
  tap(target: EventTarget | null): boolean;
  follow: MediaFollowApi;
}
export type BarMarkSeek = (t: Seconds, file?: { book?: Book | null; page: Page } | null) => void;

/** ctx.player（media/media.ts 与 marks.ts）：播放器的扩展点与读取。 */
export interface PlayerApi {
  add(c: PlayerControl): void;
  controls(): PlayerControl[];
  seekBar(get: () => MediaPlayer | null): SeekBarParts;
  timeBox(get: () => MediaPlayer | null, cls: string, hud?: MediaHud): TimeBox;
  paintBar(parts: SeekBarTarget | MediaPlayer, p: MediaPlayer | null, at?: Seconds): string;
  paintLine(
    parts: SeekBarTarget | MediaPlayer,
    tl: MediaTimeline,
    book: Book | null | undefined,
    page: Page | null | undefined,
    t: Seconds,
  ): string;
  decorate(fn: PlayerDecorator): void;
  refresh(): void;
  list(): MediaPlayer[];
  position(book: Book, page: Page): PlayPosition;
  /** 播放器的命令与取值接口。 */
  api: PlayerApiCore;
  /** 进度条上的书签标记（marks.ts attachPlayer 挂上）。 */
  drawMarks?: (bar: HTMLElement, p: MediaPlayer | null, tl?: MediaTimeline | null, seek?: BarMarkSeek | null) => void;
}

export interface DeckLook {
  pressed: boolean;
  label: string;
}
export interface DeckFile {
  book: Book;
  page: Page;
  kind?: PageKind | null;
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
/** ctx.deck（media/deck.ts）：播放器模式。 */
export interface DeckApi {
  readonly on: boolean;
  enter(file?: DeckFile | null, resume?: boolean, at?: WindowRect | null): void;
  exit(): void;
  entry(file?: DeckFile | null): void;
  look(file?: DeckFile | null): DeckLook;
  play(file?: MediaFileRef | null): void;
  mount(box: HTMLElement, opts?: DeckMountOptions): DeckViewHandle;
  /** 应用窗口的外框操作（对应 PlatformHost.windows.frame 的外框，加上本模式的进出逻辑）。 */
  frame: DeckFrame;
}

export interface FileCardInfo {
  book: Book;
  page: Page;
  mark?: { id: string } | null;
}
export interface FileCardResolved extends FileCardInfo {
  el: HTMLElement;
}
export interface FileCardAttachOptions {
  ready?: (() => boolean) | null;
}
export interface FileCardAttachHandle {
  recheck(): void;
}
export interface FileCardInstance {
  attach(
    box: HTMLElement,
    resolve: (target: Element) => FileCardResolved | null,
    opts?: FileCardAttachOptions,
  ): FileCardAttachHandle;
  show(el: HTMLElement | null | undefined, info: FileCardInfo | null | undefined): void;
  hide(): void;
  current(): HTMLElement | null;
}
/** ctx.fileCard（media/filecard.ts）：文件详情框。 */
export interface FileCardApi extends FileCardInstance {
  /** 带缩略图的版本（播放器的播放列表）；第一次取用时才建。 */
  thumbed(): FileCardInstance;
}

export interface MergeNextTarget {
  book: Book;
  page: Page;
  time: Seconds;
  same: boolean;
}
export interface MediaCtx {
  media: MediaApi;
  player: PlayerApi;
  /** 建一个媒体文件的格子（缩略图格，见 guide/ui/tile-ui.md）。book 默认为当前书。 */
  mediaTile(page: Page, book?: Book | null): HTMLElement;
  /** 按住翻页（media/keys.ts）。 */
  pageHold: {
    start(d: number, p?: MediaPlayer | null, hud?: MediaHud): boolean;
    stop(): void;
  };
  deck: DeckApi;
  fileCard: FileCardApi;
}
// 媒体读取走 ../types/provider.ts 的 MediaResource（只有 url，不读字节）。
