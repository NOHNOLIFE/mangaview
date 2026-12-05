import type { Book, Bookmark, PageName } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { PageNames } from '../core/model.ts';
import type { MarkItem } from './types.ts';
import type { MarksShared } from './bookmarks.ts';
import { extend, languageList, translate } from '../core/lang.ts';
import { clock, fileOf, stem } from '../core/model.ts';
import { isMedia } from './list.ts';

export interface BookmarkNameLike {
  page?: PageName;
  t?: unknown;
  f?: unknown;
  name?: unknown;
  pbfName?: unknown;
}

extend({
  bmWord: ['Bookmark', '书签', 'しおり', '책갈피'],
  bmRename: ['Rename bookmark', '重命名书签', 'しおりの名前を変更', '책갈피 이름 바꾸기'],
});
const WORDS = languageList.map((l) => translate('bmWord', l));
export const nameOf = (bm: { name?: unknown } | null | undefined): string =>
  typeof bm?.name === 'string' ? bm.name : '';
export const pathStem = (file: string | null | undefined): string =>
  stem(
    String(file ?? '')
      .split('/')
      .pop() ?? '',
  );
export const fileStem = (page: PageNames | null | undefined, pageName: string): string =>
  pathStem(page ? fileOf(page) : pageName);
// 匹配任一界面语言下的「书签N」编号
export function numberOf(name: unknown): number {
  if (typeof name !== 'string') return 0;
  for (const w of WORDS) if (name.startsWith(w) && /^\d+$/.test(name.slice(w.length))) return +name.slice(w.length);
  return 0;
}
export const nextNumber = (marks: readonly (BookmarkNameLike | null | undefined)[], page: PageName): number =>
  marks.reduce(
    (n, m) => (m?.page === page && isMedia(m) ? Math.max(n, numberOf((m as BookmarkNameLike).name)) : n),
    0,
  ) + 1;
export const autoName = (word: string, n: number): string => word + n;
// 重新编号时排除自身
export function defaultName(
  marks: readonly (BookmarkNameLike | null | undefined)[],
  bm: BookmarkNameLike,
  word: string,
): string {
  if (typeof bm.pbfName === 'string' && bm.pbfName) return bm.pbfName;
  return autoName(
    word,
    nextNumber(
      marks.filter((m) => m !== bm),
      bm.page ?? '',
    ),
  );
}

export function install(ctx: Ctx, S: MarksShared): void {
  const { t, fmt } = ctx;
  const word = (): string => t('bmWord');
  const fresh = (book: Book, pageName: PageName): string => autoName(word(), nextNumber(book.bookmarks, pageName));
  function fallback(book: Book, bm: Bookmark): string {
    if (!isMedia(bm)) {
      const i = book.pages.findIndex((p) => p.name === bm.page);
      return i < 0 ? t('bmGone') : fmt('bmPage', { n: i + 1 });
    }
    if (!bm.named) return nameOf(bm);
    return defaultName(book.bookmarks, bm, word());
  }
  async function rename(book: Book, bm: Bookmark, value: string | null | undefined): Promise<boolean> {
    const v = String(value ?? '').trim();
    if (v) {
      if (v === nameOf(bm)) return false;
      bm.name = v;
      bm.named = true;
    } else if (!bm.named) return false;
    else if (isMedia(bm)) {
      bm.name = defaultName(book.bookmarks, bm, word());
      delete bm.named;
    } else {
      delete bm.name;
      delete bm.named;
    }
    await ctx.persist(book);
    S.changed(book);
    return true;
  }
  function where(book: Book, x: MarkItem): string {
    const m = x.bm,
      i = x.i,
      n = nameOf(m),
      media = isMedia(m) ? ' · ' + fileStem(book.pages[i], m.page) : '';
    if (i < 0) return t('bmGone') + media + (n ? ' · ' + n : '');
    return fmt('bmPage', { n: i + 1 }) + (isMedia(m) ? media + ' · ' + clock(m.t) : '') + (n ? ' · ' + n : '');
  }
  Object.assign(S, {
    where,
    name: (_book, bm) => nameOf(bm),
    fresh,
    fallback,
    rename,
  } satisfies Partial<MarksShared>);
}
