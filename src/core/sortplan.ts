import type { Book, BookBase, DefaultSort, Ordered, Page, SortMode } from '../types/model.ts';
import { byTime, sortedPages, ownSort, needsSort, orderOf } from './model.ts';
import { isVirtual, MANUAL } from './virtual.ts';

export interface SortPlan {
  own: SortMode | null;
  mode: Ordered;
  reorder: boolean;
  times: boolean;
}

export const missingTimes = (book: Pick<BookBase, 'pages'>): boolean =>
  book.pages.some((p) => !Number.isFinite(p.lastModified));

// 虚拟书仅支持手动顺序，不跟随默认排序也不重排页；manual=true 时乱序也重新打乱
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

export function applySort(book: Book, plan: SortPlan, def: DefaultSort, dir?: (page: Page) => string): boolean {
  const was = { mode: orderOf(book), pages: book.pages };
  if (plan.reorder) (book as BookBase).pages = sortedPages(book.pages, plan.mode, dir);
  if (!plan.own && plan.mode === 'shuffle') book.shuffleRevision = def.revision;
  else delete book.shuffleRevision;
  (book as BookBase).ordered = plan.mode;
  return was.mode !== plan.mode || was.pages !== book.pages;
}
