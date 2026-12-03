// 虚拟书的规则（纯逻辑，不碰界面；界面一侧的装配与 ctx.virtual 在 shelf/virtual.ts，tests/core/virtual.test.mjs 覆盖）。
// 虚拟书：内容全部引用自其他书的书，记录 book.virtual = true、没有 sources、页表只有手动顺序（book.ordered = 'manual'）。
// 它的页：{name, file, ref: {book, page}, a?, b?, …}：
// - name 是生成的唯一 id，不随编辑、排序变化（书签、阅读位置、播放位置按它记）；同一原页可以被引用多次，各是不同的页。
// - file（连同 path）是原页的文件名，页的类型、显示名照常由它得出；ref 是原书 id 与原页名。
// - a / b 是媒体的时间范围（秒，毫秒精度），省略为文件开头 / 结尾；尺寸、时长等页记录在添加时从原页抄一份（COPY），之后各自更新。
// 引用总是指向非虚拟的书：在虚拟书里取内容时沿用它的引用，不嵌套。取文件见 sources.ts 的 source（页带 ref 时转到原书的原页）。
// 引用失效（原书不在或过期、原页所在的源暂时找不到、原页不在页表里）的页不显示、记录保留（book.parked），恢复后回到原来的位置：
// 完整的页序记在 book.order（页名的数组），settleRefs 按它把页表分成可见的 pages 与失效的 parked；所有编辑都落在完整页序上。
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
// 添加时从原页抄到虚拟页上的页记录（尺寸、时长、文件大小与修改时间、播不了的记号）。
export const COPY: readonly CopyPageKey[] = ['w', 'h', 'd', 'size', 'lastModified', 'bad', 'vfail', 'ac'];
// 查书的函数（id → 书）：由装配时绑定（shelf/virtual.ts；core 不引用 books.ts），单测里绑一个 Map。
let lookup: (id: BookId) => Book | undefined = () => undefined;
export function bind(get: (id: BookId) => Book | undefined): void {
  lookup = get;
}
// 原书的页表：页名 → 页（按页表数组缓存，数组换了或页数变了重取）。只看可见的页：暂时找不到的源的页在 parked 里，不算。
const named = new WeakMap<readonly Page[], { n: number; map: Map<PageName, Page> }>();
function byName(book: Book): Map<PageName, Page> {
  const pages = book.pages;
  let c = named.get(pages);
  if (!c || c.n !== pages.length) {
    named.set(pages, (c = { n: pages.length, map: new Map(pages.map((p): [PageName, Page] => [p.name, p])) }));
  }
  return c.map;
}
// 虚拟页的原页：{book, page}；不是引用、原书不在、原书是虚拟书或原页不在原书的页表里时为 null。
// 取文件、缩略图键这类热路径用它：只看存在，不看原书是否过期（过期的原书的引用在 settleRefs 里已移出可见页）。
export function origin(page: Page | null | undefined): PageOrigin | null {
  const r = page?.ref;
  if (!r) return null;
  const book = lookup(r.book);
  if (!book || isVirtual(book)) return null;
  const orig = byName(book).get(r.page);
  return orig ? { book, page: orig } : null;
}
// 页的来源：虚拟书的页是它的原页，别的书的页就是它自己。引用失效为 null。
export const originOf = (book: Book, page: Page): PageOrigin | null => (isVirtual(book) ? origin(page) : { book, page });

// 完整的页序：可见的页与失效的页按 book.order 合在一起（没有记录的页保持原来的相对位置排在最后）。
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
// 把完整页序按引用是否有效分成 pages 与 parked，记下 book.order；ok(原书) 判断原书是否可用（没有过期），memo 缓存同一次判断。
// 返回可见页有没有变化（页的集合或先后）。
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
// 失效的页数（只有虚拟书有）。
export const lostCount = (book: Book | null | undefined): number => (isVirtual(book) ? (book.parked?.length ?? 0) : 0);
// 全部页都失效的虚拟书算过期（没有内容的虚拟书不算）。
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
// 添加用的页记录。items：[{book, page, a?, b?}]（书与页的对象）；书是虚拟书时取它的原页，范围取在该页已有的范围之内。
// 原页失效的不收。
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
// 把新页放进完整页序：where 为 'start' 或 'end'。
export const insertPages = <T>(full: readonly T[], add: readonly T[], where: InsertWhere = 'end'): T[] =>
  where === 'start' ? [...add, ...full] : [...full, ...add];
// 移动：把 names 这些页（保持它们之间原来的先后）放到位置 at 之前。at 是可见页表里的序号（0 到页数，页数即末尾；在被移动的页上时取其后第一个没被移动的页），
// 也可以是 'start' / 'end'。返回新的完整页序。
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
// 页表怎么落到书上：完整页序 → pages / parked / order（失效的仍在 parked）。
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
// 移除页：连同它们的书签、播放位置与字幕选择。返回移除的页数。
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
// 失效的页名（book.parked，移除不可用的页用）。
export const lostNames = (book: Book): PageName[] => (book.parked ?? []).map((p) => p.name);
// 拖动排序的落点：cells 是按显示顺序的格子 [{x, y, w, h, at, end}]（at、end 是它代表的第一页与最后一页的页序号，折叠块代表一段），
// (x, y) 是指针在格子所在坐标系里的位置。取离指针最近的格子（在格子里即 0），落在它中线的左侧在它之前、右侧在它之后；
// 返回 {cell（格子在 cells 里的序号）, after, at}：at 是可见页表里的插入位置（reorder 的 at）。没有格子时为 null。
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
// 移动会不会改变完整页序（拖动落回原处、已经在开头 / 末尾时不必保存）。
export const movesPages = <T extends { name: PageName }>(
  full: readonly T[],
  visible: readonly T[],
  names: Iterable<PageName>,
  at: ReorderAt,
): boolean => reorder(full, visible, names, at).some((p, i) => p !== full[i]);
// 编辑页表（移动、移除、添加）后阅读位置留在原来的页上：oldNames、newNames 是编辑前后的可见页名，name 是阅读位置所在的页；
// 页还在就是它，被移除了取原来排在它后面最近的还在的页，没有则取它前面最近的，都没有为 null。
export function stayAt(oldNames: readonly PageName[], newNames: readonly PageName[], name: PageName): PageName | null {
  const keep = new Set(newNames),
    i = oldNames.indexOf(name);
  if (keep.has(name)) return name;
  if (i < 0) return null;
  for (let j = i + 1; j < oldNames.length; j++) if (keep.has(oldNames[j])) return oldNames[j];
  for (let j = i - 1; j >= 0; j--) if (keep.has(oldNames[j])) return oldNames[j];
  return null;
}
// 引用了原书 id 的虚拟书（要移除的、确认框里数的）。
export const referring = (virtuals: readonly VirtualBook[], id: BookId): VirtualBook[] =>
  virtuals.filter((v) => fullOf(v).some((p) => p.ref?.book === id));
// 原书被删除：引用它的页全部移除。返回改过的虚拟书。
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
