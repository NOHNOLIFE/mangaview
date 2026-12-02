// 书架的后台逐本检查（封面与指纹、含视频的书的封面画面、媒体文件的大小）共用的调度与读盘队列。
// 时间片：连续占用主线程约 SLICE 毫秒就让出、空闲时继续（ctx.disk.turn() 常立即返回，不让出的话上万本书的一轮检查会在一个任务里跑完）。
// 触发：books / marks 等事件只登记「该跑哪几项」（wake），约 DELAY 毫秒内的多次变化合并成一轮；各项自己保证同一时间只有一轮在跑。
import { idle } from '../core/async.ts';
const SLICE = 10,
  DELAY = 1000;
export interface Slicer {
  tick(): Promise<void>;
  rest(): void;
}
// 每个扫描一个；tick() 在本片用满时等到空闲再继续，rest() 在等过真正的异步操作（读盘）之后重新计时。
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
