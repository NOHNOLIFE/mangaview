import type { Book } from '../types/model.ts';
import type { TileLayout } from '../core/tilegrid.ts';
import type { Tier } from '../core/tilespec.ts';
import type { FoldGroup, FoldRunItem, FoldedEntry, MarkHideFn, MarkItem } from './types.ts';
import type { MarkTileEl, MarksShared } from './bookmarks.ts';
import { vgrid as _vgrid } from '../ui/vgrid.ts';
import { setCur, setTier } from '../ui/tilekit.ts';
import { cell } from '../core/tilegrid.ts';
import { folds } from './list.ts';

export type GridEntry = MarkItem | FoldGroup<FoldRunItem>;
export interface GridItemRef {
  book: Book | null;
  e: GridEntry | undefined;
}
export interface VGridOptions<T extends HTMLElement = MarkTileEl> {
  scroller: HTMLElement;
  space: HTMLElement;
  flat?: boolean;
  gkey?: (g: number) => string;
  group?: (g: number) => HTMLElement;
  gplace?: (el: HTMLElement, g: number) => void;
  ikey: (k: number) => string | null;
  isig?: (k: number) => string;
  item: (k: number) => T;
  place?: (el: T, k: number) => void;
  keep?: () => number[];
  drop?: (el: T) => void;
  sized?: boolean;
  extra?: number;
  margin?: number;
}
export interface VGrid<T extends HTMLElement = MarkTileEl> {
  set(layout: TileLayout | null): void;
  lay(build: (width: number) => TileLayout | null): void;
  paint(): void;
  soon(): void;
  clear(): void;
  refresh(test: (el: T) => boolean): void;
  node(k: number): T | undefined;
  each(fn: (el: T) => void): void;
  readonly layout: TileLayout | null;
  readonly offset: number;
  readonly width: number;
}
const vgrid = _vgrid as <T extends HTMLElement = MarkTileEl>(o: VGridOptions<T>) => VGrid<T>;

export interface MarkGridOptions {
  scroller: HTMLElement;
  space: HTMLElement;
  root?: HTMLElement;
  flat?: boolean;
  gkey?: (g: number) => string;
  group?: (g: number) => HTMLElement;
  gplace?: (el: HTMLElement, g: number) => void;
  withBook?: boolean;
  at: (k: number) => GridItemRef;
}
export interface MarkGrid {
  vg: VGrid<MarkTileEl>;
  near: number;
  seen(k: number): boolean;
  center(top: number, h: number): void;
  browsing(): boolean;
  rest(): void;
  tier(w: number): Tier;
  mark(k: number): boolean;
}

// 书签列表的共用部分（书签面板 panel.ts、书架书签栏 dock.ts；书架书签栏的跨书折叠块 list.ts crossFolds 的项自带书，at 给出它第一项所在的书）：虚拟挂载的格子（ui/vgrid.ts，排布 core/tilegrid.ts）的键、内容签名、新建与复用、
// 最近书签（当前标记，is-cur 环，ui/tilekit.ts setCur）的更新与定位、「用户刚手动浏览过列表」的判断、折叠块的合并（折叠块占一格）。两个列表只留各自的数据来源（哪些书、怎么分组）与外壳。
// 全屏书架书签（reader/overview-marks.ts）是选项列表，不走这里，只共用 tile.ts 的格子与折叠块。
export const BROWSE = 1500; // 手动滚动列表后这段时间内不自动定位
// 用户主动跳转（点书签、F / Enter 跳到下一个，dock.ts 的 markDock 在每次跳转时调用 jumped）后这段时间内，最近书签换到的新格子播一次内光（setCur 的 flash）；
// 被动跟随阅读位置、格子刚挂载、滚动中都不播。
const FLASH = 1500;
let jumpAt = -Infinity;
export const jumped = (): void => {
  jumpAt = performance.now();
};
const fresh = (): boolean => performance.now() - jumpAt < FLASH;
// 这一格是不是最近书签：只在变化时改类（setCur）；第一次定位的格子（刚挂载）不播内光。
function cur(el: MarkTileEl | undefined, on: boolean, flash = false): void {
  if (!el) return;
  if (el._cur === undefined) {
    el._cur = on;
    if (on) setCur(el, true, { aria: 'location' });
    return;
  }
  if (el._cur === on) return;
  el._cur = on;
  setCur(el, on, { aria: 'location', flash: on && flash });
}

