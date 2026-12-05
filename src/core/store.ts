import type { StorageAdapter } from '../types/storage.ts';

let current: StorageAdapter | null = null;
export function initStorage(adapter: StorageAdapter): void {
  current = adapter;
}
export function storage(): StorageAdapter {
  if (!current) throw new Error('storage is not initialised: call initStorage() when assembling the app');
  return current;
}
// 冻结期间停写不阻断读（等待其他窗口全局操作或连接让出）
export const freeze = (): void => storage().freeze();
export const isFrozen = (): boolean => current?.isFrozen() ?? false;
