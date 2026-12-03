// 书目与缩略图的 IndexedDB 实现（BookRepository + ThumbCache）。从 core/store.ts 原样搬来：库名 mangaview-reader-v2、版本 3，books（keyPath id）与 thumbs 两个对象库，
// 另有本机专用的 meta 库（MetaStore：数据文件夹的句柄等 @device 数据，不进备份、不受冻结影响；版本 3 新增，从 2 升级只建这个库、不动已有数据）。
// 与旧实现的区别只有一处：连接不在模块加载时打开，而是在 createIdbStore() 里（由 app.ts 装配时调用）。
// 多个窗口共用这个库：写入完成后逐条通知 onWrite（windows.ts 合并成批转告其他窗口）；存储结构升级时（别的窗口以更高版本打开）本窗口立即让出连接、
// 冻结并通知 onVersionChange，不卡住新窗口；自己的升级被旧窗口挡住时通知 onBlocked。冻结后不再写入（读照常）。
import type { BookId, ThumbRecord } from '../../types/model.ts';
import type { KeyPrefix, StoreName, StoreWriteMethod } from '../../types/events.ts';
import type { BookRepository, StoredBook, ThumbCache, Unsubscribe } from '../../types/storage.ts';

const DB_NAME = 'mangaview-reader-v2',
  DB_VERSION = 3;
type WriteKey = string | KeyPrefix | null | undefined;
type WriteFn = (store: StoreName, method: StoreWriteMethod, key: WriteKey) => void;

