// 持久化的契约：StorageAdapter = BookRepository（书目）+ ThumbCache（缩略图）+ KeyValueStore（偏好与小数据）。只放类型，零运行时代码。
// 现状：core/store.ts 在模块加载时就 indexedDB.open('mangaview-reader-v2', 2)，导出 library(method, …)、thumbs(method, …)、updateMany、putMany、freeze / isFrozen、on；
// core/prefs.ts、core/backup.ts、core/locale.ts、media/deck.ts 直接读写 localStorage；reader/thumbs.ts 直接用 IDBKeyRange。目标（P2 C1）：业务代码一律经本文件的接口，
// 默认实现仍是 IndexedDB + localStorage（platform/web/idbStore.ts、localKv.ts），不在模块加载时打开数据库（连接在 createWebStorage() 里创建）。
// 行为必须与现状等价：多窗口语义（updateMany 在一个读写事务里读最新记录、算出新记录、写回）、冻结（freeze 后不再写，读照常）、写入通知逐条发出。
import type { Book, BookId, ThumbRecord } from './model.ts';
import type { KeyPrefix, StoreName, StoreWriteMethod } from './events.ts';

export type Unsubscribe = () => void;

/** 存储里读出的书目记录是未经归一化的原始记录（含句柄）：读入内存前一律过 core/normalize.ts 的 normalize。 */
export type StoredBook = Book;

/**
 * 书目仓库（IndexedDB 'books'，keyPath 'id'）。
 * 写入类方法在冻结（freeze）后什么都不做（别的窗口正在做全局操作，或连接已让出）。
 */
export interface BookRepository {
  get(id: BookId): Promise<StoredBook | undefined>;
  getAll(): Promise<StoredBook[]>;
  getAllKeys(): Promise<BookId[]>;
  delete(id: BookId): Promise<void>;
  clear(): Promise<void>;
  /**
   * 一批记录共用一个读写事务（现状 updateMany，core/books.ts 的 persist / persistFields 用）：对每个 id 读出存储中的最新记录，
   * 同步调用 fn(id, 存储中的记录或 undefined)，返回要写入的记录（undefined 表示不写）；fn 抛出时整批不写。其他窗口的写入不会插在中间。
   */
  update(
    ids: ReadonlyArray<BookId>,
    fn: (id: BookId, stored: StoredBook | undefined) => StoredBook | undefined,
  ): Promise<void>;
  /** 一批记录一个事务（备份导入，现状 putMany('books', …)）。 */
  putMany(records: ReadonlyArray<StoredBook>): Promise<void>;
  /** 写入一条记录（补全：现状 library('put', 记录)，测试钩子与旧调用方在用）。 */
  put(record: StoredBook): Promise<void>;
}

/** 缩略图缓存（IndexedDB 'thumbs'，外置字符串键；键约定见 model.ts ThumbRecord）。 */
export interface ThumbCache {
  get(key: string): Promise<ThumbRecord | undefined>;
  put(key: string, value: ThumbRecord): Promise<void>;
  delete(key: string): Promise<void>;
  /** 删除某个键前缀下的全部记录（现状 reader/thumbs.ts 直接用 IDBKeyRange.bound(prefix, prefix + '\u{ffff}')）：删除一本书时用 `${bookId}:`。 */
  deletePrefix(prefix: string): Promise<void>;
  clear(): Promise<void>;
  getAllKeys(): Promise<string[]>;
  count(): Promise<number>;
  /** 一批记录一个事务（备份导入）。 */
  putMany(items: ReadonlyArray<{ key: string; value: ThumbRecord }>): Promise<void>;
}

/** 同步的字符串键值存储（Web：localStorage；备份、偏好、播放器窗口状态都读写它）。值是原始字符串（JSON 由调用方编解码）。 */
export interface KeyValueStore {
  get(key: string): string | null;
  /** 写入失败（配额、隐私模式）时抛出，调用方提示 'storage'。 */
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
  /** 别的窗口改了某个键（Web：'storage' 事件；key 为 null 表示被清空）。 */
  onExternalChange(fn: (key: string | null, newValue: string | null) => void): Unsubscribe;
}

/** 本窗口会话内的键值（Web：sessionStorage）：跨一次重新载入的提示，读后即删。 */
export type SessionStore = Omit<KeyValueStore, 'onExternalChange' | 'keys'>;

export interface StorageAdapter {
  readonly books: BookRepository;
  readonly thumbs: ThumbCache;
  readonly kv: KeyValueStore;
  readonly session: SessionStore;
  /** 冻结：之后不再写入（books / thumbs / kv 一起，现状 store.ts freeze，prefs.ts / deck.ts 经 isFrozen 判断）。读照常。 */
  freeze(): void;
  isFrozen(): boolean;
  /** 写入完成的通知（逐条；windows.ts 合并成批转告其他窗口）。清空为 clear、key 为 null。 */
  onWrite(
    fn: (store: StoreName, method: StoreWriteMethod, key: string | KeyPrefix | null | undefined) => void,
  ): Unsubscribe;
  /** 本窗口的升级被别的（旧）窗口挡住；已经挡住时订阅即立刻回调一次（现状 store.on('blocked')）。 */
  onBlocked(fn: () => void): Unsubscribe;
  /** 别的窗口以更高版本打开了数据库：本窗口已让出连接并冻结。 */
  onVersionChange(fn: () => void): Unsubscribe;
}

// ---- 迁移期的旧形态（P2 C1 保留为过渡包装，P3 迁完后删除）-----------------------------------------------------------
/** 现状 ctx.thumbs / core/store.ts thumbs(method, …) 的重载形态。 */
export interface LegacyThumbsFn {
  (method: 'get', key: string): Promise<ThumbRecord | undefined>;
  (method: 'put', value: ThumbRecord, key: string): Promise<void>;
  (method: 'delete', key: string | IDBKeyRange): Promise<void>;
  (method: 'clear'): Promise<void>;
  (method: 'getAllKeys'): Promise<string[]>;
  (method: 'count'): Promise<number>;
}
/** 现状 core/store.ts library(method, …) 的重载形态。 */
export interface LegacyLibraryFn {
  (method: 'get', id: BookId): Promise<StoredBook | undefined>;
  (method: 'getAll'): Promise<StoredBook[]>;
  (method: 'getAllKeys'): Promise<BookId[]>;
  (method: 'delete', id: BookId): Promise<void>;
  (method: 'clear'): Promise<void>;
}
