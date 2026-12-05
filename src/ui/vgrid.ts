import { range, cell, groupOf } from '../core/tilegrid.ts';
import type { TileLayout } from '../core/tilegrid.ts';
type VGridEl = HTMLElement & {
  _vk?: string;
  _vg?: string | null;
  _sig?: string;
  _pos?: string;
};
export interface VGridOptions {
  /** 须为定位元素（space 的 offsetTop 以其为基准）。 */
  scroller: HTMLElement;
  space: HTMLElement;
  flat?: boolean;
  gkey?: (g: number) => string;
  group?: (g: number) => HTMLElement;
  gplace?: (el: HTMLElement, g: number) => void;
  ikey(k: number): string | null | undefined;
  item(k: number): HTMLElement;
  isig?: (k: number) => string;
  place?: (el: HTMLElement, k: number) => void;
  keep?: () => Iterable<number>;
  drop?: (el: HTMLElement) => void;
  sized?: boolean;
  extra?: number;
  margin?: number;
}
export interface VGridHandle {
  set(layout: TileLayout | null): void;
  lay(build: (width: number) => TileLayout | null): void;
  paint(): void;
  soon(): void;
  clear(): void;
  refresh(test: (el: HTMLElement) => boolean): void;
  node(k: number): HTMLElement | undefined;
  each(fn: (el: HTMLElement, key: string) => void): void;
  readonly layout: TileLayout | null;
  readonly offset: number;
  readonly width: number;
}

