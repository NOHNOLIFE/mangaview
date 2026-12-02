// @ts-nocheck
// 隐藏的媒体元素的共用底层（读时长 durations.ts、悬停预览取帧 peek.ts 用）：不在文档里的静音元素，限时、可取消，读完即释放源与对象 URL。
// - until(元素, 事件, 毫秒, signal)：等元素上的事件；超时为 TimeoutError，元素报错为 EncodingError，signal 中止为 AbortError。
// - limit(promise, 毫秒, signal)：给任一 promise 加限时与取消（错误类型同上）。
// - openMedia(文件, 类型, {el?, preload?, ms, signal?, event?}) → {el, duration, close()}：对象 URL 挂到元素上，等 event（默认 loadedmetadata）；
//   duration 是读到的时长（秒，取到毫秒；不是有限正数为 null）；close() 幂等地卸载源并 revoke，打开失败时已自行关闭。
//   el 省略时新建；传入时复用那个元素（悬停预览跨多次定位复用一个元素）。
import { withTimeout } from '../core/async.ts';

export function until(el, type, ms, signal) {
  return new Promise((ok, no) => {
    const done = (f) => (x) => {
      clearTimeout(tm);
      el.removeEventListener(type, yes);
      el.removeEventListener('error', bad);
      signal?.removeEventListener('abort', stop);
      f(x);
    };
    const yes = done(ok),
      bad = done(() => no(new DOMException('', 'EncodingError'))),
      stop = done(() => no(new DOMException('', 'AbortError'))),
      tm = setTimeout(
        done(() => no(new DOMException('', 'TimeoutError'))),
        ms,
      );
    el.addEventListener(type, yes, { once: true });
    el.addEventListener('error', bad, { once: true });
    signal?.addEventListener('abort', stop, { once: true });
  });
}

export function limit(promise, ms, signal) {
  const stop =
    signal &&
    new Promise((_, no) =>
      signal.addEventListener('abort', () => no(new DOMException('', 'AbortError')), { once: true }),
    );
  return withTimeout(stop ? Promise.race([promise, stop]) : promise, ms);
}

export async function openMedia(
  file,
  kind,
  { el = null, preload = 'metadata', ms, signal, event = 'loadedmetadata' } = {},
) {
  el ??= document.createElement(kind === 'audio' ? 'audio' : 'video');
  Object.assign(el, { muted: true, preload, disableRemotePlayback: true });
  if (el.localName === 'video') el.playsInline = true;
  const url = URL.createObjectURL(file);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
  };
  try {
    const ready = until(el, event, ms, signal);
    el.src = url;
    await ready;
  } catch (e) {
    close();
    throw e;
  }
  const d = el.duration;
  return { el, duration: Number.isFinite(d) && d > 0 ? Math.round(d * 1000) / 1000 : null, close };
}
