/** 超时以 TimeoutError 拒绝；原异步操作不会被取消，仅不再等待。 */
export function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<Awaited<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, no) => {
      timer = setTimeout(() => no(new DOMException('', 'TimeoutError')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
export const idle = (timeout = 1500, fallback = 60): Promise<void> =>
  new Promise<void>((ok) =>
    (globalThis as { requestIdleCallback?: typeof requestIdleCallback }).requestIdleCallback
      ? requestIdleCallback(() => ok(), { timeout })
      : setTimeout(ok, fallback),
  );
