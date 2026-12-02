// 分组格子列表的排布（纯计算，不碰界面；tests/core/tilegrid.test.mjs 覆盖）：书签面板、书架书签栏、全屏书架书签共用，
// 界面按它只为可见范围建格子（ui/vgrid.ts），列表总高、滚动定位、键盘导航都按这份数据算，不读元素的矩形。
// 列表由若干组组成（书架书签按书分组，书签面板只有一组），每组是一个盒子：上内边距 + 组头（head）+ 格子区 + 下内边距，组与组之间隔 space。
// 格子区两种排法：等大的格子（列数与 CSS 的 repeat(auto-fill, minmax(min, 1fr)) 或固定 cols 列相同，行高 = 列宽 × ratio）；
// 瀑布流（masonry(k) 给出第 k 项的高宽比，没有时用 ratio；高度取整，每项放进当前最短的一列）。
// 坐标：组的 y、h 是在列表里的位置与高度；格子的 x、y 是在所在组盒子里的位置（含内边距与组头），top 是在列表里的上沿。

export interface ColumnOptions {
  min?: number;
  cols?: number;
  gap?: number;
}
export interface ColumnsResult {
  n: number;
  w: number;
}
export interface TileGridOptions extends ColumnOptions {
  width: number;
  ratio: number;
  pad?: readonly [top: number, right: number, bottom: number, left: number];
  head?: number | ((group: number) => number);
  space?: number;
  masonry?: (k: number) => number | null | undefined;
}
export interface MasonryCoords {
  x: Float64Array;
  y: Float64Array;
  h: Float64Array;
  w: Float64Array;
}
export interface TileGroup {
  y: number;
  h: number;
  start: number;
  n: number;
  top: number;
  left: number;
}
export interface TileLayout {
  n: number;
  w: number;
  h: number;
  gap: number;
  m: MasonryCoords | null;
  groups: TileGroup[];
  total: number;
  height: number;
}
export interface TileCell {
  g: number;
  j: number;
  x: number;
  y: number;
  w: number;
  h: number;
  top: number;
}
export interface TileRange {
  groups: number[];
  items: number[];
}

// 书签格子的最小宽度（书架书签栏、缩略图栏的单列格子）与左右两侧栏拖宽度的共同下限：刚好放下一列最窄的格子——
// 格子 CELL_MIN + 列表右侧给调宽手柄留的 5px（bookmarks.css .sm-list）+ 细滚动条（约 10–11px）+ 右边框 1px（共 123px）。
// 已保存的更小的宽度读入时夹到它（marks/dock.ts 的 width、reader/panel.ts 的 setWidth）。
export const CELL_MIN = 106,
  SIDE_MIN = CELL_MIN + 5 + 11 + 1;

// 列数与列宽：cols 固定列数；否则按最小列宽 min 尽量多排（至少 1 列），各列等宽。
export function columns(width: number, { min = 0, cols = 0, gap = 0 }: ColumnOptions = {}): ColumnsResult {
  const n = cols > 0 ? cols : Math.max(1, Math.floor((width + gap) / (min + gap)));
  return { n, w: Math.max(0, (width - gap * (n - 1)) / n) };
}

// counts：每组的项数；o：{width 列表内容宽度, min | cols, gap 格子间距, ratio 格子的高宽比, pad [上, 右, 下, 左] 组的内边距,
// head 组头高度（数，或 (g) => 第 g 组的组头高度：没有书名小标题的组为 0）, space 组间距, masonry 瀑布流时为 (k) => 第 k 项的高宽比}。
// 项按组依次编号（k 从 0 起，跨组连续）。有瀑布流时逐项记下位置（m），否则按行列算。
export function layout(counts: readonly number[], o: TileGridOptions): TileLayout {
  const gap = o.gap ?? 0,
    [pt, pr, pb, pl] = o.pad ?? [0, 0, 0, 0],
    space = o.space ?? 0,
    full = Math.max(0, o.width - pl - pr),
    { n, w } = columns(full, o),
    h = w * o.ratio,
    total = counts.reduce((a, c) => a + c, 0),
    m: MasonryCoords | null = o.masonry
      ? {
          x: new Float64Array(total),
          y: new Float64Array(total),
          h: new Float64Array(total),
          w: new Float64Array(total),
        }
      : null,
    groups: TileGroup[] = [];
  let y = 0,
    start = 0;
  counts.forEach((c, g) => {
    let ih = 0;
    if (m && o.masonry) {
      // hs：各列已排到的高度（下一项的上沿）。
      const hs = new Float64Array(n);
      let bottom = 0;
      for (let j = 0; j < c; j++) {
        const k = start + j;
        let q0 = 0;
        for (let q = 1; q < n; q++) if (hs[q] < hs[q0] - 0.5) q0 = q;
        const kh = Math.round(w * (o.masonry(k) || o.ratio));
        m.x[k] = q0 * (w + gap);
        m.y[k] = hs[q0];
        m.w[k] = w;
        m.h[k] = kh;
        hs[q0] += kh + gap;
        bottom = Math.max(bottom, m.y[k] + m.h[k]);
      }
      ih = bottom;
    } else if (c) {
      const rows = Math.ceil(c / n);
      ih = rows * h + (rows - 1) * gap;
    }
    const top = pt + (typeof o.head === 'function' ? o.head(g) : (o.head ?? 0));
    groups.push({ y, h: top + ih + pb, start, n: c, top, left: pl });
    y += top + ih + pb + space;
    start += c;
  });
  return { n, w, h, gap, m, groups, total, height: groups.length ? y - space : 0 };
}

