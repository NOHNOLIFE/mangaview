// 页面排序与「排序」选项对话框：支持全局默认与单书持久排序，虚拟书仅允许手动顺序。
import type { Book, BookBase, DefaultSort, ReadingAnchor, SortMode } from '../types/model.ts';
import { ownSort, needsSort } from '../core/model.ts';
import { isVirtual } from '../core/virtual.ts';
import { sortPlan, applySort, missingTimes } from '../core/sortplan.ts';
import { emit } from '../core/events.ts';
import { readMissingTimes, dirOf } from '../core/sources.ts';
import { t } from '../core/locale.ts';
import { extend } from '../core/lang.ts';
import { get, put, prefs } from '../core/prefs.ts';
import { books, persist } from '../core/books.ts';
import { $, safe, say, sayKey } from '../ui/dom.ts';
import { current, here, reloadView, savePos } from './session.ts';
import { sortItem } from '../ui/sortmenu.ts';
import { modal } from '../ui/dialog.ts';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
const q = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector(sel) as T;
const qa = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelectorAll<T>(sel);
const cur = () => current as Book | null;

extend({
  sortVirtual: [
    'Virtual books keep a manual order. Arrange it in the full-screen thumbnails',
    '虚拟书按手动顺序排列，在全屏缩略图里调整',
    '仮想ブックは手動の並び順です。全画面サムネイルで調整してください',
    '가상 책은 수동 순서로 정렬됩니다. 전체 화면 썸네일에서 조정하세요',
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
const MODES: readonly SortMode[] = ['nameAsc', 'nameDesc', 'timeAsc', 'timeDesc', 'shuffle'];
export let defaultSort: DefaultSort;
export const sortRequests = new WeakMap<Book, symbol>();
export async function arrange(book: Book, manual = false, anchor?: ReadingAnchor | null): Promise<void> {
  const plan = sortPlan(book, defaultSort, manual),
    { mode } = plan;
  (book as BookBase).sort = plan.own;
  const request = Symbol();
  sortRequests.set(book, request);
  const active = () =>
    sortRequests.get(book) === request && books.has(book.id) && mode === (ownSort(book) ?? defaultSort.mode);
  if (plan.times) {
    if (book === cur()) {
      if (!manual) reloadView(anchor); // 导入已改变页表，不能让旧视图一直等待读盘。
      sayKey('readingTimes');
    }
    await persist(book); // 即使读盘未完成就关闭，也能在下次打开时按已选规则继续。
    await readMissingTimes(book, active);
    if (!active()) return;
    anchor = undefined; // 等待读盘期间，读者可能已经滚到了别处。
    if (book === cur() && missingTimes(book)) sayKey('unknownTimes');
    else if (byId('notice').textContent === t('readingTimes')) byId('notice').textContent = '';
  }
  if (book === cur() && anchor === undefined) anchor = here() as ReadingAnchor | null;
  const changed = applySort(book, plan, defaultSort, dirOf(book));
  if (book === cur()) {
    reloadView(anchor);
    savePos();
  }
  if (changed) emit('marks', book);
  await persist(book);
}
export const sortOptions = modal({
  id: 'sortOptions',
  titleId: 'sortTitle',
  titleKey: 'sort',
  html: `<div class="segmented" role="group" data-aria="sortScope"><button type="button" data-scope="folder" data-t="folderSort"></button><button type="button" data-scope="global" data-t="globalSort"></button></div><div class="options" id="sortList"></div>`,
});
const note = document.createElement('p');
let scope: 'folder' | 'global' = 'folder';
const virtualLocked = () => scope === 'folder' && isVirtual(cur());
export function showSortChoices(): void {
  const book = cur();
  const global = scope === 'global';
  const selected = global ? defaultSort.mode : ((book ? ownSort(book) : null) ?? 'default');
  const def = q('[data-mode="default"]', sortOptions);
  def.hidden = global;
  byId('defaultSortName').textContent = t(defaultSort.mode);
  const locked = virtualLocked();
  for (const btn of qa<HTMLButtonElement>('[data-mode]', sortOptions)) {
    btn.setAttribute('aria-pressed', String(!locked && btn.dataset.mode === selected));
    btn.toggleAttribute('data-locked', locked);
    if (locked) {
      btn.setAttribute('aria-disabled', 'true');
      btn.title = t('sortVirtual');
    } else {
      btn.removeAttribute('aria-disabled');
      btn.removeAttribute('title');
    }
  }
  // 对话框是模态的，通知条在其后不可见，需直接在底部展示限制说明。
  note.hidden = !locked;
  for (const btn of qa<HTMLButtonElement>('[data-scope]', sortOptions)) {
    btn.setAttribute('aria-pressed', String(btn.dataset.scope === scope));
    btn.disabled = btn.dataset.scope === 'folder' && !book;
  }
}
export function openSort(): void {
  scope = cur() ? 'folder' : 'global';
  showSortChoices();
  sortOptions.showModal();
  q('.options [aria-pressed=true]', sortOptions).focus();
}
export function install(): void {
  byId('sortList').replaceChildren(
    sortItem('default', 'followSort', { sub: { id: 'defaultSortName' }, check: true }),
    ...MODES.map((m) => sortItem(m, m, { check: true })),
  );
  note.className = 'sort-note';
  note.dataset.t = 'sortVirtual';
  note.textContent = t('sortVirtual');
  note.hidden = true;
  byId('sortList').after(note);
  for (const b of byId('sortList').children) {
    const btn = b as HTMLElement;
    btn.dataset.mode = btn.dataset.sort;
  }
  prefs.sync(
    'defaultSort',
    (value) => {
      if (!value?.mode) return;
      defaultSort = value;
      if (sortOptions.open) showSortChoices();
      const book = cur();
      if (book && ownSort(book) === null && needsSort(book, defaultSort)) safe(arrange)(book);
    },
    { mode: 'nameAsc', revision: 0 },
  );
  defaultSort = get('defaultSort');
  sortOptions.onclick = safe(async (e: MouseEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    const picked = target?.closest<HTMLElement>('[data-scope]');
    if (picked) {
      scope = picked.dataset.scope as 'folder' | 'global';
      showSortChoices();
      return;
    }
    const choice = target?.closest<HTMLElement>('[data-mode]');
    if (!choice) return;
    const mode = choice.dataset.mode as SortMode | 'default';
    if (virtualLocked()) return say(t('sortVirtual'));
    sortOptions.close();
    if (scope === 'global') {
      if (mode === 'default' || (mode === defaultSort.mode && mode !== 'shuffle')) return;
      defaultSort = { mode, revision: crypto.randomUUID() };
      put('defaultSort', defaultSort);
      // 未打开的书留待选中时再按默认排序整理，不为此遍历磁盘。
      const book = cur();
      if (book && !isVirtual(book) && ownSort(book) === null) await arrange(book);
    } else {
      const book = cur();
      if (book) {
        (book as BookBase).sort = mode === 'default' ? null : mode;
        await arrange(book, mode !== 'default');
      }
    }
  });
}