const ALL = 160; // 项数不超过此阈值时全量挂载，避免小列表的虚拟化切换开销
export function vgrid(o: VGridOptions): VGridHandle {
  const { scroller, space } = o,
    items = new Map<string, VGridEl>(),
    groups = new Map<string, VGridEl>();
  let L: TileLayout | null = null,
    off = 0,
    width = 0,
    frame = 0,
    fresh = false; // 数据重排后置位：已不在新数据中的焦点格须摘下（仅保留 .editing）
  const editing = (el: HTMLElement): boolean => el.classList.contains('editing'),
    pinned = (el: HTMLElement): boolean => editing(el) || (!fresh && el.contains(document.activeElement));
  function set(layout: TileLayout | null): void {
    L = layout;
    fresh = true;
    space.style.height = (L ? L.height + (o.extra ?? 0) : 0) + 'px';
    off = space.offsetTop;
  }
  // 设定高度后若滚动条显隐导致宽度变化，按新宽度重排一次
  function lay(build: (width: number) => TileLayout | null): void {
    width = space.clientWidth;
    set(build(width));
    if (space.clientWidth !== width) {
      width = space.clientWidth;
      set(build(width));
    }
  }
  const drop = (key: string, el: VGridEl): void => {
    el.remove();
    items.delete(key);
    o.drop?.(el);
  };
  // 仅在顺序变化时调整 DOM（跳过无 _vk 的组头），连续新元素合并成单次 DocumentFragment 插入以减少样式重算
  function order(parent: HTMLElement, wanted: VGridEl[]): void {
    const skip = (n: ChildNode | null): ChildNode | null => {
      while (n && (n as VGridEl)._vk === undefined) n = n.nextSibling;
      return n;
    };
    let cur = skip(parent.firstChild),
      run: VGridEl[] = [];
    const flush = (): void => {
      if (run.length === 1) parent.insertBefore(run[0], cur);
      else if (run.length) {
        const f = document.createDocumentFragment();
        f.append(...run);
        parent.insertBefore(f, cur);
      }
      run = [];
    };
    for (const el of wanted) {
      if (el === cur) {
        flush();
        cur = skip(cur.nextSibling);
      } else run.push(el);
    }
    flush();
  }
  const at = (el: VGridEl, x: number, y: number, w: number, h: number | null): void => {
    const k = x + ',' + y + ',' + w + ',' + h;
    if (el._pos === k) return;
    el._pos = k;
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.style.width = w + 'px';
    if (h != null) el.style.height = h + 'px';
  };
  function paint(): void {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!L || !scroller.clientHeight) return;
    const H = scroller.clientHeight,
      top = scroller.scrollTop - off,
      m = (o.margin ?? 1) * H,
      seen = L.total <= ALL ? range(L, -Infinity, Infinity) : range(L, top - m, top + H + m),
      want = new Set(seen.items);
    for (const k of o.keep?.() ?? []) if (k >= 0 && k < L.total) want.add(k);
    const byGroup = new Map<number, Array<[number, string]>>(seen.groups.map((g) => [g, []])),
      keys = new Map<string, number>();
    for (const k of [...want].sort((a, b) => a - b)) {
      const key = o.ikey(k);
      if (key == null) continue;
      const g = groupOf(L, k);
      let list = byGroup.get(g);
      if (!list) byGroup.set(g, (list = []));
      list.push([k, key]);
      keys.set(key, k);
    }
    const held = new Set<string>();
    for (const [key, el] of items)
      if (!keys.has(key)) {
        if (pinned(el)) {
          if (el._vg != null) held.add(el._vg);
        } else drop(key, el);
      }
    const gkeys = new Map<string, number>();
    if (!o.flat && o.gkey) for (const g of byGroup.keys()) gkeys.set(o.gkey(g), g);
    for (const [gk, el] of groups)
      if (!gkeys.has(gk) && !held.has(gk)) {
        el.remove();
        groups.delete(gk);
      }
    const gEls: VGridEl[] = [];
    for (const g of [...byGroup.keys()].sort((a, b) => a - b)) {
      let parent: VGridEl = space,
        gk: string | null = null;
      if (!o.flat && o.gkey && o.group) {
        gk = o.gkey(g);
        let gp = groups.get(gk);
        if (!gp) {
          gp = o.group(g);
          gp._vk = gk;
          groups.set(gk, gp);
        }
        parent = gp;
        const G = L.groups[g];
        if (parent._pos !== G.y + ',' + G.h) {
          parent._pos = G.y + ',' + G.h;
          parent.style.top = G.y + 'px';
          parent.style.height = G.h + 'px';
        }
        o.gplace?.(parent, g);
        gEls.push(parent);
      }
      const els: VGridEl[] = [];
      for (const [k, key] of byGroup.get(g)!) {
        let el: VGridEl | undefined = items.get(key);
        // 仅在数据重排后校验内容签名，普通滚动时保留已挂载的格子
        if (el && fresh && o.isig && el._sig !== o.isig(k) && !pinned(el)) {
          drop(key, el);
          el = undefined;
        }
        if (!el) {
          el = o.item(k);
          el._vk = key;
          el._sig = o.isig?.(k);
          items.set(key, el);
        }
        el._vg = gk;
        const c = cell(L, k, g);
        at(el, c.x, c.y, c.w, o.sized ? c.h : null);
        o.place?.(el, k);
        els.push(el);
      }
      order(parent, els);
    }
    if (!o.flat) order(space, gEls);
    fresh = false;
  }
  const soon = (): void => {
    if (!frame) frame = requestAnimationFrame(paint);
  };
  scroller.addEventListener('scroll', soon, { passive: true });
  function clear(): void {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const [key, el] of items) drop(key, el);
    for (const el of groups.values()) el.remove();
    groups.clear();
    L = null;
    space.style.height = '';
  }
  return {
    set,
    lay,
    paint,
    soon,
    clear,
    refresh(test) {
      for (const [key, el] of items) if (test(el) && !pinned(el)) drop(key, el);
      paint();
    },
    node(k) {
      if (!L || k < 0 || k >= L.total) return undefined;
      const key = o.ikey(k);
      return key == null ? undefined : items.get(key);
    },
    each: (fn) => items.forEach(fn),
    get layout() {
      return L;
    },
    get offset() {
      return off;
    },
    get width() {
      return width;
    },
  };
}
