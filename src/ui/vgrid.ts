import { range, cell, groupOf } from '../core/tilegrid.ts';
import type { TileLayout } from '../core/tilegrid.ts';
// 分组格子列表的虚拟挂载（书签面板、书架书签栏、全屏书架书签共用；排布见 core/tilegrid.ts）：只为视窗上下各约一屏内的分组与格子建元素，
// 滚出范围的摘下丢弃，节点数、读缩略图只与可见范围成正比，与总数无关。格子按键复用（内容签名变了才重建），新建的按列表顺序插入
// （DOM 顺序与列表顺序一致，已建的不移动），正在改名（.editing）或含焦点的格子、keep 指定的项（选中项、最近书签）始终挂着。
// o：{scroller 滚动容器（须是定位元素，space 的 offsetTop 以它为准）, space 列表内容（排布的原点，高度在这里设定）,
//   flat 只有一组、格子直接放进 space（书签面板）, gkey(g) / group(g) / gplace(el, g) 组的键、新建、每次定位后的更新,
//   ikey(k) / item(k) / isig(k) / place(el, k) 项的键（null 为跳过）、新建、内容签名、每次定位后的更新,
//   keep() 始终挂着的项, drop(el) 摘下时调用, sized 格子高度也在这里设定（否则按 CSS 的 aspect-ratio）,
//   extra space 高度另加的像素（它自己的内边距，border-box）, margin 视窗上下各挂多少屏（默认 1）}。
// 项数不超过 ALL 的小列表全部建出。
type VGridEl = HTMLElement & {
  _vk?: string;
  _vg?: string | null;
  _sig?: string;
  _pos?: string;
};
export interface VGridOptions {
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

const ALL = 160; // 项数不超过它时全部建出（小列表与原先完全相同），更多时才只建可见范围
export function vgrid(o: VGridOptions): VGridHandle {
  const { scroller, space } = o,
    items = new Map<string, VGridEl>(), // 项的键 → 元素
    groups = new Map<string, VGridEl>(); // 组的键 → 元素
  let L: TileLayout | null = null,
    off = 0,
    width = 0,
    frame = 0,
    fresh = false; // 刚换了排布（数据重建过）：不在新数据里的格子即使含焦点也摘下（如刚删掉的那一项），正在改名的除外
  const editing = (el: HTMLElement): boolean => el.classList.contains('editing'),
    pinned = (el: HTMLElement): boolean => editing(el) || (!fresh && el.contains(document.activeElement));
  function set(layout: TileLayout | null): void {
    L = layout;
    fresh = true;
    space.style.height = (L ? L.height + (o.extra ?? 0) : 0) + 'px';
    off = space.offsetTop;
  }
  // 按内容宽度排布：build(宽度) 返回 core/tilegrid.ts 的 layout；设定高度后出现或消失滚动条使宽度变了，按新宽度再排一次。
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
  // 只在有元素顺序变化时移动：wanted 为父元素里应有的元素（按顺序），没有 _vk 的子元素（组头）不参与。
  // 连续的一段新元素合成一次插入（每次插入都要让样式重新核对一遍）。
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
        // 内容签名只在换了排布（数据重建过）时核对：滚动时已建的格子原样保留。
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
  // 滚动后下一帧补齐可见范围。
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
    // 摘下满足 test 的格子（如缩略图换了），重画时重建；正在改名、含焦点的不动。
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
