import type { BookId, FavoritePlaylist, MediaKind, Page, PageKind, PageName, PlaylistRun } from '../types/model.ts';
import type { PlayScope } from '../types/prefs.ts';
import { clock } from './model.ts';
import { clipOf } from './timeline.ts';

export interface PlaylistFilter {
  types?: readonly MediaKind[];
  marked?: boolean;
}
export type MarkKind = 'mark' | 'none';
export type AfterEndResult =
  { type: 'replay' } | { type: 'next'; next: number } | { type: 'onward' } | { type: 'stop' };
export type StepToResult = { type: 'item'; i: number } | { type: 'book' };
export type ItemRun = [from: number, to: number];
export type Edge = 'top' | 'bottom';
export interface FavoriteItemRef {
  book: BookId;
  page: PageName;
}

export const SCOPES: readonly PlayScope[] = ['file', 'list', 'books'];
export const scopeOf = (v: unknown): PlayScope => (SCOPES.includes(v as PlayScope) ? (v as PlayScope) : 'list');
const KINDS: readonly MediaKind[] = ['audio', 'video'];
export const typesOf = (v: unknown): MediaKind[] => (Array.isArray(v) ? KINDS.filter((k) => v.includes(k)) : []);
export const typeOk = (types: readonly MediaKind[], kind: PageKind): boolean =>
  !types.length || types.includes(kind as MediaKind);
export const toggleType = (types: unknown, kind: MediaKind): MediaKind[] =>
  typesOf(typesOf(types).includes(kind) ? typesOf(types).filter((k) => k !== kind) : [...typesOf(types), kind]);
export const markedOf = (v: unknown): boolean => v === true;
export const passes = ({ types = [], marked = false }: PlaylistFilter, kind: PageKind, n = 0): boolean =>
  typeOk(types, kind) && (!marked || n > 0);
export const filtering = ({ types = [], marked = false }: PlaylistFilter): boolean => types.length > 0 || !!marked;
export const markKind = (m: { n?: number } | null | undefined): MarkKind => (m?.n ? 'mark' : 'none');
export function rangeText(page: Pick<Page, 'a' | 'b' | 'd'> | null | undefined): string {
  const c = clipOf(page);
  return c ? clock(c.a) + '–' + (Number.isFinite(c.b) ? clock(c.b) : '') : '';
}
export function mediaOf(kinds: readonly PageKind[], skip: (i: number) => boolean = () => false): number[] {
  const out: number[] = [];
  kinds.forEach((k, i) => {
    if ((k === 'video' || k === 'audio') && !skip(i)) out.push(i);
  });
  return out;
}
export function append<T>(list: readonly T[], more: readonly T[]): { list: T[]; added: number };
export function append<T, K>(list: readonly T[], more: readonly T[], key: (x: T) => K): { list: T[]; added: number };
export function append<T>(
  list: readonly T[],
  more: readonly T[],
  key: (x: T) => unknown = (x) => x,
): { list: T[]; added: number } {
  const have = new Set(list.map(key)),
    out = [...list];
  for (const x of more) {
    const k = key(x);
    if (have.has(k)) continue;
    have.add(k);
    out.push(x);
  }
  return { list: out, added: out.length - list.length };
}
// cur 可为不在列表中的两项间小数（如 1.5），故分别用 floor+1 / ceil-1 取最近项
export function nearestOk(ok: readonly boolean[], cur: number, d: number): number | null {
  if (d > 0) {
    for (let k = Math.max(0, Math.floor(cur) + 1); k < ok.length; k++) if (ok[k]) return k;
  } else for (let k = Math.min(ok.length - 1, Math.ceil(cur) - 1); k >= 0; k--) if (ok[k]) return k;
  return null;
}
export function afterEnd({
  scope = 'list',
  ok = [],
  cur,
}: {
  scope?: PlayScope;
  ok?: readonly boolean[];
  cur: number;
}): AfterEndResult {
  if (scope === 'file') return { type: 'replay' };
  const next = nearestOk(ok, cur, 1);
  if (next != null) return { type: 'next', next };
  if (scope === 'books') return { type: 'onward' };
  const first = nearestOk(ok, -1, 1);
  if (first == null) return { type: 'stop' };
  return first === cur ? { type: 'replay' } : { type: 'next', next: first };
}
export function stepTo({
  scope = 'list',
  ok = [],
  cur,
  d,
}: {
  scope?: PlayScope;
  ok?: readonly boolean[];
  cur: number;
  d: number;
}): StepToResult | null {
  const i = nearestOk(ok, cur, d);
  if (i != null) return { type: 'item', i };
  if (scope === 'books') return { type: 'book' };
  const w = nearestOk(ok, d > 0 ? -1 : ok.length, d);
  return w == null || w === cur ? null : { type: 'item', i: w };
}
export const afterRemove = (ok: readonly boolean[], at: number): number | null =>
  nearestOk(ok, at - 1, 1) ?? nearestOk(ok, -1, 1);
