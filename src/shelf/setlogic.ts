// 书架预设的纯逻辑（不含界面，见 shelfsets.ts；tests/core/setlogic.test.mjs 覆盖）：
// 书架预设存的是书架里有哪些书和它们的顺序（书的 id，按显示顺序）。
//   书 = {id, place, expired}，按显示顺序给出：过期书不参与（应用时不动、比较时不算），place 不是 'library' 的算在书架里；预设里已不存在的书忽略。
//   shelfIds(书) → 书架里的书的 id（按给出的顺序）；plan(书, 预设的 ids) → {toShelf, toLibrary} 应用预设要移动的书的 id；
//   sameShelf(书, ids) → 书架里正好是这个预设的书（plan 为空，不看顺序）；sameOrder(书, ids) → 书架里的书的先后也与预设相同；
//   savedAs(书, 预设列表) → 与当前书架的书相同的第一个预设。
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
// 读入存储里的书架预设：坏数据跳过，名称修整，ids 去重、只留字符串。
export const cleanSets = (v: unknown): ShelfSet[] =>
  cleanList(v, (p) => ({
    ids: [...new Set((Array.isArray(p.ids) ? p.ids : []).filter((x): x is string => typeof x === 'string'))],
  }));
