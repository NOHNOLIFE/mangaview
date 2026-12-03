// 浏览器平台实现（对 src/types/ 里的存储与宿主接口的 Web 实现）：createWebPlatform() 由 app.ts 在装配时调用一次，
// 取得 StorageAdapter（IndexedDB + localStorage + sessionStorage）与 PlatformHost，再注入 core/（core/store.ts 的 initStorage 等）。
// 数据文件夹（datadir.ts）的句柄存在同一个 IndexedDB 连接的 meta 库里；解压缓存 createPackCache(host.data, 上限) 由 app.ts 创建。
// 约束：platform/ 可以 import src/core/ 与 src/types/，core/ 不得 import platform/。
import type { StorageAdapter } from '../../types/storage.ts';
import type { PlatformHost } from '../../types/platform.ts';
import { createIdbStore } from './idbStore.ts';
import { createLocalKv, createSessionKv } from './localKv.ts';
import { createWebHost } from './webHost.ts';

export { createIdbStore } from './idbStore.ts';
export { createLocalKv, createSessionKv } from './localKv.ts';
export { createWebHost } from './webHost.ts';
export { createDataDir } from './datadir.ts';
export { createPackCache } from './packcache.ts';
export { createFsaDriver, createFsaProvider } from './fsaProvider.ts';
export { createStreamHost } from './packstream.ts';

// 连接在这里创建（旧 core/store.ts 在模块加载时 indexedDB.open）。冻结只影响书目与缩略图的写入，kv 不拦（同旧代码：由调用方经 isFrozen 判断）。
export function createWebStorage(idb = createIdbStore()): StorageAdapter {
  return {
    books: idb.books,
    thumbs: idb.thumbs,
    kv: createLocalKv(),
    session: createSessionKv(),
    freeze: idb.freeze,
    isFrozen: idb.isFrozen,
    onWrite: idb.onWrite,
    onBlocked: idb.onBlocked,
    onVersionChange: idb.onVersionChange,
  };
}

export interface WebPlatform {
  readonly storage: StorageAdapter;
  readonly host: PlatformHost;
}
export function createWebPlatform(): WebPlatform {
  const idb = createIdbStore(); // 一个连接：书目与缩略图，以及数据文件夹句柄所在的 meta 库
  return { storage: createWebStorage(idb), host: createWebHost(idb.meta) };
}
