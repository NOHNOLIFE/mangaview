// 播放列表（含整理顺序、置顶 / 置底、收藏）的纯逻辑，不碰界面和存储（media/queue*.mjs 调用，tests/core/playlist.test.mjs 覆盖）。
// 时间范围的播放（起播、定位、播完）在 core/timeline.ts 与 media/sections.ts，「没有当前曲目时的上一个 / 下一个媒体」在 core/sections.ts。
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

// ---- 播放列表（后台播放，media/queue.ts）：有序的项（书 + 文件，可以跨书），只在本窗口内存里。
// 下面的函数按项在列表里的序号工作：ok[k] 为第 k 项可接续（没有被过滤、播得了），cur 为当前曲目的序号
// （不在列表里时可以是两项之间的小数，如 1.5 表示在第 1、2 项之间）。
// 循环范围（运行时类偏好 'playScope'）：'file' 单文件 | 'list' 列表（默认）| 'books' 跨书，都循环；不认识的值读作列表。
export const SCOPES: readonly PlayScope[] = ['file', 'list', 'books'];
export const scopeOf = (v: unknown): PlayScope => (SCOPES.includes(v as PlayScope) ? (v as PlayScope) : 'list');
// 播放器面板的循环范围按钮按 SCOPES 的顺序轮换（ui/cycle.ts）。
// 过滤（运行时类偏好）：类型 'playTypes'（音频、视频，可多选，全不选即不限；读入时只留认识的值，按固定顺序）、
// 「只含书签」'playMarked'（文件上至少有一个书签）。被过滤的项留在列表里，只是接续、上一个 / 下一个跳过它们。
const KINDS: readonly MediaKind[] = ['audio', 'video'];
export const typesOf = (v: unknown): MediaKind[] => (Array.isArray(v) ? KINDS.filter((k) => v.includes(k)) : []);
export const typeOk = (types: readonly MediaKind[], kind: PageKind): boolean =>
  !types.length || types.includes(kind as MediaKind);
// 类型开关：切换其中一种，结果按固定顺序。
export const toggleType = (types: unknown, kind: MediaKind): MediaKind[] =>
  typesOf(typesOf(types).includes(kind) ? typesOf(types).filter((k) => k !== kind) : [...typesOf(types), kind]);
export const markedOf = (v: unknown): boolean => v === true;
// 一项是否通过过滤：kind 为它的类型，n 为它上面的书签数。
export const passes = ({ types = [], marked = false }: PlaylistFilter, kind: PageKind, n = 0): boolean =>
  typeOk(types, kind) && (!marked || n > 0);
// 有没有过滤生效。
export const filtering = ({ types = [], marked = false }: PlaylistFilter): boolean => types.length > 0 || !!marked;
// 一项的书签情况：m 为该页的书签汇总（marks/list.ts pageMarks 的一项，没有为 undefined）。
// 'mark' 有书签 | 'none' 没有。
export const markKind = (m: { n?: number } | null | undefined): MarkKind => (m?.n ? 'mark' : 'none');
// 带时间范围的项在文件名后显示的范围（如 1:20–3:45，起点省略为 0:00、终点未知时只有「起点–」）；没有范围为空串。
export function rangeText(page: Pick<Page, 'a' | 'b' | 'd'> | null | undefined): string {
  const c = clipOf(page);
  return c ? clock(c.a) + '–' + (Number.isFinite(c.b) ? clock(c.b) : '') : '';
}
// 一本书里能放进列表的页：kinds 为各页的类型（'image' | 'video' | 'audio'），skip(i) 为不列入的页（播不了的）；返回按页序的页序号。
export function mediaOf(kinds: readonly PageKind[], skip: (i: number) => boolean = () => false): number[] {
  const out: number[] = [];
  kinds.forEach((k, i) => {
    if ((k === 'video' || k === 'audio') && !skip(i)) out.push(i);
  });
  return out;
}
// 追加：list 后面按顺序接上 more 里还没有的项（key 判断是否同一项，more 里重复的也只接一次）。返回 {list, added}。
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
// cur 之后（d 为 1）/ 之前（d 为 -1）最近的可接续项的序号，没有为 null。
export function nearestOk(ok: readonly boolean[], cur: number, d: number): number | null {
  if (d > 0) {
    for (let k = Math.max(0, Math.floor(cur) + 1); k < ok.length; k++) if (ok[k]) return k;
  } else for (let k = Math.min(ok.length - 1, Math.ceil(cur) - 1); k >= 0; k--) if (ok[k]) return k;
  return null;
}
// 当前曲目播完之后。返回 {type, next?}：'replay' 重播它（单文件循环，或列表里只有它可接续）；'next' 播第 next 项；
// 'onward' 列表播完、进入下一本（跨书循环，由调用方找阅读列表里末项所在书的下一本）；'stop' 没有可接续的项。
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
// 上一个 / 下一个（d 为 ±1）：按列表顺序跳过不可接续的项。返回 {type: 'item', i} 切到第 i 项；在列表一端时，单文件、列表范围首尾相接，
// 跨书范围为 {type: 'book'}（由调用方进入上一本 / 下一本）；没有别的项可切换时为 null。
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
// 移除当前曲目之后播哪一项：ok 为移除之后的列表，at 为被移除的项原来的序号。取它后面最近的可接续项，后面没有时从头找；都没有为 null。
export const afterRemove = (ok: readonly boolean[], at: number): number | null =>
  nearestOk(ok, at - 1, 1) ?? nearestOk(ok, -1, 1);
