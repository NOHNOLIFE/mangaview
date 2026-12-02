// 同步的字符串键值存储：KeyValueStore = localStorage，SessionStore = sessionStorage（接口见 types/storage.ts）。
// 只是薄薄一层转发：失败（配额、隐私模式）照原样抛出，由调用方提示 'storage'；不做 JSON 编解码、不看冻结（冻结由调用方经 StorageAdapter.isFrozen 判断，同旧代码）。
import type { KeyValueStore, SessionStore, Unsubscribe } from '../../types/storage.ts';

export function createLocalKv(area: () => Storage = () => localStorage): KeyValueStore {
  return {
    get: (key) => area().getItem(key),
    set: (key, value) => area().setItem(key, value),
    remove: (key) => area().removeItem(key),
    keys: () => Object.keys(area()),
    // 别的窗口改了某个键（storage 事件只在其他窗口触发；key 为 null 表示被清空）。
    onExternalChange(fn): Unsubscribe {
      const on = (e: StorageEvent) => {
        if (e.storageArea === area()) fn(e.key, e.newValue);
      };
      window.addEventListener('storage', on);
      return () => window.removeEventListener('storage', on);
    },
  };
}

// 取 localStorage / sessionStorage 可能抛错（被禁用时），所以每次用到时才取：调用方照旧 try / catch。
export function createSessionKv(area: () => Storage = () => sessionStorage): SessionStore {
  return {
    get: (key) => area().getItem(key),
    set: (key, value) => area().setItem(key, value),
    remove: (key) => area().removeItem(key),
  };
}
