// 异步小工具（纯逻辑，Node 里也能加载）：限时与等空闲。读文件、解码、等媒体事件的限时都用 withTimeout，后台任务让位用 idle，不各写一份。
// withTimeout(promise, ms)：ms 毫秒内没有结果就以 TimeoutError（DOMException）拒绝；原来的操作不会被取消，只是不再等它。
export function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<Awaited<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, no) => {
      timer = setTimeout(() => no(new DOMException('', 'TimeoutError')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
// idle(timeout, fallback)：等到浏览器空闲（至多 timeout 毫秒）；没有 requestIdleCallback 的环境等 fallback 毫秒。
export const idle = (timeout = 1500, fallback = 60): Promise<void> =>
  new Promise<void>((ok) =>
    (globalThis as { requestIdleCallback?: typeof requestIdleCallback }).requestIdleCallback
      ? requestIdleCallback(() => ok(), { timeout })
      : setTimeout(ok, fallback),
  );
