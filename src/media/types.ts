// media/ 在 ctx 上的成员契约（切片）：播放器、播放列表、播放器模式、文件详情框。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 标「待 P3 填充」的成员目前只定了名字与归属（签名用 Todo 占位），由负责该目录的 P3 组按实际实现补全，并把用到的数据形状回写到 ../types/。
import type { Book, MediaKind, Page, PageKind, PageName, Seconds } from '../types/model.ts';
import type { PlayMerge, PlayScope } from '../types/prefs.ts';
import type { Todo } from '../types/runtime.ts';

/** 字幕条目（与 core/subtitles.ts Cue 形状一致）。 */
export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

/** 进度条时间轴的一段（与 core/timeline.ts TimelineSpan / Timeline 形状一致）。 */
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
export interface MergeTimeline extends MediaTimeline {
  readonly spans: readonly MergeSpan[];
  index: number;
  count: number;
}
export type MergeJoin = 'up' | 'down' | 'both' | null;
export interface MergePending {
  known: number;
  total: number;
}

export type PlayerState = 'idle' | 'loading' | 'ready' | 'failed';
export type PlayerBy = 'user' | 'scroll' | 'auto' | 'walk';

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
  click?(p: MediaPlayer, api: PlayerCommandApi, button: HTMLButtonElement): unknown;
  state?(p: MediaPlayer, api: PlayerCommandApi, button: HTMLButtonElement): PlayerControlState | void;
}
export interface PlayerCommandApi {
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
export interface PlayerPageNode extends HTMLElement {
  _dispose?: () => void;
}
/** 单个媒体页的播放器实例（media/shell.ts build 创建）。 */
export interface MediaPlayer {
  node: PlayerPageNode;
  book: Book;
  page: Page;
  kind: MediaKind;
  el: HTMLVideoElement | HTMLAudioElement;
  state: PlayerState;
  url: string | null;
  stamp: string | null;
  timer: number;
  wantPlay: boolean;
  userPaused: boolean;
  done: boolean;
  narrow: boolean | null;
  extra: Map<PlayerControl, HTMLButtonElement>;
  by: PlayerBy | null;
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

export type QueueEdge = 'top' | 'bottom';
export type QueueBookArrange = 'nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'shelf';
export type QueueFileArrange = 'nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'pages';
export type QueueMarkKind = 'mark' | 'none';
/** 播放列表内部项（按页名指称）。 */
export interface QueueEntry {
  book: Book;
  name: PageName;
}
export interface QueueItemRef {
  book: Book;
  page: Page;
}
export interface QueueItem {
  book: Book;
  page: Page;
  kind: MediaKind;
  current: boolean;
  filtered: boolean;
  join: MergeJoin;
  marks: QueueMarkKind;
}
export interface QueueTrackInfo {
  book: Book;
  page: Page;
  kind: MediaKind;
  playing: boolean;
  by: PlayerBy;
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
export interface QueueApi {
  items(): QueueItem[];
  track(): QueueTrackInfo | null;
  playing(): boolean;
  play(item: QueueItemRef | null | undefined, opts?: { time?: Seconds | null }): void;
  toggle(): void;
  step(d: number): void;
  prev(): void;
  next(): void;
  canStep(d: number): boolean;
  remove(item: QueueItemRef | null | undefined): void;
  addBook(book: Book | null | undefined): number;
  locate(item?: QueueItemRef | null): void;
  toEdge(item: QueueItemRef | null | undefined, edge: QueueEdge): boolean;
  bookToEdge(item: QueueItemRef | null | undefined, edge: QueueEdge): boolean;
  arrangeBooks(kind: QueueBookArrange): Promise<boolean>;
  arrangeFiles(kind: QueueFileArrange): Promise<boolean>;
  clear(): boolean;
  readonly scope: PlayScope;
  readonly types: MediaKind[];
  readonly marked: boolean;
  filtering(): boolean;
  setScope(v: PlayScope): void;
  setTypes(v: MediaKind[]): void;
  setMarked(b: boolean): void;
  favorites: QueueFavoritesApi;
}

/** ctx.media.merge（media/merge.ts）：合并进度条。 */
export interface MergeApi {
  readonly on: boolean;
  readonly minutes: PlayMerge['minutes'];
  readonly force: boolean;
  set(v?: Partial<PlayMerge>): void;
  timelineOf(track: MediaPlayer | QueueItemRef | null | undefined, t?: Seconds): MergeTimeline | null;
  seek(span: { book?: Book | null; page?: Page | null } | null | undefined, t: Seconds): void;
  readonly pending: MergePending | null;
  watch(): () => void;
  prepared(): QueueItemRef | null;
  join(book: Book, page: Page): MergeJoin;
}

/** ctx.media.subs（media/subtitles.ts）：字幕读取与列表。 */
export interface SubsApi {
  cues(p: MediaPlayer): SubtitleCue[] | null;
  open(p: MediaPlayer, cue: Element): boolean;
}
/** ctx.media.follow（media/follow.ts）：跟随与定位。 */
export interface FollowApi {
  locate(item?: QueueItemRef | null): void;
  bind(button: HTMLElement): void;
}

/** ctx.media（media/media.ts 与 driver / queue / merge / follow / subtitles / surface / fullscreen 追加的字段）。 */
export interface MediaApi {
  current: Todo;
  here: Todo;
  /** 当前曲目的播放器（没有为 null）。 */
  track(): MediaPlayer | null;
  stage: Todo;
  focus(): ReadFocus | null;
  land(i: number, to?: unknown): void;
  /** 别处顺手读到的时长（悬停预览取帧）：页上还没有时记下并保存。 */
  noteDuration(book: Book, page: Page, d: Seconds): void;
  hud: Todo;
  goto(book: Book, page: Page, s: Seconds): void;
  // 以下由 media/ 内别的文件追加
  queue: QueueApi;
  merge: MergeApi;
  subs: SubsApi;
  surface: Todo;
  tap: Todo;
  target(): ReadFocus | null;
  align: Todo;
  follow: FollowApi;
  run: Todo;
  fullscreen(p: MediaPlayer): void;
  isFull(p: MediaPlayer | null | undefined): boolean;
  step(d: number): void;
  canStep(d: number): boolean;
  press: Todo;
  readonly volume: number;
  readonly muted: boolean;
  setVolume(v: number, hud?: unknown): void;
  setMuted(b: boolean): void;
  volIcon(): string;
  hasMedia(book: Book | null | undefined): boolean;
  hasTrack(): boolean;
}

export type BarMarkSeek = (t: Seconds, file: { book?: Book | null; page: Page } | null) => void;

/** ctx.player（media/media.ts；drawMarks 由 media/marks.ts 经 ctx.marks.attachPlayer 登记）。 */
export interface PlayerApi {
  add(control: PlayerControl): void;
  controls(): PlayerControl[];
  seekBar(get: () => MediaPlayer | null): SeekBarParts;
  timeBox(get: () => MediaPlayer | null, cls: string, hud?: unknown): TimeBox;
  paintBar(parts: SeekBarTarget | MediaPlayer, p: MediaPlayer | null, at?: Seconds): string;
  paintLine(
    parts: SeekBarTarget | MediaPlayer,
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
  drawMarks(bar: HTMLElement, p: MediaPlayer | null, tl?: MediaTimeline | null, seek?: BarMarkSeek | null): void;
}

export interface DeckLook {
  pressed: boolean;
  label: string;
}
/** ctx.deck（media/deck.ts）：播放器模式。 */
export interface DeckApi {
  readonly on: boolean;
  enter: Todo;
  exit: Todo;
  entry(file?: { book: Book; page: Page; kind?: PageKind | null } | null): void;
  look(file?: unknown): DeckLook;
  play: Todo;
  mount: Todo;
  /** 应用窗口的外框操作（现状 realFrame；P2 C1 并入 PlatformHost.windows.frame）。 */
  frame: Todo;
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
/** media/ 子模块之间共享的内部对象 S（media/media.ts 建立，各子模块安装时读写）。 */
export interface MediaShared {
  players: Map<Element, MediaPlayer>;
  times: WeakMap<Page, Seconds>;
  controls: PlayerControl[];
  decorators: Array<(p: MediaPlayer) => void>;
  failedPages: WeakSet<Page>;
  track: MediaPlayer | null;
  playable(page: Page | null | undefined): boolean;
  all(): MediaPlayer[];
  find(book: Book, page: Page): MediaPlayer | null;
  api: PlayerCommandApi;
  volume: number;
  muted: boolean;
  setVolume(v: number, hud?: unknown): void;
  setMuted(on: boolean): void;
  volIcon(): string;
  savedPos(book: Book, page: Page): Seconds;
  resume(book: Book, page: Page): Seconds;
  rest(page: Page, t: Seconds): void;
  forget(page: Page): void;
  remember(p: MediaPlayer, t: Seconds): void;
  makeBar(get: () => MediaPlayer | null): SeekBarParts;
  makeTime(get: () => MediaPlayer | null, cls: string, hud?: unknown): TimeBox;
  paintBar(parts: SeekBarTarget | MediaPlayer, p: MediaPlayer | null, at?: Seconds): string;
  paintLine(
    parts: SeekBarTarget | MediaPlayer,
    tl: MediaTimeline,
    book: Book | null | undefined,
    page: Page | null | undefined,
    t: Seconds,
  ): string;
  button(name: string, label: string, action: (e: MouseEvent) => unknown, cls?: string): HTMLButtonElement;
  build(node: PlayerPageNode | null, book: Book, page: Page, kind: MediaKind): MediaPlayer;
  layoutControls(p: MediaPlayer): void;
  fitter: ResizeObserver;
  sizeTime(p: MediaPlayer): void;
  progress(p: MediaPlayer, at?: Seconds): void;
  render(p: MediaPlayer): void;
  decorate(p: MediaPlayer): void;
  refreshAll(): void;
  full: MediaPlayer | null;
  fullscreen(p: MediaPlayer): void;
  leaveFull(): void;
  seek(p: MediaPlayer, t: Seconds): void;
  selfSeek(p: MediaPlayer, t: Seconds): void;
  events(p: MediaPlayer): void;
  load(p: MediaPlayer): Promise<void>;
  unload(p: MediaPlayer): void;
  dispose(p: MediaPlayer): void;
  start(p: MediaPlayer): void;
  letGo(p: MediaPlayer): void;
  select(p: MediaPlayer | null, type?: string, opts?: { stay?: boolean; page?: boolean }): void;
  stop(): void;
  press(p: MediaPlayer, from?: string): void;
  on(p: MediaPlayer): boolean;
  pause(p: MediaPlayer): void;
  trail(old: MediaPlayer | null): void;
  proceed(p: MediaPlayer): void;
  ensure(p: MediaPlayer): void;
  routeItems(): QueueItemRef[];
  playItem(book: Book, page: Page, opts?: { time?: Seconds | null; play?: boolean; hop?: boolean }): MediaPlayer | null;
  onDuration(p?: MediaPlayer): void;
  mergeNext(p: MediaPlayer): MergeNextTarget | null;
  takeWarm(book: Book, page: Page): MediaPlayer | null;
}

export interface MediaCtx {
  media: MediaApi;
  player: PlayerApi;
  /** 建一个媒体文件的格子（缩略图格，见 guide/tile-ui.md）。book 默认为当前书。 */
  mediaTile(page: Page, book?: Book | null): HTMLElement;
  /** 按住翻页（media/keys.ts）。 */
  pageHold: { start: Todo; stop: Todo };
  deck: DeckApi;
  fileCard: FileCardApi;
}
