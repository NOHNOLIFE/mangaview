// 书目删除与清空（仅删记录与缓存，不删原文件）。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import { storage } from '../core/store.ts';
import { t, fmt, title } from '../core/locale.ts';
import { dropKey } from '../core/prefs.ts';
import { books } from '../core/books.ts';
import { dropThumbs } from '../reader/thumbs.ts';
import {
  current,
  setCurrent,
  select as selectBook,
  flush,
  successorOf as successor,
  leave as leaveTo,
} from '../reader/session.ts';
import { sortRequests } from '../reader/sort.ts';
import { affected, dropOrigins } from './virtual.ts';
import { extend } from '../core/lang.ts';

const curBook = () => current as Book | null;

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
export function refsNote(list: readonly Book[]): string {
  const n = affected(list).length;
  return n ? '\n' + fmt(list.length > 1 ? 'confirmRemoveRefsN' : 'confirmRemoveRefs', { n }) : '';
}
let ctx: Ctx;
// 先从内存移除再删库，防止删除期间后台任务的 persist 写回。
function unlink(book: Book, next?: Book | null): void {
  sortRequests.delete(book);
  flush();
  const was = book === curBook();
  if (was && next === undefined) next = successor(book);
  books.delete(book.id);
  dropOrigins(book.id);
  if (was) leaveTo(next);
}
async function erase(book: Book): Promise<void> {
  await storage().books.delete(book.id);
  await dropThumbs(book.id);
  dropKey('pos:' + book.id);
}
export async function discard(book: Book, next?: Book | null): Promise<void> {
  unlink(book, next);
  ctx.emit('books');
  await erase(book);
}
// 批量删除：当前书只切换一次，先全部移出内存并派发一次 books 再逐本删库。
export async function discardAll(list: readonly Book[]): Promise<void> {
  const gone = new Set(list),
    cur = curBook(),
    next = cur && gone.has(cur) ? successor(cur, gone) : undefined,
    hit = [...gone].filter((b) => books.has(b.id));
  for (const b of hit) unlink(b, next);
  if (hit.length) ctx.emit('books');
  for (const b of hit) await erase(b);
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
  await ctx.autoBackup.snapshot('clear');
  await ctx.hold();
  try {
    for (const book of books.values()) sortRequests.delete(book);
    flush();
    const ids = [...books.keys()];
    books.clear();
    setCurrent(null);
    selectBook(null);
    ctx.emit('books');
    await storage().books.clear();
    await storage().thumbs.clear();
    for (const id of ids) dropKey('pos:' + id);
    ctx.redrawShelf();
  } finally {
    ctx.reloadOthers('clear');
  }
}
export function install(c: Ctx): void {
  ctx = c;
  ctx.actions.clear = clearAll;
  ctx.actions.remove = (book: Book | null | undefined = curBook()) => remove(book);
}
