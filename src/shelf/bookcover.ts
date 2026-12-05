// 书的当前封面解析与变更广播（直接复用 getThumb 会话缓存，不另存或读盘）。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId } from '../types/model.ts';

export const COVER_RATIO = 1.42;
export const defaultKey = (id: BookId): string => id + ':cover',
  customKey = (id: BookId): string => id + ':custom';
export const coverKey = (b: Book): string => (b.customCover ? customKey(b.id) : defaultKey(b.id));
export const bookOfKey = (key: string): BookId | null => /^(.*):(cover|custom)$/.exec(key)?.[1] ?? null;
export const coverSig = (b: Book): string =>
  b.customCover
    ? 'c' + b.customCover.at
    : b.fp?.text
      ? 't'
      : b.fp?.thumb
        ? 'd' + (b.fp.pic ?? '') + '|' + (b.fp.src ?? '')
        : '';
export function install(ctx: Ctx): void {
  const getThumb = ctx.getThumb;
  const sigs = new Map<BookId, string>();
  async function load(b: Book): Promise<string | null> {
    const custom = b.customCover ? await getThumb(customKey(b.id)).catch(() => null) : null;
    if (custom) return custom.url;
    if (b.fp?.text) return null;
    return (await getThumb(defaultKey(b.id)).catch(() => null))?.url ?? null;
  }
  function bookCover(b: Book | null | undefined): Promise<string | null> {
    if (!b) return Promise.resolve(null);
    sigs.set(b.id, coverSig(b));
    return load(b);
  }
  // 封面变了：稍后（等书目记下新封面的签名）通知各处重取。
  const timers = new Map<BookId, ReturnType<typeof setTimeout>>();
  function changed(id: BookId): void {
    sigs.delete(id);
    if (timers.has(id)) return;
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        sigs.delete(id);
        const b = ctx.books.get(id);
        if (b) ctx.emit('cover', b);
      }),
    );
  }
  ctx.on('thumbs', (keys) => {
    for (const k of keys) {
      const id = bookOfKey(k);
      if (id) changed(id);
    }
  });
  ctx.on('synced', (b, keys) => {
    if (keys?.some((k) => k === 'customCover' || k === 'fp') && sigs.get(b.id) !== coverSig(b)) changed(b.id);
  });
  function paint(el: HTMLElement, b: Book): void {
    bookCover(b).then((url) => {
      if (el.dataset.coverBook !== b.id) return;
      el.classList.toggle('has-cover', !!url);
      if (url) el.style.setProperty('--cover', 'url("' + url + '")');
      else el.style.removeProperty('--cover');
    });
  }
  function coverBg(el: HTMLElement, b: Book | null | undefined): void {
    if (!b) return;
    el.dataset.coverBook = b.id;
    paint(el, b);
  }
  ctx.on('cover', (b) => {
    for (const el of document.querySelectorAll<HTMLElement>('[data-cover-book="' + CSS.escape(b.id) + '"]'))
      paint(el, b);
  });
  ctx.bookCover = bookCover;
  ctx.coverBg = coverBg;
  ctx.coverChanged = changed;
}
