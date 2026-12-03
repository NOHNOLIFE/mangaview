// 强类型事件表：事件名 → 参数元组。对照 core/events.ts 与全部 emit / on 调用点（2.2.32，共 27 个全局事件 + 3 个 store: 事件）。只放类型，零运行时代码。
// 语义：同步派发给登记的处理函数，单个处理函数出错只记警告、不影响其他；没有 off / once（登记后一直有效）。
// 派发时机的注意点：'select'、'fold' 在 queueMicrotask 里派发（监听者看到的是已改变后的状态）。
// 这里每个事件只写载荷含义与派发方。
import type { Book } from './model.ts';
import type { Lang } from './prefs.ts';

/** 'media' 事件的键（media/ 派发，reader/、marks/ 监听）。 */
export type MediaEventKey =
  'volume' | 'controls' | 'full' | 'display' | 'track' | 'focus' | 'current' | 'state' | 'time' | 'merge' | 'deck';
/** 'queue' 事件的键（播放列表）。 */
export type QueueEventKey = 'list' | 'scope' | 'types' | 'marked' | 'favorites';
/** 'transport' 事件的字段（总控栏状态）。 */
export type TransportField = 'mode' | 'scrollRate' | 'playRate' | 'single' | 'loop' | 'running';

/** 存储层的写入通知：键为记录键；删除一本书的缩略图时为键前缀 { prefix }（ThumbCache.deletePrefix）。 */
export interface KeyPrefix {
  prefix: string;
}
export type StoreName = 'books' | 'thumbs';
export type StoreWriteMethod = 'put' | 'delete' | 'clear';

export interface AppEvents {
  // ---- 书与阅读位置
  /** 当前书变了（含 null）。auto：不是用户的操作（跨书运行、删除后接着读、导航历史恢复）。reader/session.ts 派发；在 queueMicrotask 里。 */
  select: [book: Book | null, auto: boolean];
  /** 书的集合变了（增删、顺序 / 位置 / 评分 / 过期状态变化）。core/books.ts、shelf/ 派发。 */
  books: [];
  /** 别的窗口改动的字段已换进内存（keys 为字段名）。core/books.ts 派发。 */
  synced: [book: Book, keys: string[]];
  /** 别的窗口删除了这本书：移除前（书还在 books 里，阅读区据此算接班书）。gone：同一批被删除的书。 */
  removing: [book: Book, gone: Set<Book>];
  /** 同上，移除后。 */
  removed: [book: Book, gone: Set<Book>];
  /** 书签 / 页表变了（虚拟书编辑、重排页序、增删书签）。 */
  marks: [book: Book];
  /** 缩略图记录变了（本窗口截帧完成，或别的窗口写入）；keys 为记录键或键前缀。 */
  thumbs: [keys: string[]];
  /** 封面变了（书架卡片、音频的图随之更新）。shelf/bookcover.ts 派发。 */
  cover: [book: Book];
  // ---- 界面
  /** 界面语言变了。 */
  lang: [lang: Lang];
  /** 重新排版完成（缩略图栏的标记据此重新定位）。 */
  layout: [];
  /** 折叠规则变了。在 queueMicrotask 里派发。 */
  fold: [];
  /** 总控栏显示 / 隐藏；reason 'pin' 为固定状态变化。 */
  controlbar: [on: boolean] | [on: boolean, reason: 'pin'];
  /** 书架页签变了。 */
  shelfview: [];
  /** 标记范围的前置标记变了。 */
  range: [];
  // ---- 播放
  media: [key: MediaEventKey];
  queue: [key: QueueEventKey];
  transport: [field: TransportField];
  // ---- 偏好与存储（core/prefs.ts）
  /** 设置类偏好被别的窗口改了（apply 之后）。 */
  pref: [key: string, value: unknown];
  /** 数据类键（预设、收藏列表等）被别的窗口改了。 */
  storage: [key: string, value: unknown];
  /** 本窗口写了 localStorage 里的偏好或数据键（键名不含 mv2: 前缀；运行时类为 'play'）。core/prefs.ts 派发（自动备份据此排定写入）。 */
  kv: [key: string];
  // ---- 多窗口（core/windows.ts）
  /** 别的窗口写入了这些书（id）。 */
  remoteBooks: [ids: string[]];
  /** 别的窗口写入了这些缩略图键（或键前缀）。 */
  remoteWrite: [keys: string[]];
  /** 启动时的全量检查轮到本窗口：more() 返回是否仍由本窗口负责。 */
  checkAll: [more: () => boolean];
  /** 存储结构被别的窗口升级、本窗口已让出连接。 */
  dbUpgraded: [];
  // ---- 存储层通知（core/store.ts → windows.ts；同一条总线，名带 store: 前缀）
  'store:write': [store: StoreName, method: StoreWriteMethod, key: string | KeyPrefix | null | undefined];
  'store:blocked': [];
  'store:versionchange': [];
}
export type EventName = keyof AppEvents;
export type EventHandler<K extends EventName> = (...args: AppEvents[K]) => void;

/** ctx.on / ctx.emit 的强类型形态（现状 core/events.ts 的 listeners + emit；on 目前没有返回值）。 */
export interface EventBus {
  on<K extends EventName>(type: K, fn: EventHandler<K>): void;
  emit<K extends EventName>(type: K, ...args: AppEvents[K]): void;
}