// 第 k 项所在的组（二分）。
export function groupOf(L: TileLayout, k: number): number {
  let a = 0,
    b = L.groups.length - 1;
  while (a < b) {
    const mid = (a + b + 1) >> 1;
    if (L.groups[mid].start <= k) a = mid;
    else b = mid - 1;
  }
  return a;
}

// 第 k 项：{g 所在组, j 组内序号, x, y（在组盒子里）, w, h, top（在列表里的上沿）}。
export function cell(L: TileLayout, k: number, g: number = groupOf(L, k)): TileCell {
  const G = L.groups[g],
    j = k - G.start;
  let x: number, y: number, w: number, h: number;
  if (L.m) {
    x = L.m.x[k];
    y = L.m.y[k];
    w = L.m.w[k];
    h = L.m.h[k];
  } else {
    x = (j % L.n) * (L.w + L.gap);
    y = Math.floor(j / L.n) * (L.h + L.gap);
    w = L.w;
    h = L.h;
  }
  return { g, j, x: x + G.left, y: y + G.top, w, h, top: G.y + G.top + y };
}

// 与 [lo, hi]（列表坐标）相交的组与项：{groups, items}，都按顺序。等大格子按行算，不逐项比较。
export function range(L: TileLayout, lo: number, hi: number): TileRange {
  const groups: number[] = [],
    items: number[] = [];
  let a = 0,
    b = L.groups.length;
  while (a < b) {
    const mid = (a + b) >> 1,
      G = L.groups[mid];
    if (G.y + G.h < lo) a = mid + 1;
    else b = mid;
  }
  for (let g = a; g < L.groups.length && L.groups[g].y <= hi; g++) {
    const G = L.groups[g],
      base = G.y + G.top;
    groups.push(g);
    if (L.m) {
      for (let k = G.start; k < G.start + G.n; k++) {
        const y = base + L.m.y[k];
        if (y + L.m.h[k] >= lo && y <= hi) items.push(k);
      }
      continue;
    }
    const step = L.h + L.gap,
      rows = Math.ceil(G.n / L.n),
      r0 = Math.max(0, Math.ceil((lo - base - L.h) / step)),
      r1 = Math.min(rows - 1, Math.floor((hi - base) / step));
    for (let k = G.start + r0 * L.n, e = Math.min(G.start + G.n, G.start + (r1 + 1) * L.n); k < e; k++) items.push(k);
  }
  return { groups, items };
}

// 上 / 下（d = -1 / 1）：方向上最近的一行里横向最近的一格；瀑布流优先同一列（中心横向相差不到半格）里最近的一格。
// far（Page Up / Down）：先找离约 0.9 屏（view 为视窗高度）处最近的一行。都按格子中心比较；方向上没有格子时停在原处。
export function near(L: TileLayout, k: number, d: number, far = false, view = 0): number {
  if (!L.total || k < 0 || k >= L.total) return k;
  const c = cell(L, k),
    cx = c.x + c.w / 2,
    cy = c.top + c.h / 2,
    target = cy + d * (far ? view * 0.9 : 0),
    ahead: [number, number, number][] = [];
  for (let g = 0; g < L.groups.length; g++)
    for (let q = L.groups[g].start, e = q + L.groups[g].n; q < e; q++) {
      const o = cell(L, q, g),
        y = o.top + o.h / 2;
      if (d > 0 ? y > cy + 1 : y < cy - 1) ahead.push([q, o.x + o.w / 2, y]);
    }
  if (!ahead.length) return k;
  const closest = (list: [number, number, number][], f: (a: [number, number, number]) => number): number =>
    list.reduce((a, b) => (f(b) < f(a) ? b : a))[0];
  if (L.m) {
    const same = ahead.filter((a) => Math.abs(a[1] - cx) < c.w / 2);
    if (same.length) return closest(same, (a) => Math.abs(a[2] - target));
  }
  const row = ahead.reduce((best, a) => (Math.abs(a[2] - target) < Math.abs(best - target) ? a[2] : best), ahead[0][2]);
  return closest(
    ahead.filter((a) => Math.abs(a[2] - row) < 1),
    (a) => Math.abs(a[1] - cx),
  );
}
