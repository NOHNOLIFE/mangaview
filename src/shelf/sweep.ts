// 书架后台巡检共用的时间片调度与串行读盘队列。
import { idle } from '../core/async.ts';
const SLICE = 10,
  DELAY = 1000;
export interface Slicer {
  tick(): Promise<void>;
  rest(): void;
}
// ctx.disk.turn() 常立即返回，大书库须按 SLICE 时间片主动让出主线程；rest() 扣除异步读盘时间。
export const slicer = (): Slicer => {
  let at = performance.now();
  return {
    async tick() {
      if (performance.now() - at < SLICE) return;
      await idle(2000, 50);
      at = performance.now();
    },
    rest() {
      at = performance.now();
    },
  };
};
// 读盘串行：封面生成、媒体大小等读文件的后台工作排成一条链，不与阅读抢硬盘。
let chain: Promise<unknown> = Promise.resolve();
export const queue = <T>(fn: () => T | PromiseLike<T>): Promise<T | void> => {
  const next = chain.then(fn).catch(() => {});
  chain = next;
  return next;
};
const jobs = new Map<string, () => unknown>(),
  dirty = new Set<string>();
let timer = 0;
export const onSweep = (name: string, fn: () => unknown): Map<string, () => unknown> => jobs.set(name, fn);
export function wake(...names: string[]): void {
  for (const n of names) dirty.add(n);
  timer ||= setTimeout(() => {
    timer = 0;
    const todo = [...dirty];
    dirty.clear();
    for (const n of todo) jobs.get(n)?.();
  }, DELAY);
}
