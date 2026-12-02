// 持久化的装配点：app.ts 启动时把 StorageAdapter（Web 实现见 platform/web/，书目与缩略图在 IndexedDB、偏好在 localStorage）注入这里（initStorage），
// core/ 的其余模块经 storage() 取用，不直接碰 indexedDB / localStorage，所以核心测试可以注入内存实现。
// books：书目记录（含只读文件句柄，不能导出）；thumbs：封面 / 书签缩略图，键为 `${bookId}:${kind}`。
// 写入完成后经 storage().onWrite 通知（windows.ts 转告其他窗口）；存储结构升级、冻结等语义见 types/storage.ts。
import type { StorageAdapter } from '../types/storage.ts';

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
