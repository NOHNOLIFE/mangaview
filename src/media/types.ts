// media/ 在 ctx 上的成员契约（切片）：播放器、播放列表、播放器模式、文件详情框。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 标「待 P3 填充」的成员目前只定了名字与归属（签名用 Todo 占位），由负责该目录的 P3 组按实际实现补全，并把用到的数据形状回写到 ../types/。
import type { Book, Page, Seconds } from '../types/model.ts';
import type { Todo } from '../types/runtime.ts';

/** ctx.media.focus() 的结果：阅读焦点所在的文件。 */
export interface ReadFocus {
  book: Book;
  page: Page;
  i: number;
  kind: 'image' | 'video' | 'audio';
  player: unknown;
}
/** ctx.player.position(book, page)：不读文件；有播放器用实时值，否则取本次会话记下或已保存的位置。d 未知为 null。 */
export interface PlayPosition {
  t: Seconds;
  d: Seconds | null;
  playing: boolean;
}

/** ctx.media（media/media.ts 与 driver / queue / follow / subtitles / surface / fullscreen 追加的字段）。 */
export interface MediaApi {
  current: Todo;
  here: Todo;
  /** 当前曲目的播放器（没有为 null）。 */
  track(): unknown;
  stage: Todo;
  focus(): ReadFocus | null;
  land(i: number, to?: unknown): void;
  /** 别处顺手读到的时长（悬停预览取帧）：页上还没有时记下并保存。 */
  noteDuration(book: Book, page: Page, d: Seconds): void;
  hud: Todo;
  goto(book: Book, page: Page, s: Seconds): void;
  // 以下由 media/ 内别的文件追加
  queue: Todo;
  merge: Todo;
  subs: Todo;
  surface: Todo;
  tap: Todo;
  target: Todo;
  align: Todo;
  follow: Todo;
  run: Todo;
  fullscreen: Todo;
  isFull: Todo;
  step: Todo;
}
/** ctx.player（media/media.ts）：播放器的扩展点与读取。 */
export interface PlayerApi {
  add: Todo;
  controls: Todo;
  seekBar: Todo;
  timeBox: Todo;
  paintBar: Todo;
  paintLine: Todo;
  decorate: Todo;
  refresh(): void;
  list: Todo;
  position(book: Book, page: Page): PlayPosition;
  /** 播放器的命令与取值接口。 */
  api: Todo;
}
/** ctx.deck（media/deck.ts）：播放器模式。 */
export interface DeckApi {
  readonly on: boolean;
  enter: Todo;
  exit: Todo;
  entry: Todo;
  look: Todo;
  play: Todo;
  mount: Todo;
  /** 应用窗口的外框操作（现状 realFrame；P2 C1 并入 PlatformHost.windows.frame）。 */
  frame: Todo;
}
/** ctx.fileCard（media/filecard.ts）：文件详情框。 */
export interface FileCardApi {
  attach: Todo;
  show: Todo;
  hide: Todo;
  current: Todo;
  /** 带缩略图的版本（播放器的播放列表）；第一次取用时才建。 */
  thumbed: Todo;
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
// 待 P3（media 组）填充：Todo 占位成员的签名；播放器对象 p（media/player.ts）与队列项的形状；MediaApi 里字段的归属（queue / merge / subs ... 各来自 media/ 内的哪个文件）。
// 媒体读取走 ../types/provider.ts 的 MediaResource（只有 url，不读字节）。
