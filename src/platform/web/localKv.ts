import type { KeyValueStore, SessionStore, Unsubscribe } from '../../types/storage.ts';

export function createLocalKv(area: () => Storage = () => localStorage): KeyValueStore {
  return {
    get: (key) => area().getItem(key),
    set: (key, value) => area().setItem(key, value),
    remove: (key) => area().removeItem(key),
    keys: () => Object.keys(area()),
    onExternalChange(fn): Unsubscribe {
      const on = (e: StorageEvent) => {
        if (e.storageArea === area()) fn(e.key, e.newValue);
      };
      window.addEventListener('storage', on);
      return () => window.removeEventListener('storage', on);
    },
  };
}

// 每次访问时动态取 Storage，避免禁用存储时在模块初始化阶段抛错
export function createSessionKv(area: () => Storage = () => sessionStorage): SessionStore {
  return {
    get: (key) => area().getItem(key),
    set: (key, value) => area().setItem(key, value),
    remove: (key) => area().removeItem(key),
  };
}
