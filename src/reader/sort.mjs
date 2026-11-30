// 页面排序：按书自己的排序或全局默认排序重排页面（arrange），工具栏「排序」的选择对话框。
// 对话框的选项（跟随默认排序、文件名正序 / 反序、修改时间正序 / 反序、打乱顺序）由 ui/sortmenu.mjs 的 sortItem 建出（图标 + 短描述，
// 与书架、播放列表的整理顺序同一组件），当前的排序按下（aria-pressed）；它是持续生效的排序（书的 sortMode），不是一次性的整理。
// 页序或排序变了即派发 'marks'（书签的更新途径）：图片区段只在文件名正序下生效（marks/list.mjs 的 sectionable），区段覆盖的页也随页序变化，
// 折叠、缩略图上的标记、书签列表据此重算。当前书切到别的排序（本书的排序或默认排序导致）时提示图片区段在这里无法使用（marks/bookmarks.mjs 的 secSorted），
// 切回文件名正序不提示。对话框里文件名正序以外的选项右侧带限制图标（「跟随默认排序」看默认排序是不是文件名正序），底部一行小字说明。
import { folderSort, needsSort, sortMode } from '../core/model.mjs';
import { sortPlan, applySort, missingTimes } from '../core/sortplan.mjs';
import { emit } from '../core/events.mjs';
import { readMissingTimes, dirOf } from '../core/sources.mjs';
import { t, fmt } from '../core/locale.mjs';
import { extend } from '../core/lang.mjs';
import { get, put, prefs } from '../core/prefs.mjs';
import { books, persist } from '../core/books.mjs';
import { $, safe, say, sayKey } from '../ui/dom.mjs';
import { current, here, reloadView, savePos } from './session.mjs';
import { sortItem } from '../ui/sortmenu.mjs';
import { modal } from '../ui/dialog.mjs';
extend({
  secSortLimit: [
    'Image section bookmarks and image fold mode are unavailable in this order',
    '此排序下图片的区段书签与图片折叠模式不可用',
    'この並び順では画像の区間しおりと画像の折りたたみモードは使えません',
    '이 정렬에서는 이미지 구간 책갈피와 이미지 접기 모드를 사용할 수 없습니다',
  ],
  secSortNote: [
    'Image section bookmarks and image fold mode only work when sorted by “Filename · ascending”.',
    '图片的区段书签与图片折叠模式只在「文件名 · 正序」下可用。',
    '画像の区間しおりと画像の折りたたみモードは「ファイル名 · 昇順」でのみ使えます。',
    '이미지 구간 책갈피와 이미지 접기 모드는 「파일명 · 오름차순」에서만 사용할 수 있습니다.',
  ],
});
const MODES = ['nameAsc', 'nameDesc', 'timeAsc', 'timeDesc', 'shuffle'];
export let defaultSort;
export const sortRequests = new WeakMap();
export async function arrange(book, manual = false, anchor) {
  const plan = sortPlan(book, defaultSort, manual),
    { mode } = plan;
  book.sortOverride = plan.override;
  const request = Symbol();
  sortRequests.set(book, request);
  const active = () =>
    sortRequests.get(book) === request && books.has(book.id) && mode === (folderSort(book) ?? defaultSort.mode);
  if (plan.times) {
    if (book === current) {
      if (!manual) reloadView(anchor); // 导入已改变页表，不能让旧视图一直等待读盘。
      sayKey('readingTimes');
    }
    await persist(book); // 即使读盘未完成就关闭，也能在下次打开时按已选规则继续。
    await readMissingTimes(book, active);
    if (!active()) return;
    anchor = undefined; // 等待读盘期间，读者可能已经滚到了别处。
    if (book === current && missingTimes(book)) sayKey('unknownTimes');
    else if ($('notice').textContent === t('readingTimes')) $('notice').textContent = '';
  }
  if (book === current && anchor === undefined) anchor = here();
  const was = sortMode(book),
    changed = applySort(book, plan, defaultSort, dirOf(book));
  if (book === current) {
    reloadView(anchor);
    savePos();
  }
  if (changed) emit('marks', book);
  if (book === current && was !== mode && mode !== 'nameAsc' && $('notice').textContent !== t('unknownTimes'))
    say(fmt('secSorted', { sort: t(mode) }));
  await persist(book);
}
export const sortOptions = modal({
  id: 'sortOptions',
  titleId: 'sortTitle',
  titleKey: 'sort',
  html: `<div class="segmented" role="group" data-aria="sortScope"><button type="button" data-scope="folder" data-t="folderSort"></button><button type="button" data-scope="global" data-t="globalSort"></button></div><div class="options" id="sortList"></div>`,
});
let scope = 'folder'; // 对话框里改的是哪一个：'folder' 当前这本书，'global' 默认排序（没有当前书时只能是 'global'）
export function showSortChoices() {
  const global = scope === 'global';
  const selected = global ? defaultSort.mode : (folderSort(current) ?? 'default');
  const def = sortOptions.querySelector('[data-mode="default"]');
  def.hidden = global;
  def.querySelector('.sort-limit').hidden = defaultSort.mode === 'nameAsc';
  $('defaultSortName').textContent = t(defaultSort.mode);
  for (const btn of sortOptions.querySelectorAll('[data-mode]'))
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === selected));
  for (const btn of sortOptions.querySelectorAll('[data-scope]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.scope === scope));
    btn.disabled = btn.dataset.scope === 'folder' && !current;
  }
}
export function openSort() {
  scope = current ? 'folder' : 'global';
  showSortChoices();
  sortOptions.showModal();
  sortOptions.querySelector('.options [aria-pressed=true]').focus();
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
  prefs.sync(
    'defaultSort',
    (value) => {
      if (!value?.mode) return;
      defaultSort = value;
      if (sortOptions.open) showSortChoices();
      if (current && folderSort(current) === null && needsSort(current, defaultSort)) safe(arrange)(current);
    },
    { mode: 'nameAsc', revision: 0 },
  );
  defaultSort = get('defaultSort');
  sortOptions.onclick = safe(async (e) => {
    const picked = e.target.closest('[data-scope]');
    if (picked) {
      scope = picked.dataset.scope;
      showSortChoices();
      return;
    }
    const choice = e.target.closest('[data-mode]');
    if (!choice) return;
    const mode = choice.dataset.mode;
    sortOptions.close();
    if (scope === 'global') {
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
