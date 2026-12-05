import type {
  Book,
  BookId,
  FolderBook,
  LooseBook,
  Page,
  PageBase,
  PageName,
  Seconds,
  VirtualBook,
  VirtualPage,
} from '../types/model.ts';
import { fileOf, pageKind, isAv } from './model.ts';

export type NonVirtualBook = FolderBook | LooseBook;
export type CopyPageKey = 'w' | 'h' | 'd' | 'size' | 'lastModified' | 'bad' | 'vfail' | 'ac';
export interface PageOrigin {
  book: NonVirtualBook;
  page: Page;
}
export interface MakePageInput {
  book: Book;
  page: Page;
  a?: Seconds | null;
  b?: Seconds | null;
}
export type InsertWhere = 'start' | 'end';
export type ReorderAt = number | 'start' | 'end';
export interface DropCell {
  x: number;
  y: number;
  w: number;
  h: number;
  at: number;
  end: number;
}
export interface DropSlot {
  cell: number;
  after: boolean;
  at: number;
}

export const isVirtual = (book: Book | null | undefined): book is VirtualBook => !!book?.virtual;
export const MANUAL = 'manual';
export const COPY: readonly CopyPageKey[] = ['w', 'h', 'd', 'size', 'lastModified', 'bad', 'vfail', 'ac'];
// 由装配层注入，避免 core/virtual.ts 直接依赖 books.ts
let lookup: (id: BookId) => Book | undefined = () => undefined;
export function bind(get: (id: BookId) => Book | undefined): void {
  lookup = get;
}
// 按 pages 数组引用与长度缓存页表索引
const named = new WeakMap<readonly Page[], { n: number; map: Map<PageName, Page> }>();
function byName(book: Book): Map<PageName, Page> {
  const pages = book.pages;
  let c = named.get(pages);
  if (!c || c.n !== pages.length) {
    named.set(pages, (c = { n: pages.length, map: new Map(pages.map((p): [PageName, Page] => [p.name, p])) }));
  }
  return c.map;
}
// 热路径：仅校验原书与页表存在，原书过期由 settleRefs 统一移入 parked
export function origin(page: Page | null | undefined): PageOrigin | null {
  const r = page?.ref;
  if (!r) return null;
  const book = lookup(r.book);
  if (!book || isVirtual(book)) return null;
  const orig = byName(book).get(r.page);
  return orig ? { book, page: orig } : null;
}
export const originOf = (book: Book, page: Page): PageOrigin | null =>
  isVirtual(book) ? origin(page) : { book, page };

export function fullOf(book: VirtualBook): VirtualPage[] {
  const list = book.parked?.length ? book.pages.concat(book.parked) : book.pages;
  if (!Array.isArray(book.order) || list.length < 2) return list;
  const order = book.order;
  const at = new Map(order.map((n, i): [PageName, number] => [n, i]));
  const key = (p: VirtualPage, i: number): number => at.get(p.name) ?? order.length + i;
  return list
    .map((p, i): [VirtualPage, number] => [p, key(p, i)])
    .sort((x, y) => x[1] - y[1])
    .map((x) => x[0]);
}
export function settleRefs(
  book: VirtualBook,
  ok: (orig: NonVirtualBook) => boolean = () => true,
  memo: Map<Book, boolean> = new Map(),
): boolean {
  const full = fullOf(book);
  const good = (p: VirtualPage): boolean => {
    const o = origin(p);
    if (!o) return false;
    let v = memo.get(o.book);
    if (v === undefined) memo.set(o.book, (v = ok(o.book)));
    return v;
  };
  const vis: VirtualPage[] = [],
    gone: VirtualPage[] = [];
  for (const p of full) (good(p) ? vis : gone).push(p);
  const was = book.pages,
    changed = vis.length !== was.length || vis.some((p, i) => p !== was[i]);
  if (changed) book.pages = vis;
  if (gone.length) book.parked = gone;
  else delete book.parked;
  book.order = full.map((p) => p.name);
  return changed;
}
export const lostCount = (book: Book | null | undefined): number => (isVirtual(book) ? (book.parked?.length ?? 0) : 0);
export const virtualExpired = (book: Book | null | undefined): boolean =>
  isVirtual(book) && !book.pages.length && !!book.parked?.length;

let seq = 0;
export const newName = (): PageName =>
  'v' + Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 7);