// 项的键：书 + 书签 id，折叠块以它第一个书签为键（跨书折叠块的项带 .book，书取第一项所在的书）。
export function ikey(book: Book, e: GridEntry): string;
export function ikey(book: Book | null | undefined, e: GridEntry | null | undefined): string | null;
export function ikey(book: Book | null | undefined, e: GridEntry | null | undefined): string | null {
  if (!e) return null;
  const f = e.fold?.[0];
  return (f?.book ?? book)!.id + (f ? '/fold/' + f.bm.id : '/' + (e as MarkItem).bm.id);
}
// 最近书签 r（{book, id}）是不是这一项（在折叠块里时是这个折叠块；跨书折叠块里的项带 .book，要书也对得上）。
export const isNear = (r: { book?: Book | null; id: string }): ((e: GridEntry) => boolean) => {
  const is = (e: FoldRunItem): boolean => e.bm.id === r.id && (!e.book || !r.book || e.book === r.book);
  return (e) => (e.fold ? e.fold.some(is) : is(e));
};
// 折叠生效时（hide 为 tile.ts 的 hides）连续被折叠的项合成折叠块，没有被折叠的项时原样返回。
export const withFolds = (all: MarkItem[], hide: MarkHideFn | null | undefined): FoldedEntry<MarkItem>[] =>
  hide && all.some(hide) ? folds(all, hide) : all;

// o：{scroller, space, flat?, gkey? / group? / gplace?（分组，同 vgrid）, withBook 格子上带书名,
//   at(k) → {book, e} 第 k 项所在的书与列表项（没有为 e 空）, tier 格子宽度算出后切列表根的档位（见 tier）}。返回 {vg, near, seen, center, browsing, rest, mark, tier}。
export function markGrid(S: MarksShared, o: MarkGridOptions): MarkGrid {
  let near = -1; // 最近书签那一项的序号（在折叠块里时是折叠块的序号；没有为 -1）
  const vg = vgrid<MarkTileEl>({
    scroller: o.scroller,
    space: o.space,
    flat: o.flat,
    gkey: o.gkey,
    group: o.group,
    gplace: o.gplace,
    ikey(k) {
      const { book, e } = o.at(k);
      return ikey(book, e);
    },
    isig(k) {
      const { book, e } = o.at(k);
      return e!.fold ? S.foldSig(book!, e!.fold) : S.tileSig(book!, e!, o.withBook);
    },
    item(k) {
      const { book, e } = o.at(k);
      return e!.fold ? S.foldItem(book!, e!.fold, 'bm-fold') : S.tile(book!, e!, o.withBook);
    },
    place: (el, k) => cur(el, k === near, fresh()),
    keep: () => [near],
    drop: S.release,
  });
  let browsedAt = -Infinity;
  for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const)
    o.scroller.addEventListener(
      type,
      () => {
        browsedAt = performance.now();
      },
      { passive: true },
    );
  // 第 k 项是否完整地在列表的可见范围内（按排布数据算，不读元素）。
  function seen(k: number): boolean {
    const { top, h } = cell(vg.layout!, k),
      y = top + vg.offset;
    return y >= o.scroller.scrollTop && y + h <= o.scroller.scrollTop + o.scroller.clientHeight;
  }
  return {
    vg,
    get near() {
      return near;
    },
    set near(k: number) {
      near = k;
    },
    seen,
    // 把列表里 top 起、高 h 的一段滚到居中（已完整可见就不动）；只滚动列表本身。
    center(top: number, h: number) {
      const y = top + vg.offset,
        H = o.scroller.clientHeight,
        s = o.scroller;
      if (y < s.scrollTop || y + h > s.scrollTop + H) s.scrollTop = y - Math.max(0, (H - h) / 2);
    },
    // 用户刚手动滚动 / 操作过列表：不抢它的滚动位置。
    browsing: () => performance.now() - browsedAt < BROWSE,
    rest() {
      browsedAt = -Infinity;
    },
    // 档位：在列表本来就要重算列宽的地方调用（排布之后，w 为格子宽度）；变了才写列表根的 data-tier。
    tier: (w: number): Tier => setTier(o.root ?? o.scroller, w),
    // 当前标记换到第 k 项：只改前后两个格子；返回新的一项是否该滚进可见范围（不在可见范围内）。
    mark(k: number): boolean {
      if (k === near) return false;
      cur(vg.node(near), false);
      near = k;
      const el = vg.node(k);
      cur(el, true, fresh());
      return k >= 0 && (!el || !seen(k));
    },
  };
}
