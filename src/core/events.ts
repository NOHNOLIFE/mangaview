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
