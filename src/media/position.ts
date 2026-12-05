import type { Book, Page, PageName, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState } from './types.ts';
import { clipOf, startIn } from '../core/timeline.ts';

export const POS_EVERY = 10000;
const POS_SAVE = 1000,
  POS_END = 5;

// 更新按页名索引的条目（patch 为 null 时删除）并顺带清理已不存在的页；无实质变更返回 null。
export function upsertByPage<T extends { page: PageName }>(
  list: readonly T[],
  names: ReadonlySet<PageName>,
  page: PageName,
  patch: Omit<T, 'page'> | null,
): T[] | null {
  const old = list.find((x) => x?.page === page),
    same = patch ? !!old && Object.keys(patch).every((k) => Reflect.get(old, k) === Reflect.get(patch, k)) : !old;
  if (same && list.every((x) => names.has(x?.page))) return null;
  const next = list.filter((x) => x?.page !== page && names.has(x?.page));
  if (patch) next.push({ page, ...patch } as T);
  return next;
}

export function install(ctx: Ctx, S: MediaState): void {
  const { api, times } = S;
  const savedPos = (book: Book | null | undefined, page: Page): Seconds => {
    const e = book?.mediaPos.find((x) => x?.page === page.name);
    return e && Number.isFinite(e.t) && e.t > 0 ? e.t : 0;
  };
  const resume = (book: Book | null | undefined, page: Page): Seconds =>
    startIn(clipOf(page), times.get(page) ?? savedPos(book, page));
  const rest = (page: Page, t: Seconds): void => void times.set(page, t);
  const forget = (page: Page): void => void times.delete(page);
  const dirtyBooks = new Set<Book>();
  let posTimer = 0;
  function remember(p: MediaPlayer, t: Seconds): void {
    const book = p.book,
      d = api.duration(p),
      c = clipOf(p.page, d),
      end = c && Number.isFinite(c.b) ? c.b : d,
      v = Number.isFinite(t) && t > (c?.a ?? 0) + 0.5 && !(end && end - t < POS_END) ? Math.round(t * 1000) / 1000 : 0;
    const next = upsertByPage(book.mediaPos, new Set(book.pages.map((x) => x.name)), p.page.name, v ? { t: v } : null);
    if (!next) return;
    book.mediaPos = next;
    dirtyBooks.add(book);
    clearTimeout(posTimer);
    posTimer = setTimeout(flushPos, POS_SAVE);
  }
  function flushPos() {
    clearTimeout(posTimer);
    posTimer = 0;
    for (const b of dirtyBooks) ctx.persist(b);
    dirtyBooks.clear();
  }
  window.addEventListener('pagehide', () => {
    for (const p of S.all()) if (p.state === 'ready') remember(p, p.el.currentTime);
    flushPos();
  });
  Object.assign(S, { savedPos, resume, rest, forget, remember });
}
