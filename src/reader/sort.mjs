// 页面排序：按书自己的排序或全局默认排序重排页面（arrange），工具栏「排序」的选择对话框。
// 对话框的选项（跟随默认排序、文件名正序 / 反序、修改时间正序 / 反序、打乱顺序）由 ui/sortmenu.mjs 的 sortItem 建出（图标 + 短描述，
// 与书架、播放列表的整理顺序同一组件），当前的排序按下（aria-pressed）；它是持续生效的排序（书的 sort），不是一次性的整理。
// 页序或排序变了即派发 'marks'（书签的更新途径）：图片区段只在文件名正序下生效（marks/list.mjs 的 sectionable），区段覆盖的页也随页序变化，
// 折叠、缩略图上的标记、书签列表据此重算。当前书切到别的排序（本书的排序或默认排序导致）时提示图片区段在这里无法使用（marks/bookmarks.mjs 的 secSorted），
// 切回文件名正序不提示。对话框里文件名正序以外的选项右侧带限制图标（「跟随默认排序」看默认排序是不是文件名正序），底部一行小字说明。
// 图片折叠模式开着时（偏好 sectionsImage）折叠与排序互斥：文件名正序以外的选项（「本书」「默认排序」两个范围都算，「跟随默认排序」在默认排序不是文件名正序时也算）
// aria-disabled + 变暗，悬停提示与点击的通知是同一句原因（sortFoldOnly），不切换，底部说明也写这一句；影音折叠模式不限制排序（媒体区段按文件内时间）。
import { ownSort, needsSort, orderOf } from '../core/model.mjs';
import { sortPlan, applySort, missingTimes } from '../core/sortplan.mjs';
import { emit } from '../core/events.mjs';
import { readMissingTimes, dirOf } from '../core/sources.mjs';
import { t } from '../core/locale.mjs';
import { extend } from '../core/lang.mjs';
import { get, put, prefs } from '../core/prefs.mjs';
import { books, persist } from '../core/books.mjs';
import { $, safe, say, sayKey } from '../ui/dom.mjs';
import { current, here, reloadView, savePos } from './session.mjs';
import { sortItem } from '../ui/sortmenu.mjs';
import { modal } from '../ui/dialog.mjs';
extend({
  secSortLimit: [
    'Unavailable in this order',
    '此排序下不可用',
    'この並び順では使えません',
    '이 정렬에서는 사용할 수 없습니다',
  ],
  // 图片折叠模式开着时，文件名正序以外的排序不可用（图片区段只在文件名正序下生效，别的排序下图片会全部被折叠）。
  sortFoldOnly: [
    'Image fold mode only works with “Filename · ascending”. Exit image fold mode first',
    '图片折叠模式下只能按文件名正序，请先退出图片折叠模式',
    '画像の折りたたみモード中は「ファイル名 · 昇順」のみです。先に画像の折りたたみモードを終了してください',
    '이미지 접기 모드에서는 「파일명 · 오름차순」만 사용할 수 있습니다. 먼저 이미지 접기 모드를 끝내세요',
  ],
  followSort: ['Use default', '跟随默认排序', '既定順を使う', '기본 정렬 따르기'],
  readingTimes: ['Reading modification times…', '正在读取文件修改时间…', '更新日時を取得中…', '수정 시간을 읽는 중…'],
  unknownTimes: [
    'Files with unavailable timestamps are listed last.',
    '无法读取修改时间的文件已排在最后。',
    '更新日時を取得できないファイルは末尾に表示します。',
    '수정 시간을 알 수 없는 파일은 마지막에 표시합니다.',
  ],
});
const MODES = ['nameAsc', 'nameDesc', 'timeAsc', 'timeDesc', 'shuffle'];
export let defaultSort;
export const sortRequests = new WeakMap();
export async function arrange(book, manual = false, anchor) {
  const plan = sortPlan(book, defaultSort, manual),
    { mode } = plan;
  book.sort = plan.own;
  const request = Symbol();
  sortRequests.set(book, request);
  const active = () =>
    sortRequests.get(book) === request && books.has(book.id) && mode === (ownSort(book) ?? defaultSort.mode);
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
  const was = orderOf(book),
    changed = applySort(book, plan, defaultSort, dirOf(book));
  if (book === current) {
    reloadView(anchor);
    savePos();
  }
  if (changed) emit('marks', book);
  if (book === current && was !== mode && mode !== 'nameAsc' && $('notice').textContent !== t('unknownTimes'))
    say(t('secOnlyName'));
  await persist(book);
}
export const sortOptions = modal({
  id: 'sortOptions',
  titleId: 'sortTitle',
  titleKey: 'sort',
  html: `<div class="segmented" role="group" data-aria="sortScope"><button type="button" data-scope="folder" data-t="folderSort"></button><button type="button" data-scope="global" data-t="globalSort"></button></div><div class="options" id="sortList"></div>`,
});
const note = document.createElement('p');
let scope = 'folder'; // 对话框里改的是哪一个：'folder' 当前这本书，'global' 默认排序（没有当前书时只能是 'global'）
// 图片折叠模式开着时，这个选项（data-mode：各排序，或本书范围的 'default'）会不会切到文件名正序以外：这样的选项不可用（见文件开头）。
const foldLocked = (mode) =>
  get('sectionsImage') === true && (mode === 'default' ? defaultSort.mode !== 'nameAsc' : mode !== 'nameAsc');
export function showSortChoices() {
  const global = scope === 'global';
  const selected = global ? defaultSort.mode : (ownSort(current) ?? 'default');
  const def = sortOptions.querySelector('[data-mode="default"]');
  def.hidden = global;
  def.querySelector('.sort-limit').hidden = defaultSort.mode === 'nameAsc';
  $('defaultSortName').textContent = t(defaultSort.mode);
  const locked = get('sectionsImage') === true;
  for (const btn of sortOptions.querySelectorAll('[data-mode]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === selected));
    const off = foldLocked(btn.dataset.mode);
    btn.toggleAttribute('data-locked', off);
    if (off) {
      btn.setAttribute('aria-disabled', 'true');
      btn.title = t('sortFoldOnly');
    } else {
      btn.removeAttribute('aria-disabled');
      btn.removeAttribute('title');
    }
  }
  // 底部的说明：图片折叠模式开着时写这一限制（对话框是模态的，通知条在它后面看不见）。
  note.dataset.t = locked ? 'sortFoldOnly' : 'secOnlyName';
  note.textContent = t(note.dataset.t);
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
  note.className = 'sort-note';
  note.dataset.t = 'secOnlyName';
  note.textContent = t('secOnlyName');
  $('sortList').after(note);
  for (const b of $('sortList').children) b.dataset.mode = b.dataset.sort;
  prefs.sync(
    'defaultSort',
    (value) => {
      if (!value?.mode) return;
      defaultSort = value;
      if (sortOptions.open) showSortChoices();
      if (current && ownSort(current) === null && needsSort(current, defaultSort)) safe(arrange)(current);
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
    if (foldLocked(mode)) return say(t('sortFoldOnly')); // 对话框保持打开，不切换
    sortOptions.close();
    if (scope === 'global') {
      if (mode === defaultSort.mode && mode !== 'shuffle') return;
      defaultSort = { mode, revision: crypto.randomUUID() };
      put('defaultSort', defaultSort);
      // 未打开的书在选中时再应用默认值，不为了修改偏好遍历硬盘。
      if (current && ownSort(current) === null) await arrange(current);
    } else if (current) {
      current.sort = mode === 'default' ? null : mode;
      await arrange(current, mode !== 'default');
    }
  });
}
