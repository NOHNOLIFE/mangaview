// 模块间的事件：ctx.on 往 listeners 里登记，emit 派发（单个处理函数出错只记警告，不影响其他）。
import type { AppEvents, EventHandler, EventName } from '../types/events.ts';

export type ListenerMap = { [K in EventName]?: EventHandler<K>[] };
export const listeners: ListenerMap = {};
export function emit<K extends EventName>(type: K, ...args: AppEvents[K]): void {
  for (const fn of (listeners[type] as EventHandler<K>[] | undefined) || [])
    try {
      fn(...args);
    } catch (e) {
      console.warn(e);
    }
}