const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
const ms = (x: number): Seconds => Math.round(x * 1000) / 1000;
function copyProp<K extends CopyPageKey>(dst: PageBase, src: PageBase, k: K): void {
  if (src[k] != null) dst[k] = src[k];
}
export function makePages(items: readonly MakePageInput[]): VirtualPage[] {
  const out: VirtualPage[] = [];
  for (const it of items) {
    const o = originOf(it.book, it.page);
    if (!o) continue;
    const rec: VirtualPage = { name: newName(), file: fileOf(o.page), ref: { book: o.book.id, page: o.page.name } };
    if ('path' in o.page && o.page.path != null) rec.path = o.page.path;
    for (const k of COPY) copyProp(rec, o.page, k);
    if (isAv(pageKind(o.page))) {
      const pa = num(it.page.a),
        pb = num(it.page.b);
      let a = num(it.a),
        b = num(it.b);
      if (pa !== undefined) a = a === undefined ? pa : Math.max(a, pa);
      if (pb !== undefined) b = b === undefined ? pb : Math.min(b, pb);
      if (a !== undefined && b !== undefined && b <= a) [a, b] = [pa, pb];
      if (a !== undefined && a > 0) rec.a = ms(a);
      if (b !== undefined) rec.b = ms(b);
    }
    out.push(rec);
  }
  return out;
}
export const insertPages = <T>(full: readonly T[], add: readonly T[], where: InsertWhere = 'end'): T[] =>
  where === 'start' ? [...add, ...full] : [...full, ...add];
export function reorder<T extends { name: PageName }>(
  full: readonly T[],
  visible: readonly T[],
  names: Iterable<PageName>,
  at: ReorderAt,
): T[] {
  const set = new Set(names),
    moved = full.filter((p) => set.has(p.name)),
    rest = full.filter((p) => !set.has(p.name));
  let to: number;
  if (at === 'start') to = 0;
  else if (at === 'end') to = rest.length;
  else {
    let anchor: T | null = null;
    for (let i = Math.max(0, at); i < visible.length && !anchor; i++)
      if (!set.has(visible[i].name)) anchor = visible[i];
    to = anchor ? rest.indexOf(anchor) : rest.length;
  }
  return [...rest.slice(0, to), ...moved, ...rest.slice(to)];
}
export function lay(
  book: VirtualBook,
  full: VirtualPage[],
  ok?: (orig: NonVirtualBook) => boolean,
  memo?: Map<Book, boolean>,
): void {
  book.order = full.map((p) => p.name);
  book.pages = full;
  delete book.parked;
  settleRefs(book, ok, memo);
}
export function removePages(book: VirtualBook, names: Iterable<PageName>): number {
  const set = new Set(names),
    full = fullOf(book),
    kept = full.filter((p) => !set.has(p.name)),
    n = full.length - kept.length;
  if (!n) return 0;
  book.pages = book.pages.filter((p) => !set.has(p.name));
  if (book.parked) book.parked = book.parked.filter((p) => !set.has(p.name));
  book.order = kept.map((p) => p.name);
  book.bookmarks = (book.bookmarks ?? []).filter((m) => !set.has(m?.page));
  if (Array.isArray(book.mediaPos)) book.mediaPos = book.mediaPos.filter((x) => !set.has(x?.page));
  if (Array.isArray(book.subPick)) book.subPick = book.subPick.filter((x) => !set.has(x?.page));
  return n;
}
export const lostNames = (book: Book): PageName[] => (book.parked ?? []).map((p) => p.name);
export function dropSlot(cells: readonly DropCell[], x: number, y: number): DropSlot | null {
  let best = -1,
    near = Infinity;
  cells.forEach((c, i) => {
    const dx = Math.max(c.x - x, 0, x - (c.x + c.w)),
      dy = Math.max(c.y - y, 0, y - (c.y + c.h)),
      d = dx * dx + dy * dy;
    if (d < near) {
      near = d;
      best = i;
    }
  });
  if (best < 0) return null;
  const c = cells[best],
    after = x >= c.x + c.w / 2;
  return { cell: best, after, at: after ? c.end + 1 : c.at };
}
export const movesPages = <T extends { name: PageName }>(
  full: readonly T[],
  visible: readonly T[],
  names: Iterable<PageName>,
  at: ReorderAt,
): boolean => reorder(full, visible, names, at).some((p, i) => p !== full[i]);
export function stayAt(oldNames: readonly PageName[], newNames: readonly PageName[], name: PageName): PageName | null {
  const keep = new Set(newNames),
    i = oldNames.indexOf(name);
  if (keep.has(name)) return name;
  if (i < 0) return null;
  for (let j = i + 1; j < oldNames.length; j++) if (keep.has(oldNames[j])) return oldNames[j];
  for (let j = i - 1; j >= 0; j--) if (keep.has(oldNames[j])) return oldNames[j];
  return null;
}
export const referring = (virtuals: readonly VirtualBook[], id: BookId): VirtualBook[] =>
  virtuals.filter((v) => fullOf(v).some((p) => p.ref?.book === id));
export function dropOrigin(virtuals: readonly VirtualBook[], id: BookId): VirtualBook[] {
  const out: VirtualBook[] = [];
  for (const v of referring(virtuals, id)) {
    removePages(
      v,
      fullOf(v)
        .filter((p) => p.ref?.book === id)
        .map((p) => p.name),
    );
    out.push(v);
  }
  return out;
}
