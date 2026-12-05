// media/ 对外 ctx 切片与内部共享态类型（只含类型，仅 import type 自 ../types/*.ts）。
import type { Book, BookId, MediaKind, Page, PageKind, PageName, Seconds } from '../types/model.ts';
import type { PlayMerge, PlayScope, WindowRect } from '../types/prefs.ts';
import type { MediaResource } from '../types/provider.ts';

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
export interface MediaPlayer {
  node: PageNode;
  book: Book;
  page: Page;
  kind: MediaKind;
  el: HTMLVideoElement | HTMLAudioElement;
  state: PlayerState;
  url: string | null;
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

export interface ReadFocus {
  book: Book;
  page: Page;
  i: number;
  kind: PageKind;
  player: MediaPlayer | null;
}
export interface PlayPosition {
  t: Seconds;
  d: Seconds | null;
  playing: boolean;
}

export interface MediaStage {
  where(): StageWhere;
  readonly container: HTMLElement | null;
  take(container: HTMLElement | null): void;
  drop(): void;
  screen(): HTMLDivElement | null;
}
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
export interface MediaFollowApi {
  locate(item?: MediaFileRef | null): void;
  bind(btn: HTMLElement): void;
}
export interface MediaSubsApi {
  cues(p: MediaPlayer): readonly MediaCue[] | null;
  open(p: MediaPlayer, cue?: Element | null): boolean;
}
export interface MediaRunApi {
  playable(page: Page | null | undefined): boolean;
  first(): Page | null;
  play(page: Page, by?: PlayOrigin, fresh?: boolean): void;
  busy(): boolean;
  state(page: Page): RunMediaState;
  pause(): void;
}

export type QueueEdge = 'top' | 'bottom';
export type QueueJoin = 'up' | 'down' | 'both' | null;
export type QueueMarkKind = 'none' | 'mark';
export type QueueBookArrange = 'nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'shelf';
export type QueueFileArrange = 'nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'pages';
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

export interface MediaSelectEvent {
  type: string;
  player?: MediaPlayer | null;
  auto?: boolean;
  inView?: boolean;
  full?: boolean;
}
export interface MediaState {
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
  volume: number;
  muted: boolean;
  setVolume(v: unknown, hud?: MediaHud | boolean | null): void;
  setMuted(on: boolean): void;
  volIcon(): VolumeIcon;
  clipOf(p: MediaPlayer | null | undefined): MediaTimeRange | null;
  clipStart(p: MediaPlayer, t: Seconds): Seconds;
  clipTick(p: MediaPlayer): void;
  clipAim(p: MediaPlayer, from: Seconds, to: Seconds): Seconds | null;
  savedPos(book: Book | null | undefined, page: Page): Seconds;
  resume(book: Book | null | undefined, page: Page): Seconds;
  rest(page: Page, t: Seconds): void;
  forget(page: Page): void;
  remember(p: MediaPlayer, t: Seconds): void;
  hud: MediaHud;
  makeHud(host: HudHost): MediaHud;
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
  button(name: string, label: string, action: (e: MouseEvent) => unknown, cls?: string): HTMLButtonElement;
  build(node: PageNode | null, book: Book, page: Page, kind: MediaKind): MediaPlayer;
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
  follow(old: MediaPlayer | null, p: MediaPlayer | null): void;
  moveTo(p: MediaPlayer, t: Seconds, opts?: { snap?: boolean }): Seconds;
  seek(p: MediaPlayer, t: Seconds): void;
  selfSeek(p: MediaPlayer, t: Seconds): void;
  events(p: MediaPlayer): void;
  load(p: MediaPlayer): Promise<void>;
  unload(p: MediaPlayer): void;
  dispose(p: MediaPlayer): void;
  start(p: MediaPlayer): void;
  fix: { meta(p: MediaPlayer): void; release(p: MediaPlayer): void; volume(): void };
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
  select(p: MediaPlayer | null, type?: string, opts?: { stay?: boolean; page?: boolean }): void;
  release(p: MediaPlayer): void;
  after(e: MediaSelectEvent): void;
  stop(): void;
  inView(p: MediaPlayer): boolean;
  target(): ReadFocus | null;
  current(): MediaPlayer | null;
  here(): MediaPlayer | null;
  pick(): MediaPlayer | null;
  focusFile(): ReadFocus | null;
  land(i: number, to?: number | null): void;
  focusSoon(): void;
  autoplayOn(): boolean;
  axisOf(p: MediaPlayer): MediaTimeline;
  axisGo(tl: MediaTimeline, u: Seconds, p: MediaPlayer): void;
  hold: {
    start(p: MediaPlayer | null | undefined, d: number, hud?: MediaHud): boolean;
    stop(): void;
  };
  press(p: MediaPlayer, from?: PressFrom): void;
  mark(): void;
  markNow(): void;
  on(p: MediaPlayer): boolean;
  pause(p: MediaPlayer): void;
  changed(): void;
  notify(p: MediaPlayer, type: MediaNotifyType): void;
  finished(p: MediaPlayer): void;
  claim(p: MediaPlayer): void;
  trail(old: MediaPlayer | null): void;
  inFront(tr: MediaFileRef): boolean;
  leftFull(first: MediaPlayer | null): boolean;
  proceed(p: MediaPlayer): void;
  ensure(p: MediaPlayer): boolean | void;
  routeItems(): MediaFileRef[];
  playItem(book: Book, page: Page, opts?: { time?: Seconds | null; play?: boolean; hop?: boolean }): MediaPlayer | null;
  onDuration(p?: MediaPlayer): void;
  mergeNext(p: MediaPlayer): MergeNextTarget | null;
  takeWarm(book: Book, page: Page): MediaPlayer | null;
}

export interface MediaApi {
  current(): MediaPlayer | null;
  here(): MediaPlayer | null;
  track(): MediaPlayer | null;
  stage: MediaStage;
  focus(): ReadFocus | null;
  land(i: number, to?: number | null): void;
  noteDuration(book: Book, page: Page, d: Seconds): void;
  hud(host: HudHost): MediaHud;
  goto(book: Book, page: Page, s: Seconds): void;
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
  queue: MediaQueueApi;
  merge: MediaMergeApi;
  subs: MediaSubsApi;
  surface(root: Element, opts: MediaSurfaceOptions): () => void;
  tap(target: EventTarget | null): boolean;
  follow: MediaFollowApi;
}
export type BarMarkSeek = (t: Seconds, file?: { book?: Book | null; page: Page } | null) => void;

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
  api: PlayerApiCore;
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
export interface DeckApi {
  readonly on: boolean;
  enter(file?: DeckFile | null, resume?: boolean, at?: WindowRect | null): void;
  exit(): void;
  entry(file?: DeckFile | null): void;
  look(file?: DeckFile | null): DeckLook;
  play(file?: MediaFileRef | null): void;
  mount(box: HTMLElement, opts?: DeckMountOptions): DeckViewHandle;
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
export interface FileCardApi extends FileCardInstance {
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
  mediaTile(page: Page, book?: Book | null): HTMLElement;
  pageHold: {
    start(d: number, p?: MediaPlayer | null, hud?: MediaHud): boolean;
    stop(): void;
  };
  deck: DeckApi;
  fileCard: FileCardApi;
}
