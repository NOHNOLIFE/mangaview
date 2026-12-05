import { withTimeout } from '../core/async.ts';

export interface OpenMediaOptions {
  el?: HTMLMediaElement | null;
  preload?: 'none' | 'metadata' | 'auto' | '';
  ms?: number;
  signal?: AbortSignal;
  event?: string;
}
/** 刻意仅声明结构形状（等价于 MediaResource），避免 ui 层依赖 provider 契约。 */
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
