// 删除书：discard 直接删除记录，remove 先确认（ctx.confirm，危险操作），discardAll 批量删除；clearAll 清空全部书目（同样先确认）。只删除记录，不动原文件。
// 删除的是当前书时切到阅读列表里原顺序的下一本，没有则上一本，列表空了回到书架页（reader/session.ts 的 successorOf / leave）。
// 删除确认框里补一句引用这些书的虚拟书数（refsNote），确认后 dropOrigins 移除引用它们的页（shelf/virtual.ts）。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import { library, thumbs } from '../core/store.ts';
import { t, fmt, title } from '../core/locale.ts';
import { dropKey } from '../core/prefs.ts';
import { books } from '../core/books.ts';
import { dropThumbs } from '../reader/thumbs.ts';
import { current, setCurrent, select, flush, successorOf, leave } from '../reader/session.ts';
import { sortRequests } from '../reader/sort.ts';
import { affected, dropOrigins } from './virtual.ts';
import { extend } from '../core/lang.ts';

const curBook = () => current as Book | null;
const successor = successorOf as (book: Book, gone?: ReadonlySet<Book>) => Book | null | undefined;
const selectBook = select as (book: Book | null, opts?: unknown) => void;
const leaveTo = leave as (next?: Book | null) => void;

extend({
  confirmClear: [
    'Clear all books? This deletes the records, tags, bookmarks and reading positions of every book. The original files will not be deleted.',
    '清空全部书？将删除所有书的记录、标签、书签和阅读进度，不会删除原文件。',
    'すべての本を消去しますか？ すべての本の記録・タグ・しおり・読書位置を削除します。元のファイルは削除されません。',
    '모든 책을 지울까요? 모든 책의 기록, 태그, 책갈피, 읽기 위치가 삭제됩니다. 원본 파일은 삭제되지 않습니다.',
  ],
  confirmRemove: [
    "Delete this book's record, tags, bookmarks and reading positions? The original files will not be deleted.",
    '删除这本书的记录、标签、书签和阅读进度？不会删除原文件。',
    'この本の記録・タグ・しおり・読書位置を削除しますか？ 元のファイルは削除されません。',
    '이 책의 기록, 태그, 책갈피, 읽기 위치를 삭제할까요? 원본 파일은 삭제되지 않습니다.',
  ],
  confirmRemoveRefs: [
    'Content taken from this book in {n} virtual books will be removed from them too.',
    '{n} 本虚拟书里来自这本书的内容会一并移除。',
    '{n} 冊の仮想ブックにあるこの本からの内容も一緒に取り除かれます。',
    '가상 책 {n}권에서 이 책의 내용도 함께 제거됩니다.',
  ],
  confirmRemoveRefsN: [
    'Content taken from these books in {n} virtual books will be removed from them too.',
    '{n} 本虚拟书里来自这些书的内容会一并移除。',
    '{n} 冊の仮想ブックにあるこれらの本からの内容も一緒に取り除かれます。',
    '가상 책 {n}권에서 이 책들의 내용도 함께 제거됩니다.',
  ],
});
// 删除确认框里补一句：被删除的书的内容在几本虚拟书里，会一并移除（没有时为空）。
export function refsNote(list: readonly Book[]): string {
  const n = affected(list).length;
  return n ? '\n' + fmt(list.length > 1 ? 'confirmRemoveRefsN' : 'confirmRemoveRefs', { n }) : '';
}
let ctx: Ctx;
// 先从内存移除再删库，删除期间后台任务对这本书的保存会被 persist 忽略。next：删除当前书后要切到的书（批量删除时由 discardAll 先算好）。
export async function discard(book: Book, next?: Book | null): Promise<void> {
  sortRequests.delete(book);
  flush();
  const was = book === curBook();
  if (was && next === undefined) next = successor(book);
  books.delete(book.id);
  dropOrigins(book.id); // 虚拟书里来自这本书的页一并移除
  if (was) leaveTo(next);
  await library('delete', book.id);
  await dropThumbs(book.id);
  dropKey('pos:' + book.id);
}
// 批量删除（清空书架 / 书库、删除全部过期书）：当前书在其中时只切换一次，切到删除范围之外最近的一本。
export async function discardAll(list: readonly Book[]): Promise<void> {
  const gone = new Set(list),
    cur = curBook(),
    next = cur && gone.has(cur) ? successor(cur, gone) : undefined;
  for (const b of list) if (books.has(b.id)) await discard(b, next);
}
export async function remove(book: Book | null | undefined): Promise<void> {
  if (
    !book ||
    !(await ctx.confirm(t('confirmRemove') + '\n' + title(book) + refsNote([book]), { ok: t('remove'), danger: true }))
  )
    return;
  await discard(book);
  ctx.redrawShelf();
}

// 其他窗口先停止写入，清空后自动重新载入（windows.ts）。
export async function clearAll() {
  if (!books.size || !(await ctx.confirm(t('confirmClear'), { danger: true }))) return;
  await ctx.hold();
  try {
    for (const book of books.values()) sortRequests.delete(book);
    flush();
    const ids = [...books.keys()];
    books.clear();
    setCurrent(null);
    selectBook(null);
    await library('clear');
    await thumbs('clear');
    for (const id of ids) dropKey('pos:' + id);
    ctx.redrawShelf();
  } finally {
    ctx.reloadOthers('clear');
  }
}
export function install(c: Ctx): void {
  ctx = c;
  ctx.actions.clear = clearAll;
  ctx.actions.remove = (book: Book | null | undefined = curBook()) => remove(book); // Delete 键（reader/keys.ts）：删除当前书的记录
}
