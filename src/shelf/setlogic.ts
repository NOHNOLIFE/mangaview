// 书架预设纯逻辑（过期书不参与预设比较与移动）。
import type { BookId, Place, ShelfSet } from '../types/model.ts';
import { cleanList } from './presetstore.ts';

export interface SetBook {
  id: BookId;
  place?: Place;
  expired?: boolean;
}
export interface SetPlan {
  toShelf: BookId[];
  toLibrary: BookId[];
}

const live = (list: readonly (SetBook | null | undefined)[]): SetBook[] =>
  list.filter((b): b is SetBook => !!b && !b.expired);
const onShelf = (b: SetBook): boolean => b.place !== 'library';
export const shelfIds = (list: readonly (SetBook | null | undefined)[]): BookId[] =>
  live(list)
    .filter(onShelf)
    .map((b) => b.id);
export function plan(list: readonly (SetBook | null | undefined)[], ids: readonly BookId[]): SetPlan {
  const want = new Set(ids),
    toShelf: BookId[] = [],
    toLibrary: BookId[] = [];
  for (const b of live(list))
    if (want.has(b.id) && !onShelf(b)) toShelf.push(b.id);
    else if (!want.has(b.id) && onShelf(b)) toLibrary.push(b.id);
  return { toShelf, toLibrary };
}
export function sameShelf(list: readonly (SetBook | null | undefined)[], ids: readonly BookId[]): boolean {
  const p = plan(list, ids);
  return !p.toShelf.length && !p.toLibrary.length;
}
export function sameOrder(list: readonly (SetBook | null | undefined)[], ids: readonly BookId[]): boolean {
  const on = shelfIds(list),
    have = new Set(on),
    want = ids.filter((id) => have.has(id));
  return want.length === on.length && want.every((id, i) => id === on[i]);
}
export const savedAs = <T extends { ids: readonly BookId[] }>(
  list: readonly (SetBook | null | undefined)[],
  sets: readonly T[],
): T | null => sets.find((s) => sameShelf(list, s.ids)) ?? null;
export const cleanSets = (v: unknown): ShelfSet[] =>
  cleanList(v, (p) => ({
    ids: [...new Set((Array.isArray(p.ids) ? p.ids : []).filter((x): x is string => typeof x === 'string'))],
  }));
