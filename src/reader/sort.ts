// 页面排序：按书自己的排序或全局默认排序重排页面（arrange），工具栏「排序」的选择对话框。
// 对话框的选项（跟随默认排序、文件名正序 / 反序、修改时间正序 / 反序、打乱顺序）由 ui/sortmenu.ts 的 sortItem 建出（图标 + 短描述，
// 与书架、播放列表的整理顺序同一组件），当前的排序按下（aria-pressed）；它是持续生效的排序（书的 sort），不是一次性的整理。
// 页序或排序变了即派发 'marks'（书签的更新途径）：折叠、缩略图上的标记、书签列表据此重算。
// 虚拟书（core/virtual.ts）只有手动顺序：当前书是虚拟书时，「本书」范围的全部选项 aria-disabled + 变暗，悬停提示与点击的通知是同一句原因（sortVirtual），
// 不切换；顺序在全屏缩略图里调整。默认排序（「默认」范围）照常可改，它只作用于别的书；arrange 对虚拟书不重排页。
import type { Ctx } from '../types/ctx.ts';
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
import { $, safe, say, sayKey as rawSayKey } from '../ui/dom.ts';
import { current, here, reloadView, savePos } from './session.ts';
import { sortItem as rawSortItem } from '../ui/sortmenu.ts';
import { modal as rawModal } from '../ui/dialog.ts';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
const q = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector(sel) as T;
const qa = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelectorAll<T>(sel);
const cur = () => current as Book | null;
const sayKey = rawSayKey as unknown as Ctx['sayKey'];
const sortItem = rawSortItem as unknown as (
  kind: string,
  label: string,
  opts?: { sub?: { id?: string } | null; check?: boolean },
) => HTMLButtonElement;
const modal = rawModal as unknown as (opts: {
  id: string;
  titleId: string;
  titleKey?: string | null;
  className?: string;
  html?: string;
}) => HTMLDialogElement;

extend({
  // 虚拟书只有手动顺序：本书范围的排序选项不可用。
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
let scope: 'folder' | 'global' = 'folder'; // 对话框里改的是哪一个：'folder' 当前这本书，'global' 默认排序（没有当前书时只能是 'global'）
// 当前书是虚拟书时「本书」范围的选项都不可用（见文件开头）。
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
  // 底部的说明：写这一限制（对话框是模态的，通知条在它后面看不见）。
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
    if (virtualLocked()) return say(t('sortVirtual')); // 对话框保持打开，不切换
    sortOptions.close();
    if (scope === 'global') {
      if (mode === 'default' || (mode === defaultSort.mode && mode !== 'shuffle')) return;
      defaultSort = { mode, revision: crypto.randomUUID() };
      put('defaultSort', defaultSort);
      // 未打开的书在选中时再应用默认值，不为了修改偏好遍历硬盘。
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
