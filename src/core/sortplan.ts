// 页面排序的数据部分（纯逻辑，不碰界面；reader/sort.ts 调用，tests/core/sortplan.test.mjs 覆盖）：
// 这一次整理要用哪种排序、要不要重排、有没有页缺修改时间，以及把结果落到书的记录上。
// 排序规则本身（比较、乱序、是否需要重排）在 model.ts。
// 虚拟书没有排序可用：sortPlan 对它不排也不读时间。
import type { Book, BookBase, DefaultSort, Ordered, Page, SortMode } from '../types/model.ts';
import { byTime, sortedPages, ownSort, needsSort, orderOf } from './model.ts';
import { isVirtual, MANUAL } from './virtual.ts';

export interface SortPlan {
  own: SortMode | null;
  mode: Ordered;
  reorder: boolean;
  times: boolean;
}

// 有页还没读到修改时间（按时间排序要先读）。
export const missingTimes = (book: Pick<BookBase, 'pages'>): boolean =>
  book.pages.some((p) => !Number.isFinite(p.lastModified));

// def：默认排序 {mode, revision}；manual：用户在对话框里明确选的（乱序时即使已经是乱序也要重新打乱）。
// 返回 {own（本书自己的排序 book.sort，没有为 null）, mode, reorder（是否重排页）, times（需要先读修改时间）}。
// 虚拟书只有手动顺序（virtual.ts）：不跟随默认排序，也不重排页。
export function sortPlan(book: Book, def: DefaultSort, manual = false): SortPlan {
  if (isVirtual(book)) return { own: null, mode: MANUAL, reorder: false, times: false };
  const own: SortMode | null = ownSort(book),
    mode: SortMode = own ?? def.mode;
  return {
    own,
    mode,
    reorder: mode !== 'shuffle' || manual || needsSort(book, def),
    times: byTime(mode) && missingTimes(book),
  };
}

// 把计划落到书上（重排页、记下页表实际的排序 book.ordered 与乱序的版本）；dir 是文件名排序用的目录信息（sources.ts 的 dirOf）。
// 返回页序或排序是否变了（派发 'marks' 的依据）。
export function applySort(book: Book, plan: SortPlan, def: DefaultSort, dir?: (page: Page) => string): boolean {
  const was = { mode: orderOf(book), pages: book.pages };
  if (plan.reorder) (book as BookBase).pages = sortedPages(book.pages, plan.mode, dir);
  if (!plan.own && plan.mode === 'shuffle') book.shuffleRevision = def.revision;
  else delete book.shuffleRevision;
  (book as BookBase).ordered = plan.mode;
  return was.mode !== plan.mode || was.pages !== book.pages;
}
