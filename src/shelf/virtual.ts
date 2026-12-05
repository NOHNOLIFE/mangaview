// 虚拟书（ctx.virtual）装配与引用重算（规则在 core/virtual.ts）。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId, PageName, ReadingAnchor, VirtualBook } from '../types/model.ts';
import type { VirtualCreateOptions, VirtualItemInput } from './types.ts';
import { extend } from '../core/lang.ts';
import { t } from '../core/locale.ts';
import { emit } from '../core/events.ts';
import { books, persist } from '../core/books.ts';
import { expired } from '../core/status.ts';
import { newBook } from '../core/normalize.ts';
import {
  isVirtual,
  originOf,
  lostCount,
  fullOf,
  lay,
  makePages,
  insertPages,
  reorder,
  removePages,
  settleRefs,
  referring,
  dropOrigin,
  stayAt,
  MANUAL,
} from '../core/virtual.ts';
import { topRank } from './order.ts';
import { current, reloadView, here } from '../reader/session.ts';

const curBook = () => current as Book | null;

extend({
  virtualName: ['Virtual book', '虚拟书', '仮想ブック', '가상 책'],
  virtualGone: [
    'The books this virtual book draws from are unavailable for now. Its content comes back when they do.',
    '这本虚拟书引用的原书暂时都不可用，原书恢复后内容会自动回来。',
    'この仮想ブックの元の本は今は使えません。元の本が戻ると中身も戻ります。',
    '이 가상 책이 참조하는 원본 책을 지금은 사용할 수 없습니다. 원본이 복구되면 내용도 돌아옵니다.',
  ],
});
let ctx: Ctx;
const list = (): VirtualBook[] => [...books.values()].filter(isVirtual);
const usable = (orig: Book): boolean => !expired(orig);
interface Hold {
  at: ReadingAnchor | null;
  names: PageName[];
}
const hold = (book: Book | null): Hold | null =>
  book && book === curBook() ? { at: here(), names: book.pages.map((p) => p.name) } : null;
function reload(book: Book, keep: Hold | null): void {
  if (book !== curBook()) return;
  let at = keep?.at ?? null;
  if (at && keep) {
    const name = stayAt(
      keep.names,
      book.pages.map((p) => p.name),
      at.name,
    );
    at = name == null ? null : name === at.name ? at : { name, f: 0 };
  }
  reloadView(at);
}
function changed(book: Book, keep: Hold | null): Promise<void> {
  reload(book, keep);
  emit('marks', book);
  ctx.redrawShelf();
  return persist(book);
}
// 按原书可用状态重算全部虚拟书（仅改内存，不写盘）。
export function settle(): VirtualBook[] {
  const memo = new Map(),
    out = [],
    keep = hold(curBook());
  for (const v of list()) if (settleRefs(v, usable, memo)) out.push(v);
  for (const v of out) {
    reload(v, keep);
    emit('marks', v);
  }
  if (out.length) ctx.redrawShelf();
  return out;
}
// 统计受影响且不在本次删除范围里的虚拟书。
export function affected(del: readonly Book[]): VirtualBook[] {
  const gone = new Set(del),
    ids = del.filter((b) => !isVirtual(b)).map((b) => b.id);
  return list().filter((v) => !gone.has(v) && ids.some((id) => referring([v], id).length));
}
export function dropOrigins(id: BookId): VirtualBook[] {
  const keep = hold(curBook()),
    hit = dropOrigin(list(), id);
  for (const v of hit) changed(v, keep);
  return hit;
}
function create({ title, items = [], where = 'end' }: VirtualCreateOptions = {}): VirtualBook {
  const book = newBook({
    virtual: true,
    ordered: MANUAL,
    title: title || t('virtualName'),
    rank: topRank(books.values()),
  });
  lay(book, insertPages([], makePages(items), where), usable);
  books.set(book.id, book);
  ctx.redrawShelf();
  emit('books');
  persist(book);
  return book;
}
function append(book: Book, items: readonly VirtualItemInput[], where: 'start' | 'end' = 'end') {
  if (!isVirtual(book)) throw new TypeError('not a virtual book');
  const add = makePages(items);
  if (!add.length) return add;
  const keep = hold(book);
  lay(book, insertPages(fullOf(book), add, where), usable);
  changed(book, keep);
  return add;
}
function move(book: Book, names: readonly PageName[], at: number | 'start' | 'end'): void {
  if (!isVirtual(book) || !names.length) return;
  const keep = hold(book);
  lay(book, reorder(fullOf(book), book.pages, names, at), usable);
  changed(book, keep);
}
function remove(book: Book, names: Iterable<PageName>): number {
  if (!isVirtual(book)) return 0;
  const keep = hold(book),
    n = removePages(book, names);
  if (n) changed(book, keep);
  return n;
}
export function install(c: Ctx): void {
  ctx = c;
  ctx.virtual = { is: isVirtual, list, originOf, lost: lostCount, create, append, move, remove, settle };
  ctx.on('books', settle);
  // 跨窗口同步页表后，按本窗口的原书可用状态重新拆分可见页与 parked。
  ctx.on('synced', (book, keys) => {
    if (!isVirtual(book) || !keys.some((k) => ['pages', 'parked', 'order'].includes(k))) return;
    const keep = hold(book);
    if (settleRefs(book, usable)) {
      reload(book, keep);
      emit('marks', book);
      ctx.redrawShelf();
    }
  });
}
