// 同步派发、单监听器异常不阻断其余监听器，且不支持 off / once；'select' 与 'fold' 在 queueMicrotask 里派发。
import type { Book } from './model.ts';
import type { Lang } from './prefs.ts';

export type MediaEventKey =
  'volume' | 'controls' | 'full' | 'display' | 'track' | 'focus' | 'current' | 'state' | 'time' | 'merge' | 'deck';
export type QueueEventKey = 'list' | 'scope' | 'types' | 'marked' | 'favorites';
export type TransportField = 'mode' | 'scrollRate' | 'playRate' | 'single' | 'loop' | 'running';

/** 删除一本书的缩略图时用于传递键前缀（ThumbCache.deletePrefix）。 */
export interface KeyPrefix {
  prefix: string;
}
export type StoreName = 'books' | 'thumbs';
export type StoreWriteMethod = 'put' | 'delete' | 'clear';

export interface AppEvents {
  /** auto 表示非用户主动切换（跨书运行、删除后接续、导航历史恢复）；在 queueMicrotask 里派发。 */
  select: [book: Book | null, auto: boolean];
  books: [];
  /** 别的窗口改动的字段已换进内存（keys 为字段名）。 */
  synced: [book: Book, keys: string[]];
  /** 别的窗口删除这本书之前派发（书仍在 books 里，供阅读区计算接班书）；gone 为同批删除集合。 */
  removing: [book: Book, gone: Set<Book>];
  removed: [book: Book, gone: Set<Book>];
  marks: [book: Book];
  thumbs: [keys: string[]];
  cover: [book: Book];
  lang: [lang: Lang];
  layout: [];
  /** 在 queueMicrotask 里派发。 */
  fold: [];
  /** reason 'pin' 表示固定状态变化。 */
  controlbar: [on: boolean] | [on: boolean, reason: 'pin'];
  shelfview: [];
  range: [];
  media: [key: MediaEventKey];
  queue: [key: QueueEventKey];
  transport: [field: TransportField];
  /** 设置类偏好被别的窗口改动并 apply 之后派发。 */
  pref: [key: string, value: unknown];
  storage: [key: string, value: unknown];
  /** 本窗口写入 localStorage 的偏好或数据键（不含 mv2: 前缀；运行时类为 'play'），触发自动备份调度。 */
  kv: [key: string];
  remoteBooks: [ids: string[]];
  remoteWrite: [keys: string[]];
  /** 启动全量检查轮到本窗口；more() 返回是否仍由本窗口继续负责。 */
  checkAll: [more: () => boolean];
  /** 存储结构被别的窗口升级、本窗口已让出连接。 */
  dbUpgraded: [];
  'store:write': [store: StoreName, method: StoreWriteMethod, key: string | KeyPrefix | null | undefined];
  'store:blocked': [];
  'store:versionchange': [];
}
export type EventName = keyof AppEvents;
export type EventHandler<K extends EventName> = (...args: AppEvents[K]) => void;

export interface EventBus {
  on<K extends EventName>(type: K, fn: EventHandler<K>): void;
  emit<K extends EventName>(type: K, ...args: AppEvents[K]): void;
}