export function runOf<T extends { book: unknown }>(items: readonly T[], k: number): ItemRun | null {
  if (!(k >= 0 && k < items.length)) return null;
  const b = items[k].book;
  let from = k,
    to = k + 1;
  while (from > 0 && items[from - 1].book === b) from--;
  while (to < items.length && items[to].book === b) to++;
  return [from, to];
}
export function runsOf<T extends { book: unknown }>(items: readonly T[]): ItemRun[] {
  const out: ItemRun[] = [];
  items.forEach((x, k) => {
    if (k && x.book === items[k - 1].book) out.at(-1)![1] = k + 1;
    else out.push([k, k + 1]);
  });
  return out;
}
export function moveItem<T extends { book: unknown }>(items: T[], k: number, edge: Edge): T[] {
  const r = runOf(items, k);
  if (!r) return items;
  const to = edge === 'top' ? r[0] : r[1] - 1;
  if (to === k) return items;
  const out = [...items],
    [x] = out.splice(k, 1);
  out.splice(to, 0, x);
  return out;
}
export function moveRun<T extends { book: unknown }>(items: T[], k: number, edge: Edge): T[] {
  const r = runOf(items, k);
  if (!r || (edge === 'top' ? r[0] === 0 : r[1] === items.length)) return items;
  const run = items.slice(r[0], r[1]),
    rest = [...items.slice(0, r[0]), ...items.slice(r[1])];
  return edge === 'top' ? [...run, ...rest] : [...rest, ...run];
}
export const timeOrder =
  <T>(time: (x: T) => number | null | undefined, desc = false, tie: (a: T, b: T) => number = () => 0) =>
  (a: T, b: T): number => {
    const x = time(a),
      y = time(b),
      kx = Number.isFinite(x),
      ky = Number.isFinite(y);
    if (kx !== ky) return kx ? -1 : 1;
    if (kx && x !== y) return desc ? (y as number) - (x as number) : (x as number) - (y as number);
    return tie(a, b);
  };
