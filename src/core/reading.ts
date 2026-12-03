// 阅读列表的纯规则（reader/session.ts 调用，tests/core/reading.test.mjs 覆盖）。
// 阅读列表 = 书架页当前选中的页签（书架 / 书库 / 全部；选中「过期书籍」时沿用之前选中的页签）里、符合书架页筛选条件的书，按书架页里的顺序（书的位次，shelf/order.ts）排列，
// 过期书不在其中。上一本 / 下一本、跨书运行、书签快捷键跨书、书架书签列表、删除当前书后切到哪本都按它。
// order：按书的位次排好一组书（ctx.orderBooks），用来确定不在列表里的书“按顺序应在的位置”。
import type { Place } from '../types/model.ts';
import type { ShelfView } from '../types/prefs.ts';

const LISTS: readonly ShelfView[] = ['shelf', 'library', 'all'];
// 页签 view 对应的列表；last：之前选中的书架 / 书库 / 全部页签。
export const listOf = (view: unknown, last: unknown = 'shelf'): ShelfView =>
  LISTS.includes(view as ShelfView)
    ? (view as ShelfView)
    : LISTS.includes(last as ShelfView)
      ? (last as ShelfView)
      : 'shelf';
// 书是否在列表 list 的范围里（与书架页各页签显示的书一致，过期另判）。
export const inList = (book: { place: Place }, list: ShelfView): boolean => list === 'all' || book.place === list;
// 上一本 / 下一本（d = -1 / 1），首尾循环；没有当前书时从列表的头 / 尾开始。
// 当前书不在列表里（被筛选掉、在别的页签里）：从它按顺序应在的位置走到最近的一本。列表为空时为 null。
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
// 删除当前书 book 后切到哪本：列表里原顺序的下一本，没有则上一本；gone 为一起删除的书（批量删除），都跳过；都没有时为 null（列表空了）。
// book 不在列表里时按它应在的位置找前后。list 是删除前的阅读列表。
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
// 只在符合条件的书之间切换（折叠规则生效时的上一本 / 下一本、开始自动滚动时找下一本，ctx.fold.next）：从 cur 往 d 方向（首尾循环）
// 逐本找第一本 ok 的书，不含 cur 自己；cur 不在列表里时从它按顺序应在的位置开始，没有 cur 时从列表的头 / 尾开始。没有为 null。
// 逐本判断、找到即停（ok 可能要按页计算，不对整个列表求值）。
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
// 保险区的一整行封面（reader/zones.ts）：当前书 cur 两侧各至多 n 本，prev 由近到远是「往前」的书、next 由近到远是「往后」的书；
// next[k - 1] 就是连按 k 次「下一本」会到的书（同一套规则：list 为阅读列表，ok 为折叠规则生效时的 fits，首尾循环），prev 同理是连按「上一本」。
// 整行里每本书至多出现一次、不绕回 cur：其余的书不够 2n 本时，两边走到的书会重合，重合的放在离它近的那一边（同样远时放右边）。
// 只往两边各走所需的本数，ok 逐本判断、够数即停，不对整个列表求值。cur 不在列表里时从它按顺序应在的位置（order）开始；没有 cur 或列表为空时两侧都为空。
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
