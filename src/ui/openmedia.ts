// 隐藏的媒体元素的共用底层（读时长 durations.ts、悬停预览取帧 peek.ts 用）：不在文档里的静音元素，限时、可取消，读完即释放源与对象 URL。
// - until(元素, 事件, 毫秒, signal)：等元素上的事件；超时为 TimeoutError，元素报错为 EncodingError，signal 中止为 AbortError。
// - limit(promise, 毫秒, signal)：给任一 promise 加限时与取消（错误类型同上）。
// - openMedia(文件, 类型, {el?, preload?, ms, signal?, event?}) → {el, duration, close()}：对象 URL 挂到元素上，等 event（默认 loadedmetadata）；
//   duration 是读到的时长（秒，取到毫秒；不是有限正数为 null）；close() 幂等地卸载源并 revoke，打开失败时已自行关闭。
//   文件可以是 Blob（这里创建并撤销对象 URL），或 MediaUrlSource（ResourceResolver.openMedia 的 MediaResource：url() 取地址，close() 时 release()；ui 不依赖 provider 契约，所以只声明形状）。
//   el 省略时新建；传入时复用那个元素（悬停预览跨多次定位复用一个元素）。
import { withTimeout } from '../core/async.ts';

export interface OpenMediaOptions {
  el?: HTMLMediaElement | null;
  preload?: 'none' | 'metadata' | 'auto' | '';
  ms?: number;
  signal?: AbortSignal;
  event?: string;
}
/** 结构上等同 MediaResource 的最小形状：url() 幂等地取得可播放的地址，release() 撤销它。 */
export interface MediaUrlSource {
  url(): string;
  release(): void;
}
export interface OpenMediaHandle {
  el: HTMLMediaElement;
  duration: number | null;
  close(): void;
}

export function until(el: EventTarget, type: string, ms?: number, signal?: AbortSignal): Promise<Event> {
  return new Promise((ok, no) => {
    let tm = 0;
    const done =
      (f: (x: Event) => void) =>
      (x?: Event): void => {
        clearTimeout(tm);
        el.removeEventListener(type, yes);
        el.removeEventListener('error', bad);
        signal?.removeEventListener('abort', stop);
        f(x as Event);
      };
    const yes: EventListener = done(ok),
      bad: EventListener = done(() => no(new DOMException('', 'EncodingError'))),
      stop: EventListener = done(() => no(new DOMException('', 'AbortError')));
    tm = setTimeout(
      done(() => no(new DOMException('', 'TimeoutError'))),
      ms,
    );
    el.addEventListener(type, yes, { once: true });
    el.addEventListener('error', bad, { once: true });
    signal?.addEventListener('abort', stop, { once: true });
  });
}

export function limit<T>(promise: PromiseLike<T>, ms: number, signal?: AbortSignal): Promise<Awaited<T>> {
  const stop =
    signal &&
    new Promise<never>((_, no) =>
      signal.addEventListener('abort', () => no(new DOMException('', 'AbortError')), { once: true }),
    );
  return withTimeout(stop ? Promise.race([promise, stop]) : promise, ms);
}

export async function openMedia(
  file: Blob | MediaUrlSource,
  kind: string,
  { el = null, preload = 'metadata', ms, signal, event = 'loadedmetadata' }: OpenMediaOptions = {},
): Promise<OpenMediaHandle> {
  const media: HTMLMediaElement = el ?? document.createElement(kind === 'audio' ? 'audio' : 'video');
  Object.assign(media, { muted: true, preload, disableRemotePlayback: true });
  if (media.localName === 'video') (media as HTMLVideoElement).playsInline = true;
  const url = 'url' in file ? file.url() : URL.createObjectURL(file);
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    media.removeAttribute('src');
    media.load();
    if ('release' in file) file.release();
    else URL.revokeObjectURL(url);
  };
  try {
    const ready = until(media, event, ms, signal);
    media.src = url;
    await ready;
  } catch (e) {
    close();
    throw e;
  }
  const d = media.duration;
  return { el: media, duration: Number.isFinite(d) && d > 0 ? Math.round(d * 1000) / 1000 : null, close };
}
