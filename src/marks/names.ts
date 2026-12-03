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

// 书签的名称与位置文案（书签项的读屏说明、提示、搜索）。
// 名称存为完整字符串 bm.name（bm.page 才是它所在的页名）：媒体书签都有名称（应用内新增为「书签N」，.pbf 导入为 .pbf 里的原名，原名为空时为「书签N」，见 pbf.ts），
// 图片书签只有手动改过才有。named：用户手动改过的名称（不被 .pbf 覆盖）；pbfName：.pbf 里的原名（跟随 .pbf 改名时比较它）。
// N 接着同一个媒体文件里已有的最大序号；「书签」按创建时的界面语言。所在的文件名不进名称；格子的名称条只放一个主名（tile.ts）：改过名的（named）或 .pbf 原名的显示它，否则媒体书签显示文件名，默认名「书签N」不显示。
// 读取名称一律经 nameOf / ctx.marks.name，不各自直接读 bm.name。
extend({
  bmWord: ['Bookmark', '书签', 'しおり', '책갈피'],
  bmRename: ['Rename bookmark', '重命名书签', 'しおりの名前を変更', '책갈피 이름 바꾸기'],
});
const WORDS = languageList.map((l) => translate('bmWord', l));
// ---- 纯逻辑（tests/core/names.test.mjs）----
export const nameOf = (bm: { name?: unknown } | null | undefined): string =>
  typeof bm?.name === 'string' ? bm.name : '';
// 文件名去掉路径和扩展名。
export const pathStem = (file: string | null | undefined): string =>
  stem(
    String(file ?? '')
      .split('/')
      .pop() ?? '',
  );
// 书签所在媒体的 <文件名>：page 为它所在的页（已不存在时为 null 或 undefined，按书签记下的页名 pageName 推断）。
export const fileStem = (page: PageNames | null | undefined, pageName: string): string =>
  pathStem(page ? fileOf(page) : pageName);
// 「书签N」里的 N（任一语言的「书签」都算），不是这种格式为 0。
export function numberOf(name: unknown): number {
  if (typeof name !== 'string') return 0;
  for (const w of WORDS) if (name.startsWith(w) && /^\d+$/.test(name.slice(w.length))) return +name.slice(w.length);
  return 0;
}
// 同一个媒体文件里已有序号的最大值加一。
export const nextNumber = (marks: readonly (BookmarkNameLike | null | undefined)[], page: PageName): number =>
  marks.reduce(
    (n, m) => (m?.page === page && isMedia(m) ? Math.max(n, numberOf((m as BookmarkNameLike).name)) : n),
    0,
  ) + 1;
export const autoName = (word: string, n: number): string => word + n;
// 媒体书签的默认名称：有 .pbf 原名的为原名，否则按应用内规则编号（不算它自己）。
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
  // 新增媒体书签的名称：「书签N」。
  const fresh = (book: Book, pageName: PageName): string => autoName(word(), nextNumber(book.bookmarks, pageName));
  // 清空名称时恢复的默认名称（输入框的占位文字也用它）：媒体书签为自动名称，图片书签为「第 N 页」。
  function fallback(book: Book, bm: Bookmark): string {
    if (!isMedia(bm)) {
      const i = book.pages.findIndex((p) => p.name === bm.page);
      return i < 0 ? t('bmGone') : fmt('bmPage', { n: i + 1 });
    }
    if (!bm.named) return nameOf(bm);
    return defaultName(book.bookmarks, bm, word());
  }
  // 重命名：value 为空恢复默认（媒体书签恢复自动名称，图片书签恢复无名称）。没有变化返回 false。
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
  // 书签所在位置的说明（读屏、提示）：第 N 页，媒体另带所在的文件名（不含路径和扩展名）、时间点和名称。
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
