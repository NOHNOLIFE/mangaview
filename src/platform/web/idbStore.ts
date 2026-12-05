// 书目与缩略图 IndexedDB 实现；连接在 createIdbStore() 打开（模块加载时不建库），含不受冻结影响的本机 meta 库。
import type { BookId, ThumbRecord } from '../../types/model.ts';
import type { KeyPrefix, StoreName, StoreWriteMethod } from '../../types/events.ts';
import type { BookRepository, StoredBook, ThumbCache, Unsubscribe } from '../../types/storage.ts';

const DB_NAME = 'mangaview-reader-v2',
  DB_VERSION = 3;
type WriteKey = string | KeyPrefix | null | undefined;
type WriteFn = (store: StoreName, method: StoreWriteMethod, key: WriteKey) => void;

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
      const os = tx.objectStore(store) as unknown as Record<string, (...a: unknown[]) => IDBRequest>; // IDBObjectStore 的重载签名无法按字符串键索引
      const req = os[method](...args);
      tx.oncomplete = () => {
        resolve(req.result as T);
        if (write) notify(store, writeMethod, keyOf());
      };
      tx.onabort = () => reject(tx.error || req.error);
    });
  }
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
    // 单读写事务保证多窗口原子 RMW；fn 抛出时整批中止。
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

  // meta 为本机数据，不受冻结限制也不发写入通知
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
