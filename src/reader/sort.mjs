// 页面排序：按书自己的排序或全局默认排序重排页面（arrange），工具栏「排序」的选择对话框。
// 对话框的选项（跟随默认排序、文件名正序 / 反序、修改时间正序 / 反序、打乱顺序）由 ui/sortmenu.mjs 的 sortItem 建出（图标 + 短描述，
// 与书架、播放列表的整理顺序同一组件），当前的排序按下（aria-pressed）；它是持续生效的排序（书的 sortMode），不是一次性的整理。
// 页序或排序变了即派发 'marks'（书签的更新途径）：图片区段只在文件名正序下生效（marks/list.mjs 的 sectionable），区段覆盖的页也随页序变化，
// 折叠、缩略图上的标记、书签列表据此重算。当前书切到别的排序（本书的排序或默认排序导致）时提示图片区段在这里无法使用（marks/bookmarks.mjs 的 secSorted），
// 切回文件名正序不提示。对话框里文件名正序以外的选项右侧带限制图标（「跟随默认排序」看默认排序是不是文件名正序），底部一行小字说明。
import { byTime, sortedPages, folderSort, needsSort, sortMode } from '../core/model.mjs';
import { emit } from '../core/events.mjs';
import { readMissingTimes, dirOf } from '../core/sources.mjs';
import { t, fmt } from '../core/locale.mjs';
import { extend } from '../core/lang.mjs';
import { get, put, prefs } from '../core/prefs.mjs';
import { books, persist } from '../core/books.mjs';
import { $, notice, safe } from '../ui/dom.mjs';
import { current, here, reloadView, savePos } from './session.mjs';
import { sortItem } from '../ui/sortmenu.mjs';
extend({
  secSortLimit: [
    'Image section bookmarks and image section folding are unavailable in this order',
    '此排序下图片的区段书签与图片区段折叠不可用',
    'この並び順では画像の区間しおりと画像区間の折りたたみは使えません',
    '이 정렬에서는 이미지 구간 책갈피와 이미지 구간 접기를 사용할 수 없습니다',
  ],
  secSortNote: [
    'Image section bookmarks and image section folding only work when sorted by “Filename · ascending”.',
    '图片的区段书签与图片区段折叠只在「文件名 · 正序」下可用。',
    '画像の区間しおりと画像区間の折りたたみは「ファイル名 · 昇順」でのみ使えます。',
    '이미지 구간 책갈피와 이미지 구간 접기는 「파일명 · 오름차순」에서만 사용할 수 있습니다.',
  ],
});
const MODES = ['nameAsc', 'nameDesc', 'timeAsc', 'timeDesc', 'shuffle'];
export let defaultSort;
export const sortRequests = new WeakMap();
export async function arrange(book, manual = false, anchor) {
  const override = folderSort(book),
    mode = override ?? defaultSort.mode;
  const reorder = mode !== 'shuffle' || manual || needsSort(book, defaultSort);
  book.sortOverride = override;
  const request = Symbol();
  sortRequests.set(book, request);
  const active = () =>
    sortRequests.get(book) === request && books.has(book.id) && mode === (folderSort(book) ?? defaultSort.mode);
  if (byTime(mode) && book.pages.some((p) => !Number.isFinite(p.lastModified))) {
    if (book === current) {
      if (!manual) reloadView(anchor); // 导入已改变页表，不能让旧视图一直等待读盘。
      notice('readingTimes');
    }
    await persist(book); // 即使读盘未完成就关闭，也能在下次打开时按已选规则继续。
    await readMissingTimes(book, active);
    if (!active()) return;
    anchor = undefined; // 等待读盘期间，读者可能已经滚到了别处。
    if (book === current && book.pages.some((p) => !Number.isFinite(p.lastModified))) notice('unknownTimes');
    else if ($('notice').textContent === t('readingTimes')) $('notice').textContent = '';
  }
  if (book === current && anchor === undefined) anchor = here();
  const was = { mode: sortMode(book), pages: book.pages };
  if (reorder) book.pages = sortedPages(book.pages, mode, dirOf(book));
  if (!override && mode === 'shuffle') book.shuffleRevision = defaultSort.revision;
  else delete book.shuffleRevision;
  book.sortMode = mode;
  delete book.random;
  if (book === current) {
    reloadView(anchor);
    savePos();
  }
  if (was.mode !== mode || was.pages !== book.pages) emit('marks', book);
  if (book === current && was.mode !== mode && mode !== 'nameAsc' && $('notice').textContent !== t('unknownTimes'))
    notice(null, fmt('secSorted', { sort: t(mode) }));
  await persist(book);
}
export const sortOptions = $('sortOptions'),
  sortScope = $('sortScope');
export function showSortChoices() {
  const global = sortScope.value === 'global';
  const selected = global ? defaultSort.mode : (folderSort(current) ?? 'default');
  const def = sortOptions.querySelector('[data-mode="default"]');
  def.hidden = global;
  def.querySelector('.sort-limit').hidden = defaultSort.mode === 'nameAsc';
  $('defaultSortName').textContent = t(defaultSort.mode);
  for (const btn of sortOptions.querySelectorAll('[data-mode]'))
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === selected));
  for (const btn of sortOptions.querySelectorAll('[data-scope]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.scope === sortScope.value));
    btn.disabled = sortScope.querySelector(`[value="${btn.dataset.scope}"]`).disabled;
  }
}
export function install() {
  $('sortList').replaceChildren(
    sortItem('default', 'followSort', { sub: { id: 'defaultSortName' }, check: true, limit: 'secSortLimit' }),
    ...MODES.map((m) => sortItem(m, m, { check: true, limit: m === 'nameAsc' ? null : 'secSortLimit' })),
  );
  const note = document.createElement('p');
  note.className = 'sort-note';
  note.dataset.t = 'secSortNote';
  note.textContent = t('secSortNote');
  $('sortList').after(note);
  for (const b of $('sortList').children) b.dataset.mode = b.dataset.sort;
  prefs.sync('defaultSort', (value) => {
    if (!value?.mode) return;
    defaultSort = value;
    if (sortOptions.open) showSortChoices();
    if (current && folderSort(current) === null && needsSort(current, defaultSort)) safe(arrange)(current);
  });
  defaultSort = get('defaultSort', { mode: 'nameAsc', revision: 0 });
  sortScope.onchange = showSortChoices;
  sortOptions.onclick = safe(async (e) => {
    const scope = e.target.closest('[data-scope]');
    if (scope) {
      sortScope.value = scope.dataset.scope;
      showSortChoices();
      return;
    }
    const choice = e.target.closest('[data-mode]');
    if (!choice) return;
    const mode = choice.dataset.mode;
    sortOptions.close();
    if (sortScope.value === 'global') {
      if (mode === defaultSort.mode && mode !== 'shuffle') return;
      defaultSort = { mode, revision: crypto.randomUUID() };
      put('defaultSort', defaultSort);
      // 未打开的书在选中时再应用默认值，不为了修改偏好遍历硬盘。
      if (current && folderSort(current) === null) await arrange(current);
    } else if (current) {
      current.sortOverride = mode === 'default' ? null : mode;
      await arrange(current, mode !== 'default');
    }
  });
}
