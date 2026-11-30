// 页面排序的数据部分（纯逻辑，不碰界面；reader/sort.mjs 调用，tests/core/sortplan.test.mjs 覆盖）：
// 这一次整理要用哪种排序、要不要重排、有没有页缺修改时间，以及把结果落到书的记录上。
// 排序规则本身（比较、乱序、是否需要重排）在 model.mjs。
import { byTime, sortedPages, folderSort, needsSort, sortMode } from './model.mjs';

// 有页还没读到修改时间（按时间排序要先读）。
export const missingTimes = (book) => book.pages.some((p) => !Number.isFinite(p.lastModified));

// def：默认排序 {mode, revision}；manual：用户在对话框里明确选的（乱序时即使已经是乱序也要重新打乱）。
// 返回 {override（本书自己的排序，没有为 null）, mode, reorder（是否重排页）, times（需要先读修改时间）}。
export function sortPlan(book, def, manual = false) {
  const override = folderSort(book),
    mode = override ?? def.mode;
  return {
    override,
    mode,
    reorder: mode !== 'shuffle' || manual || needsSort(book, def),
    times: byTime(mode) && missingTimes(book),
  };
}

// 把计划落到书上（重排页、记下排序与乱序的版本）；dir 是文件名排序用的目录信息（sources.mjs 的 dirOf）。
// 返回页序或排序是否变了（派发 'marks' 的依据）。
export function applySort(book, plan, def, dir) {
  const was = { mode: sortMode(book), pages: book.pages };
  if (plan.reorder) book.pages = sortedPages(book.pages, plan.mode, dir);
  if (!plan.override && plan.mode === 'shuffle') book.shuffleRevision = def.revision;
  else delete book.shuffleRevision;
  book.sortMode = plan.mode;
  return was.mode !== plan.mode || was.pages !== book.pages;
}
