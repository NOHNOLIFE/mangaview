// 位次是用户数据，仅在明确整理/移动/应用预设时改变（数字越大越靠前）。
export const SORTS = ['addedNew', 'addedOld', 'folderNew', 'folderOld', 'nameAsc', 'nameDesc'] as const;
export type ShelfSortKind = (typeof SORTS)[number];
export interface Rankable {
  rank?: number;
  added?: number;
  folderTime?: number;
}
export const rankOf = (b: Rankable): number =>
  Number.isFinite(b.rank) ? b.rank! : Number.isFinite(b.added) ? b.added! : 0;
export const byRank =
  <T extends Rankable>(tie: (a: T, b: T) => number = () => 0) =>
  (a: T, b: T): number =>
    rankOf(b) - rankOf(a) || tie(a, b);
export function arrange<T extends Rankable>(list: readonly T[]): Array<[T, number]> {
  const slots = list.map(rankOf).sort((a, b) => b - a);
  for (let i = 1; i < slots.length; i++) if (slots[i] >= slots[i - 1]) slots[i] = slots[i - 1] - 1;
  return list.map((b, i): [T, number] => [b, slots[i]]).filter(([b, r]) => b.rank !== r);
}
export function topRank(all: Iterable<Rankable>, now = Date.now()): number {
  let max = -Infinity;
  for (const b of all) max = Math.max(max, rankOf(b));
  return Math.max(now, max + 1);
}
export function lift<T extends Rankable>(
  list: readonly T[],
  all: Iterable<Rankable>,
  now = Date.now(),
): Array<[T, number]> {
  if (!list.length) return [];
  const moving = new Set<Rankable>(list);
  let max = -Infinity;
  for (const b of all) if (!moving.has(b)) max = Math.max(max, rankOf(b));
  if (list.every((b, i) => rankOf(b) > max && (!i || rankOf(b) < rankOf(list[i - 1])))) return [];
  const top = Math.max(now, max + list.length);
  return list.map((b, i): [T, number] => [b, top - i]);
}
export function sorter<T extends Rankable>(
  kind: ShelfSortKind,
  name: (a: T, b: T) => number = () => 0,
): (a: T, b: T) => number {
  const num =
    (key: 'added' | 'folderTime', dir: number) =>
    (a: T, b: T): number => {
      const va = a[key],
        vb = b[key],
        ka = Number.isFinite(va),
        kb = Number.isFinite(vb);
      return ka !== kb ? (ka ? -1 : 1) : ka && va !== vb ? dir * (va! - vb!) : name(a, b);
    };
  return {
    addedNew: num('added', -1),
    addedOld: num('added', 1),
    folderNew: num('folderTime', -1),
    folderOld: num('folderTime', 1),
    nameAsc: name,
    nameDesc: (a: T, b: T) => name(b, a),
  }[kind];
}
