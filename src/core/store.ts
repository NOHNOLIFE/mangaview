// 持久化的装配点：app.ts 启动时把 StorageAdapter（Web 实现见 platform/web/，书目与缩略图在 IndexedDB、偏好在 localStorage）注入这里（initStorage），
// core/ 的其余模块经 storage() 取用，不直接碰 indexedDB / localStorage，所以核心测试可以注入内存实现。
// books：书目记录（含只读文件句柄，不能导出）；thumbs：封面 / 书签缩略图，键为 `${bookId}:${kind}`。
// 写入完成后经 storage().onWrite 通知（windows.ts 转告其他窗口）；存储结构升级、冻结等语义见 types/storage.ts。
// 下面的 library(method, …) / thumbs(method, …) 是迁移期的旧调用形态（ctx.thumbs、panels/backup.ts、测试钩子在用），P3 迁完后删除。
import type { BookId, ThumbRecord } from '../types/model.ts';
import type { LegacyThumbsFn, StorageAdapter, StoredBook } from '../types/storage.ts';

let current: StorageAdapter | null = null;
export function initStorage(adapter: StorageAdapter): void {
  current = adapter;
}
export function storage(): StorageAdapter {
  if (!current) throw new Error('storage is not initialised: call initStorage() when assembling the app');
  return current;
}
// 冻结后不再写入（读照常）：别的窗口正在做全局操作（还原默认设置、导入备份、清空）、即将重新载入，或连接已让出。
export const freeze = (): void => storage().freeze();
export const isFrozen = (): boolean => current?.isFrozen() ?? false;

const unsupported = (name: string, method: string) =>
  Promise.reject(new Error(`${name}('${method}') is not supported`));
// 删除缩略图的旧形态可以传一个 IDBKeyRange（reader/thumbs.ts 删除一本书的缩略图）：按它的下界当键前缀。
const prefixOf = (range: { lower?: unknown }) => String(range.lower);

export function library(method: 'get', id: BookId): Promise<StoredBook | undefined>;
export function library(method: 'getAll'): Promise<StoredBook[]>;
export function library(method: 'getAllKeys'): Promise<BookId[]>;
export function library(method: 'delete', id: BookId): Promise<void>;
export function library(method: 'clear'): Promise<void>;
export function library(method: 'put', record: StoredBook): Promise<void>;
export function library(method: string, ...args: unknown[]): Promise<unknown> {
  const books = storage().books;
  switch (method) {
    case 'get':
      return books.get(args[0] as BookId);
    case 'getAll':
      return books.getAll();
    case 'getAllKeys':
      return books.getAllKeys();
    case 'delete':
      return books.delete(args[0] as BookId);
    case 'clear':
      return books.clear();
    case 'put':
      return books.put(args[0] as StoredBook);
    default:
      return unsupported('library', method);
  }
}
export const thumbs: LegacyThumbsFn = ((method: string, ...args: unknown[]): Promise<unknown> => {
  const cache = storage().thumbs;
  switch (method) {
    case 'get':
      return cache.get(args[0] as string);
    case 'put':
      return cache.put(args[1] as string, args[0] as ThumbRecord);
    case 'delete':
      return typeof args[0] === 'string'
        ? cache.delete(args[0])
        : cache.deletePrefix(prefixOf(args[0] as { lower?: unknown }));
    case 'clear':
      return cache.clear();
    case 'getAllKeys':
      return cache.getAllKeys();
    case 'count':
      return cache.count();
    default:
      return unsupported('thumbs', method);
  }
}) as LegacyThumbsFn;
