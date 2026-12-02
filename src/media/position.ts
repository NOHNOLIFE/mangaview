// 播放位置记忆：会话内存在 S.times（页对象 → 秒），持久化在书目记录的 book.mediaPos=[{page:页名,t:秒}]（按条目合并，见 merge.ts）。
// 读写位置都经这里：resume(书, 页) 取要从哪里播（会话内的，否则保存的），rest(页, 秒) 记下会话内的位置（还没挂上源的播放器挂上源后按它定位），
// forget(页) 清掉（播完）；remember 才是持久化（去抖）。
// 只在暂停、离开视窗、切书、关闭窗口时保存，播放中定时保存（player.ts 的 play 事件）；播到结尾清除。
// 播放位置：播放中至多每 POS_EVERY 毫秒记一次；记下后 POS_SAVE 毫秒内合并为一次写入。剩余不足 POS_END 秒视为播完，清除位置。
// 带时间范围的页（页记录上的 a / b，core/timeline.ts clipOf）：位置总在范围内：取位置时落在范围外的回到范围起点，起点之后不到 0.5 秒的不记，
// 「剩余」按范围的终点算。
import type { Book, Page, PageName, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState } from './types.ts';
import { clipOf, startIn } from '../core/timeline.ts';

export const POS_EVERY = 10000;
const POS_SAVE = 1000,
  POS_END = 5;

// 在按页名记的条目数组 [{page, ...}] 里更新一项（patch 为 null 时删除），同时清掉已不存在的页（names：书里全部页名的集合）。
// 返回新数组；没有任何变化（该项已是这个值、没有要清的）返回 null。书签之外按页名记的数据（播放位置、字幕选择）共用。
export function upsertByPage<T extends { page: PageName }>(
  list: readonly T[],
  names: ReadonlySet<PageName>,
  page: PageName,
  patch: Omit<T, 'page'> | null,
): T[] | null {
  const old = list.find((x) => x?.page === page),
    same = patch
      ? !!old &&
        Object.keys(patch).every(
          (k) => (old as unknown as Record<string, unknown>)[k] === (patch as unknown as Record<string, unknown>)[k],
        )
      : !old;
  if (same && list.every((x) => names.has(x?.page))) return null;
  const next = list.filter((x) => x?.page !== page && names.has(x?.page));
  if (patch) next.push({ page, ...patch } as unknown as T);
  return next;
}

export function install(ctx: Ctx, S: MediaState): void {
  const { api, times } = S;
  // ---- 播放位置记忆：随书目记录保存（book.mediaPos，进入备份），已移除的媒体的位置在下次保存时一并清掉。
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
