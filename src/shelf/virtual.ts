// 虚拟书的界面一侧：ctx.virtual 的装配（规则在 core/virtual.ts）、引用失效与恢复后的重算、原书被删除时移除引用它的页。
// - ctx.virtual：is(书)、list()（全部虚拟书）、originOf(书, 页) → {book, page} | null（失效为 null；普通书的页就是它自己）、lost(书)（失效的页数）；
//   create({title, items, where?}) → 书、append(书, items, where = 'end' | 'start') → 新加的页（失效的原页不收；items 是 [{book, page, a?, b?}]，
//   书与页是对象，书是虚拟书时取它的原页，范围取在该页已有的范围之内）；move(书, 页名[], 位置)（位置是可见页表里的序号、'start' 或 'end'，见 core/virtual.ts 的 reorder）；
//   remove(书, 页名[])（连同其上的书签、播放位置）；settle()（按原书的可用状态重算全部虚拟书的页表）。
//   变化经现有的书目更新途径通知：ctx.persist 保存、派发 'marks'（页序变了）、重画书架；当前书重新排版并留在原来的页上：编辑之前记下阅读位置所在的页名（hold），之后按页名回去（页被移除了就取相邻的页，core/virtual.ts 的 stayAt）。
// - 引用失效（原书过期、原页所在的源暂时找不到、原页不在页表里）的页移到 book.parked、记录保留，原书恢复后回到原位（settle）：
//   启动时探测句柄之后、'books' 事件（刷新、恢复、导入、别的窗口的改动）与别的窗口改了页表（'synced'）时重算；重算只改内存，不单独保存。
// - 删除原书（shelf/remove.ts）：确认框数出受影响的虚拟书（affected），确认后 dropOrigins 移除这些页（连同其上的书签）并保存。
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
import { current, reloadView as sessionReload, here as sessionHere } from '../reader/session.ts';

const curBook = () => current as Book | null;
const reloadView = sessionReload as (anchor?: ReadingAnchor | null) => void;
const here = sessionHere as () => ReadingAnchor | null;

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
// 编辑页表之前记下阅读位置（只有当前书）与当前的页名；编辑之后 reload 按页名回到原处，页被移除了就留在原来排在它后面（没有则前面）最近的页上。
/** 编辑页表之前记下的阅读位置与页名。 */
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
// 页表变了：当前书重新排版并留在原来的页上，页序变了的通知，重画书架，保存。
function changed(book: Book, keep: Hold | null): Promise<void> {
  reload(book, keep);
  emit('marks', book);
  ctx.redrawShelf();
  return persist(book);
}
// 按原书的可用状态重算全部虚拟书（只改内存）；返回页表有变化的书。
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
// 要删除的这些书（list）里的内容被哪些虚拟书引用（不含本身也要删除的虚拟书）：删除前的确认框数它们。
export function affected(del: readonly Book[]): VirtualBook[] {
  const gone = new Set(del),
    ids = del.filter((b) => !isVirtual(b)).map((b) => b.id);
  return list().filter((v) => !gone.has(v) && ids.some((id) => referring([v], id).length));
}
// 原书已删除：引用它的页全部移除（连同其上的书签）并保存。
export function dropOrigins(id: BookId): VirtualBook[] {
  const keep = hold(curBook()),
    hit = dropOrigin(list(), id);
  for (const v of hit) changed(v, keep);
  return hit;
}
function create({ title, items = [], where = 'end' }: VirtualCreateOptions = {}): VirtualBook {
  // TODO(type): newBook 返回 Book，这里的字段（virtual: true）使它成为 VirtualBook
  const book = newBook({
    virtual: true,
    ordered: MANUAL,
    title: title || t('virtualName'),
    rank: topRank(books.values()),
  }) as VirtualBook;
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
  // 别的窗口改了页表（或失效的页）：按本窗口看到的原书状态重新分开可见与失效的页。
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
