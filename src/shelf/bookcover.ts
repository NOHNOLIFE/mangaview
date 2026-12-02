// 书的当前封面（供音频的缩略图、音频书签、音频播放面板作背景）：ctx.bookCover(book) → Promise<图片地址|null>。
// 自定义封面（cover.ts）优先，否则是默认封面（covercache.ts 生成）；全书只有音频、用文字封面时为 null。
// 不另读盘、不另存：直接取书架已有的封面缩略图（getThumb 带会话缓存）。地址每次经 getThumb 取、不在这里缓存（getThumb 的缓存有上限，
// 被淘汰的地址会失效）；这里只记各书封面的签名，封面变了（设置 / 重置、默认封面重新生成、别的窗口换了封面）时派发
// ctx.emit('cover', book)，已显示的背景随之更新。
// ctx.coverBg(el, book)：把封面设为元素的背景（CSS 变量 --cover 与 .has-cover），并在封面变化时自动更新。
// 封面的缩略图键、显示签名与卡片的高宽比在这里统一定义（covercache / cover / restore 与卡片都引用）：
// 写入封面缩略图的地方（covercache.ts 生成默认封面、cover.ts 设置自定义封面）写完后显式调 ctx.coverChanged(书 id)。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId } from '../types/model.ts';

interface CachedThumb {
  url: string;
  w: number;
  h: number;
}

export const COVER_RATIO = 1.42; // 卡片默认的高 : 宽
export const defaultKey = (id: BookId): string => id + ':cover',
  customKey = (id: BookId): string => id + ':custom';
// 卡片显示的那份封面：有自定义封面用自定义的。
export const coverKey = (b: Book): string => (b.customCover ? customKey(b.id) : defaultKey(b.id));
// 封面缩略图键 → 书 id；别的键为 null。
export const bookOfKey = (key: string): BookId | null => /^(.*):(cover|custom)$/.exec(key)?.[1] ?? null;
// 封面签名：显示的是哪幅画（自定义封面的设置时间、文字封面、默认封面取自哪页哪个画面来源），变了就要重取。
export const coverSig = (b: Book): string =>
  b.customCover
    ? 'c' + b.customCover.at
    : b.fp?.text
      ? 't'
      : b.fp?.thumb
        ? 'd' + (b.fp.pic ?? '') + '|' + (b.fp.src ?? '')
        : '';
export function install(ctx: Ctx): void {
  const getThumb = ctx.getThumb as unknown as (key: string) => Promise<CachedThumb | null>;
  const sigs = new Map<BookId, string>(); // 书 id → 最近一次取封面时的签名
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
  // 别的窗口换了封面缩略图：本窗口也通知各处重取。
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
