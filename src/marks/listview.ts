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

export const BROWSE = 1500; // 手动操作列表后暂停自动定位的时长（ms）
// 仅主动跳转后的一段时间内允许新格子播内光；被动跟随、刚挂载和滚动中不播
const FLASH = 1500;
let jumpAt = -Infinity;
export const jumped = (): void => {
  jumpAt = performance.now();
};
const fresh = (): boolean => performance.now() - jumpAt < FLASH;
// 刚挂载（_cur 未初始化）时不播内光，仅状态切换时闪烁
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

export function ikey(book: Book, e: GridEntry): string;
export function ikey(book: Book | null | undefined, e: GridEntry | null | undefined): string | null;
export function ikey(book: Book | null | undefined, e: GridEntry | null | undefined): string | null {
  if (!e) return null;
  const f = e.fold?.[0];
  return (f?.book ?? book)!.id + (f ? '/fold/' + f.bm.id : '/' + (e as MarkItem).bm.id);
}
export const isNear = (r: { book?: Book | null; id: string }): ((e: GridEntry) => boolean) => {
  const is = (e: FoldRunItem): boolean => e.bm.id === r.id && (!e.book || !r.book || e.book === r.book);
  return (e) => (e.fold ? e.fold.some(is) : is(e));
};
export const withFolds = (all: MarkItem[], hide: MarkHideFn | null | undefined): FoldedEntry<MarkItem>[] =>
  hide && all.some(hide) ? folds(all, hide) : all;

export function markGrid(S: MarksShared, o: MarkGridOptions): MarkGrid {
  let near = -1;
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
  // 按排布坐标判断，不触发 DOM 布局读取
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
    center(top: number, h: number) {
      const y = top + vg.offset,
        H = o.scroller.clientHeight,
        s = o.scroller;
      if (y < s.scrollTop || y + h > s.scrollTop + H) s.scrollTop = y - Math.max(0, (H - h) / 2);
    },
    browsing: () => performance.now() - browsedAt < BROWSE,
    rest() {
      browsedAt = -Infinity;
    },
    tier: (w: number): Tier => setTier(o.root ?? o.scroller, w),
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
