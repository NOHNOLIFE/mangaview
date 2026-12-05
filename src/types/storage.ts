// 所有持久化经此接口访问；Web 实现在 createWebStorage() 时打开连接，模块加载时不建库。
import type { Book, BookId, ThumbRecord } from './model.ts';
import type { KeyPrefix, StoreName, StoreWriteMethod } from './events.ts';

export type Unsubscribe = () => void;

/** 存储里读出的是未归一化的原始记录，读入内存前须经 core/normalize.ts 处理。 */
export type StoredBook = Book;

/** 冻结（freeze）后写入方法变为空操作，读照常。 */
export interface BookRepository {
  get(id: BookId): Promise<StoredBook | undefined>;
  getAll(): Promise<StoredBook[]>;
  getAllKeys(): Promise<BookId[]>;
  delete(id: BookId): Promise<void>;
  clear(): Promise<void>;
  /**
   * 整批共用单读写事务以保证多窗口原子 RMW：对每个 id 读出最新记录后同步调用 fn，
   * 返回 undefined 表示跳过写入，fn 抛出则整批中止。
   */
  update(
    ids: ReadonlyArray<BookId>,
    fn: (id: BookId, stored: StoredBook | undefined) => StoredBook | undefined,
  ): Promise<void>;
  putMany(records: ReadonlyArray<StoredBook>): Promise<void>;
  put(record: StoredBook): Promise<void>;
}

export interface ThumbCache {
  get(key: string): Promise<ThumbRecord | undefined>;
  put(key: string, value: ThumbRecord): Promise<void>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
  clear(): Promise<void>;
  getAllKeys(): Promise<string[]>;
  count(): Promise<number>;
  putMany(items: ReadonlyArray<{ key: string; value: ThumbRecord }>): Promise<void>;
}

export interface KeyValueStore {
  get(key: string): string | null;
  /** 写入失败（配额、隐私模式）直接抛出，由调用方提示 'storage'。 */
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
  /** key 为 null 表示被清空。 */
  onExternalChange(fn: (key: string | null, newValue: string | null) => void): Unsubscribe;
}

export type SessionStore = Omit<KeyValueStore, 'onExternalChange' | 'keys'>;

export interface StorageAdapter {
  readonly books: BookRepository;
  readonly thumbs: ThumbCache;
  readonly kv: KeyValueStore;
  readonly session: SessionStore;
  /** 冻结后 books / thumbs / kv 均停止写入（读照常）。 */
  freeze(): void;
  isFrozen(): boolean;
  onWrite(
    fn: (store: StoreName, method: StoreWriteMethod, key: string | KeyPrefix | null | undefined) => void,
  ): Unsubscribe;
  /** 若订阅时已被挡住则立刻回调一次。 */
  onBlocked(fn: () => void): Unsubscribe;
  /** 别的窗口以更高版本打开数据库时已让出连接并冻结。 */
  onVersionChange(fn: () => void): Unsubscribe;
}
