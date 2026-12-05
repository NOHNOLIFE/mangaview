import type { Place } from '../types/model.ts';
import type { ShelfView } from '../types/prefs.ts';

const LISTS: readonly ShelfView[] = ['shelf', 'library', 'all'];
export const listOf = (view: unknown, last: unknown = 'shelf'): ShelfView =>
  LISTS.includes(view as ShelfView)
    ? (view as ShelfView)
    : LISTS.includes(last as ShelfView)
      ? (last as ShelfView)
      : 'shelf';
export const inList = (book: { place: Place }, list: ShelfView): boolean => list === 'all' || book.place === list;
export function stepBook<T>(
  list: readonly T[],
  cur: T | null | undefined,
  d: number,
  order: (l: T[]) => T[] = (l) => l,
): T | null {
  if (!list.length) return null;
  const i = cur ? list.indexOf(cur) : -1;
  if (i >= 0) return list[(i + d + list.length) % list.length];
  if (!cur) return d < 0 ? list.at(-1)! : list[0];
  const all = order([...list, cur]),
    k = all.indexOf(cur);
  return all[(k + d + all.length) % all.length];
}
export function successor<T>(
  list: readonly T[],
  book: T,
  order: (l: T[]) => T[] = (l) => l,
  gone: ReadonlySet<T> = new Set([book]),
): T | null {
  const all = list.includes(book) ? list : order([...list, book]),
    i = all.indexOf(book);
  for (let j = i + 1; j < all.length; j++) if (!gone.has(all[j]) && all[j] !== book) return all[j];
  for (let j = i - 1; j >= 0; j--) if (!gone.has(all[j]) && all[j] !== book) return all[j];
  return null;
}
// 逐本判断、找到即停（ok 可能按页计算，不对整个列表求值）
export function stepWhere<T>(
  list: readonly T[],
  cur: T | null | undefined,
  d: number,
  ok: (book: T) => boolean,
  order: (l: T[]) => T[] = (l) => l,
): T | null {
  let all = list,
    i = cur ? list.indexOf(cur) : -1;
  if (cur && i < 0) {
    all = order([...list, cur]);
    i = all.indexOf(cur);
  }
  const n = all.length;
  if (!cur) i = d > 0 ? -1 : n;
  for (let k = 1; k <= n; k++) {
    const b = all[(((i + d * k) % n) + n) % n];
    if (b !== cur && ok(b)) return b;
  }
  return null;
}
// 其余书不足 2n 本时两边会重合，每本书至多出现一次并留在更近一侧（同距放右边）；ok 逐本判断、够数即停
export function around<T>(
  list: readonly T[],
  cur: T | null | undefined,
  n: number,
  ok: (book: T) => boolean = () => true,
  order: (l: T[]) => T[] = (l) => l,
): { prev: T[]; next: T[] } {
  const walk: [T[], T[]] = [[], []];
  if (!cur || n <= 0 || !list.length) return { prev: walk[0], next: walk[1] };
  let all = list,
    i = list.indexOf(cur);
  if (i < 0) {
    all = order([...list, cur]);
    i = all.indexOf(cur);
  }
  const m = all.length;
  [-1, 1].forEach((d, side) => {
    for (let k = 1; k < m && walk[side].length < n; k++) {
      const b = all[(((i + d * k) % m) + m) % m];
      if (ok(b)) walk[side].push(b);
    }
  });
  const [left, right] = walk.map((l) => new Map(l.map((b, k): [T, number] => [b, k])));
  return {
    prev: walk[0].filter((b, k) => !((right.get(b) ?? Infinity) <= k)),
    next: walk[1].filter((b, k) => !((left.get(b) ?? Infinity) < k)),
  };
}