/** 本机专用的小记录（键 → 可结构化克隆的值，可含文件系统句柄）：platform/web/datadir.ts 用。 */
export interface MetaStore {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface IdbStore {
  readonly books: BookRepository;
  readonly meta: MetaStore;
  readonly thumbs: ThumbCache;
  freeze(): void;
  isFrozen(): boolean;
  onWrite(fn: WriteFn): Unsubscribe;
  onBlocked(fn: () => void): Unsubscribe;
  onVersionChange(fn: () => void): Unsubscribe;
}

const listen = <F>(set: Set<F>, fn: F): Unsubscribe => {
  set.add(fn);
  return () => void set.delete(fn);
};

export function createIdbStore(factory: IDBFactory = indexedDB): IdbStore {
  let frozen = false,
    blocked = false;
  const writes = new Set<WriteFn>(),
    blockedFns = new Set<() => void>(),
    changedFns = new Set<() => void>();
  const notify = (store: StoreName, method: StoreWriteMethod, key: WriteKey) => {
    for (const fn of [...writes]) fn(store, method, key);
  };
  const db = new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('books')) d.createObjectStore('books', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('thumbs')) d.createObjectStore('thumbs');
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
    };
    req.onblocked = () => {
      blocked = true;
      for (const fn of [...blockedFns]) fn();
    };
    req.onsuccess = () => {
      const conn = req.result;
      conn.onversionchange = () => {
        conn.close();
        frozen = true;
        for (const fn of [...changedFns]) fn();
      };
      resolve(conn);
    };
    req.onerror = () => reject(req.error);
  });

  const reads = new Set(['get', 'getAll', 'getAllKeys', 'count']);
  // 单个请求的事务：读不受冻结影响，写在冻结后什么都不做；写入完成（事务提交）之后才通知。
  async function run<T>(
    store: StoreName,
    method: string,
    args: unknown[],
    keyOf: () => WriteKey,
    writeMethod: StoreWriteMethod = 'put',
  ): Promise<T | undefined> {
    const conn = await db,
      write = !reads.has(method);
    if (write && frozen) return undefined;
    return new Promise<T | undefined>((resolve, reject) => {
      const tx = conn.transaction(store, write ? 'readwrite' : 'readonly');
      const os = tx.objectStore(store) as unknown as Record<string, (...a: unknown[]) => IDBRequest>; // 按方法名调用（get / put / delete / …）：IDBObjectStore 的重载签名无法按字符串键表达
      const req = os[method](...args);
      tx.oncomplete = () => {
        resolve(req.result as T);
        if (write) notify(store, writeMethod, keyOf());
      };
      tx.onabort = () => reject(tx.error || req.error);
    });
  }
  // 一批记录共用一个读写事务，完成后按记录逐条发写入通知。
  async function putMany(store: StoreName, items: ReadonlyArray<[value: unknown, key: string | undefined]>) {
    const conn = await db;
    if (frozen || !items.length) return;
    return new Promise<void>((resolve, reject) => {
      const tx = conn.transaction(store, 'readwrite'),
        os = tx.objectStore(store);
      for (const [value, key] of items) os.put(value, key);
      tx.oncomplete = () => {
        resolve();
        for (const [value, key] of items) notify(store, 'put', store === 'books' ? (value as StoredBook).id : key);
      };
      tx.onabort = () => reject(tx.error);
    });
  }

  const books: BookRepository = {
    get: (id) => run<StoredBook>('books', 'get', [id], () => id),
    getAll: async () => (await run<StoredBook[]>('books', 'getAll', [], () => null)) ?? [],
    getAllKeys: async () => (await run<BookId[]>('books', 'getAllKeys', [], () => null)) ?? [],
    async delete(id) {
      await run('books', 'delete', [id], () => id, 'delete');
    },
    async clear() {
      await run('books', 'clear', [], () => null, 'clear');
    },
    async put(record) {
      await run('books', 'put', [record], () => record.id);
    },
    // 读出最新记录、算出新记录、写回在同一个读写事务里完成，其他窗口的写入不会插在中间；fn 抛出时整批不写。
    async update(ids, fn) {
      const conn = await db;
      if (frozen || !ids.length) return;
      return new Promise<void>((resolve, reject) => {
        const tx = conn.transaction('books', 'readwrite'),
          os = tx.objectStore('books'),
          wrote: BookId[] = [];
        let err: unknown;
        for (const id of ids) {
          const req = os.get(id);
          req.onsuccess = () => {
            if (err) return;
            try {
              const out = fn(id, req.result as StoredBook | undefined);
              if (out !== undefined) {
                os.put(out);
                wrote.push(id);
              }
            } catch (e) {
              err = e;
              tx.abort();
            }
          };
        }
        tx.oncomplete = () => {
          resolve();
          for (const id of wrote) notify('books', 'put', id);
        };
        tx.onabort = () => reject(err || tx.error);
      });
    },
    putMany: (records) =>
      putMany(
        'books',
        records.map((r) => [r, undefined]),
      ),
  };
  const thumbs: ThumbCache = {
    get: (key) => run<ThumbRecord>('thumbs', 'get', [key], () => key),
    async put(key, value) {
      await run('thumbs', 'put', [value, key], () => key);
    },
    async delete(key) {
      await run('thumbs', 'delete', [key], () => key, 'delete');
    },
    // 删除一个键前缀下的全部记录（原 IDBKeyRange.bound(prefix, prefix + '\u{ffff}')）；写入通知的键为 { prefix }。
    async deletePrefix(prefix) {
      const range = IDBKeyRange.bound(prefix, prefix + '\u{ffff}');
      await run('thumbs', 'delete', [range], () => ({ prefix }), 'delete');
    },
    async clear() {
      await run('thumbs', 'clear', [], () => null, 'clear');
    },
    getAllKeys: async () => (await run<string[]>('thumbs', 'getAllKeys', [], () => null)) ?? [],
    count: async () => (await run<number>('thumbs', 'count', [], () => null)) ?? 0,
    putMany: (items) =>
      putMany(
        'thumbs',
        items.map((x) => [x.value, x.key]),
      ),
  };

  // meta：本机数据，冻结不拦（全局操作不涉及它），也不发写入通知。
  async function metaRun<T>(mode: IDBTransactionMode, fn: (os: IDBObjectStore) => IDBRequest): Promise<T> {
    const conn = await db;
    return new Promise<T>((resolve, reject) => {
      const tx = conn.transaction('meta', mode),
        req = fn(tx.objectStore('meta'));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onabort = () => reject(tx.error || req.error);
    });
  }
  const meta: MetaStore = {
    get: (key) => metaRun('readonly', (os) => os.get(key)),
    put: (key, value) => metaRun('readwrite', (os) => os.put(value, key)),
    delete: (key) => metaRun('readwrite', (os) => os.delete(key)),
  };

  return {
    books,
    thumbs,
    meta,
    freeze: () => void (frozen = true),
    isFrozen: () => frozen,
    onWrite: (fn) => listen(writes, fn),
    onBlocked(fn) {
      const off = listen(blockedFns, fn);
      if (blocked) fn();
      return off;
    },
    onVersionChange: (fn) => listen(changedFns, fn),
  };
}