// ---- 整理顺序与置顶 / 置底（一次性：只排这一次，之后顺序保持；media/queue.ts）。项的 book 为它所在的书；
// 「一段」是列表里连续的同一本书的项（列表跨多本书时每段前有一行书名小标题，core/deck.ts listRows）。都返回新数组，没有变化时返回原数组。
// 第 k 项所在的一段 [from, to)；k 不在列表里为 null。
export function runOf<T extends { book: unknown }>(items: readonly T[], k: number): ItemRun | null {
  if (!(k >= 0 && k < items.length)) return null;
  const b = items[k].book;
  let from = k,
    to = k + 1;
  while (from > 0 && items[from - 1].book === b) from--;
  while (to < items.length && items[to].book === b) to++;
  return [from, to];
}
// 各段 [[from, to), …]，按列表顺序。
export function runsOf<T extends { book: unknown }>(items: readonly T[]): ItemRun[] {
  const out: ItemRun[] = [];
  items.forEach((x, k) => {
    if (k && x.book === items[k - 1].book) out.at(-1)![1] = k + 1;
    else out.push([k, k + 1]);
  });
  return out;
}
// 置顶 / 置底：第 k 项移到它所在的一段的最前（edge 'top'）/ 最后（'bottom'），不离开这一段。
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
// 整本书置顶 / 置底：第 k 项所在的一段整个移到列表的最前 / 最后（段内的先后不变）。
export function moveRun<T extends { book: unknown }>(items: T[], k: number, edge: Edge): T[] {
  const r = runOf(items, k);
  if (!r || (edge === 'top' ? r[0] === 0 : r[1] === items.length)) return items;
  const run = items.slice(r[0], r[1]),
    rest = [...items.slice(0, r[0]), ...items.slice(r[1])];
  return edge === 'top' ? [...run, ...rest] : [...rest, ...run];
}
// 按时间整理（文件的修改时间、书的文件夹时间）：time(x) 取时间（未知为非有限数），desc 为反序（新的在前）；
// 时间未知的排在最后，相同或都未知时按 tie。读盘取时间由调用方先做完再一次排好。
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
// 整理书的顺序：同一本书的项归并成连续的一段（段内保持原来的先后），各段按 cmp(书a, 书b) 排列，相同时按在列表里第一次出现的先后。
export function groupBooks<T extends { book: unknown }>(items: T[], cmp: (a: T['book'], b: T['book']) => number): T[] {
  const groups = new Map<T['book'], T[]>();
  for (const x of items) {
    const b = x.book;
    if (!groups.has(b)) groups.set(b, []);
    groups.get(b)!.push(x);
  }
  const out = [...groups.keys()].sort(cmp).flatMap((b) => groups.get(b)!); // sort 是稳定的：相同的保持第一次出现的先后
  return sameOrder(out, items) ? items : out;
}
// 整理文件顺序：每本书的项只在它们原来占的位置之间重排（按 cmp(项a, 项b)，相同时保持原来的先后），各书占的位置不变。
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
// 只重排显示出来的项（shown 为真；播不了的项留在列表里但不显示）：f(显示的项) → 重排后的数组；
// 不显示的项跟在原来它前面最近的那个显示的项之后（前面没有的留在最前）。f 没有改动时返回原数组。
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
// ---- 收藏列表（media/queuefav.ts，存在 localStorage 的 'playlists'，属于用户数据，随备份导出）：
// [{id, name, runs: [{book: 书的 id, pages: [页名…]}]}]——连续的同一本书的项合成一段，书 id 只写一次（紧凑；与列表里的「一段」同一个概念，runsOf）。
// 读入时只留格式正确的，坏数据跳过（旧版的逐项 items 格式不再认，读作坏数据）。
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
// 收藏的项数。
export const favoriteCount = (f: FavoritePlaylist): number => f.runs.reduce((n, r) => n + r.pages.length, 0);
// 收藏展开成项 [{book: 书的 id, page: 页名}]（按顺序）。
export const favoriteItems = (f: FavoritePlaylist): FavoriteItemRef[] =>
  f.runs.flatMap((r) => r.pages.map((page) => ({ book: r.book, page })));
// 项 [{book: 书的 id, page: 页名}] 折成段（连续的同一本书合成一段），favoriteItems 的逆。
export function favoriteRuns(items: readonly FavoriteItemRef[]): PlaylistRun[] {
  const runs: PlaylistRun[] = [];
  for (const { book, page } of items) {
    if (runs.at(-1)?.book === book) runs.at(-1)!.pages.push(page);
    else runs.push({ book, pages: [page] });
  }
  return runs;
}
// 收藏里的项换算（书被删除、启用新文件包后页名变了；media/queuefav.ts）：to(书 id) 为 null 时这本书的项全部去掉，
// 为 Map（页名 → 新页名）时按它换算（换成 null 的去掉、表里没有的不变），为 undefined 时不变。换算后同一收藏里重复的项只留第一个，
// 相邻的同书段合并；原来有项、换算后一项不剩的收藏整个去掉。返回新的收藏列表，没有变化时为 null。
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
    if (items.length) out.push({ ...f, runs: favoriteRuns(items) });
  }
  return changed ? out : null;
}
// 收藏的默认名：base（列表第一项所在的书名），与已有的名称重复时加上序号「base (2)」「base (3)」…
export function defaultName(base: string, taken: Iterable<string> = []): string {
  const names = new Set(taken);
  if (!names.has(base)) return base;
  for (let n = 2; ; n++) if (!names.has(base + ' (' + n + ')')) return base + ' (' + n + ')';
}