export function groupBooks<T extends { book: unknown }>(items: T[], cmp: (a: T['book'], b: T['book']) => number): T[] {
  const groups = new Map<T['book'], T[]>();
  for (const x of items) {
    const b = x.book;
    if (!groups.has(b)) groups.set(b, []);
    groups.get(b)!.push(x);
  }
  const out = [...groups.keys()].sort(cmp).flatMap((b) => groups.get(b)!); // 依赖稳定排序保住同 cmp 书的首次出现次序
  return sameOrder(out, items) ? items : out;
}
export function sortWithin<T extends { book: unknown }>(items: T[], cmp: (a: T, b: T) => number): T[] {
  const slots = new Map<T['book'], number[]>();
  items.forEach((x, k) => {
    const b = x.book;
    if (!slots.has(b)) slots.set(b, []);
    slots.get(b)!.push(k);
  });
  const out = [...items];
  for (const ks of slots.values()) {
    const sorted = ks.map((k) => items[k]).sort(cmp);
    ks.forEach((k, j) => (out[k] = sorted[j]));
  }
  return sameOrder(out, items) ? items : out;
}
// 隐藏（不可播）项不参与用户重排，但紧跟原前驱显示项保留相对位置
export function reorderShown<T>(items: T[], shown: (x: T) => boolean, f: (vis: T[]) => T[]): T[] {
  const vis: T[] = [],
    lead: T[] = [],
    after = new Map<T, T[]>();
  for (const x of items) {
    if (shown(x)) {
      vis.push(x);
      after.set(x, []);
    } else if (vis.length) after.get(vis.at(-1)!)!.push(x);
    else lead.push(x);
  }
  const next = f(vis);
  if (next === vis || sameOrder(next, vis)) return items;
  return [...lead, ...next.flatMap((x) => [x, ...after.get(x)!])];
}
export const sameOrder = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);
// 过滤旧版非 runs 结构的坏数据
export function favoritesOf(v: unknown): FavoritePlaylist[] {
  if (!Array.isArray(v)) return [];
  const ok = (s: unknown): s is string => typeof s === 'string' && !!s;
  return v
    .filter(
      (f): f is { id: string; name: string; runs: unknown[] } =>
        !!f && typeof f === 'object' && ok(f.id) && typeof f.name === 'string' && Array.isArray(f.runs),
    )
    .map((f) => ({
      id: f.id,
      name: f.name,
      runs: f.runs
        .filter(
          (r): r is { book: string; pages: unknown[] } =>
            !!r &&
            typeof r === 'object' &&
            ok((r as { book?: unknown }).book) &&
            Array.isArray((r as { pages?: unknown }).pages),
        )
        .map((r) => ({ book: r.book, pages: r.pages.filter(ok) }))
        .filter((r) => r.pages.length),
    }));
}
export const favoriteCount = (f: FavoritePlaylist): number => f.runs.reduce((n, r) => n + r.pages.length, 0);
export const favoriteItems = (f: FavoritePlaylist): FavoriteItemRef[] =>
  f.runs.flatMap((r) => r.pages.map((page) => ({ book: r.book, page })));
export function favoriteRuns(items: readonly FavoriteItemRef[]): PlaylistRun[] {
  const runs: PlaylistRun[] = [];
  for (const { book, page } of items) {
    if (runs.at(-1)?.book === book) runs.at(-1)!.pages.push(page);
    else runs.push({ book, pages: [page] });
  }
  return runs;
}
/** 换算后保留空列表，不自动删除用户建的收藏夹；有改动才返回新列表，否则 null。 */
export function remapFavorites(
  list: readonly FavoritePlaylist[],
  to: (book: BookId) => ReadonlyMap<PageName, PageName | null> | null | undefined,
): FavoritePlaylist[] | null {
  let changed = false;
  const out: FavoritePlaylist[] = [];
  for (const f of list) {
    const before = favoriteItems(f),
      mapped: FavoriteItemRef[] = [];
    for (const x of before) {
      const m = to(x.book);
      if (m === undefined) mapped.push(x);
      else if (m) {
        const page = m.has(x.page) ? m.get(x.page) : x.page;
        if (page != null) mapped.push(page === x.page ? x : { book: x.book, page });
      }
    }
    const items = append([], mapped, (x) => x.book + '\n' + x.page).list;
    if (items.length === before.length && items.every((x, i) => x === before[i])) {
      out.push(f);
      continue;
    }
    changed = true;
    out.push({ ...f, runs: favoriteRuns(items) });
  }
  return changed ? out : null;
}
export function defaultName(base: string, taken: Iterable<string> = []): string {
  const names = new Set(taken);
  if (!names.has(base)) return base;
  for (let n = 2; ; n++) if (!names.has(base + ' (' + n + ')')) return base + ' (' + n + ')';
}
