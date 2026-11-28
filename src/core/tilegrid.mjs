// 分组格子列表的排布（纯计算，不碰界面；tests/core/tilegrid.test.mjs 覆盖）：书签面板、书架书签栏、全屏书架书签共用，
// 界面按它只为可见范围建格子（ui/vgrid.mjs），列表总高、滚动定位、键盘导航都按这份数据算，不读元素的矩形。
// 列表由若干组组成（书架书签按书分组，书签面板只有一组），每组是一个盒子：上内边距 + 组头（head）+ 格子区 + 下内边距，组与组之间隔 space。
// 格子区两种排法：等大的格子（列数与 CSS 的 repeat(auto-fill, minmax(min, 1fr)) 或固定 cols 列相同，行高 = 列宽 × ratio）；
// 瀑布流（masonry(k) 给出第 k 项的高宽比，没有时用 ratio；高度取整，每项放进当前最短的一列）。
// 坐标：组的 y、h 是在列表里的位置与高度；格子的 x、y 是在所在组盒子里的位置（含内边距与组头），top 是在列表里的上沿。

// 列数与列宽：cols 固定列数；否则按最小列宽 min 尽量多排（至少 1 列），各列等宽。
export function columns(width, { min = 0, cols = 0, gap = 0 } = {}) {
  const n = cols > 0 ? cols : Math.max(1, Math.floor((width + gap) / (min + gap)));
  return { n, w: Math.max(0, (width - gap * (n - 1)) / n) };
}

// counts：每组的项数；o：{width 列表内容宽度, min | cols, gap 格子间距, ratio 格子的高宽比, pad [上, 右, 下, 左] 组的内边距,
// head 组头高度, space 组间距, masonry 瀑布流时为 (k) => 第 k 项的高宽比}。项按组依次编号（k 从 0 起，跨组连续）。
export function layout(counts, o) {
  const gap = o.gap ?? 0,
    [pt, pr, pb, pl] = o.pad ?? [0, 0, 0, 0],
    head = o.head ?? 0,
    space = o.space ?? 0,
    { n, w } = columns(Math.max(0, o.width - pl - pr), o),
    h = w * o.ratio,
    total = counts.reduce((a, c) => a + c, 0),
    m = o.masonry ? { x: new Float64Array(total), y: new Float64Array(total), h: new Float64Array(total) } : null,
    groups = [];
  let y = 0,
    start = 0;
  for (const c of counts) {
    let ih = 0;
    if (m) {
      const hs = new Float64Array(n);
      for (let j = 0; j < c; j++) {
        let col = 0;
        for (let q = 1; q < n; q++) if (hs[q] < hs[col] - 0.5) col = q;
        const k = start + j,
          kh = Math.round(w * (o.masonry(k) || o.ratio));
        m.x[k] = col * (w + gap);
        m.y[k] = hs[col];
        m.h[k] = kh;
        hs[col] += kh + gap;
      }
      if (c) ih = Math.max(...hs) - gap;
    } else if (c) {
      const rows = Math.ceil(c / n);
      ih = rows * h + (rows - 1) * gap;
    }
    const top = pt + head;
    groups.push({ y, h: top + ih + pb, start, n: c, top, left: pl });
    y += top + ih + pb + space;
    start += c;
  }
  return { n, w, h, gap, m, groups, total, height: groups.length ? y - space : 0 };
}

// 第 k 项所在的组（二分）。
export function groupOf(L, k) {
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
export function cell(L, k, g = groupOf(L, k)) {
  const G = L.groups[g],
    j = k - G.start;
  let x, y, h;
  if (L.m) {
    x = L.m.x[k];
    y = L.m.y[k];
    h = L.m.h[k];
  } else {
    x = (j % L.n) * (L.w + L.gap);
    y = Math.floor(j / L.n) * (L.h + L.gap);
    h = L.h;
  }
  return { g, j, x: x + G.left, y: y + G.top, w: L.w, h, top: G.y + G.top + y };
}

// 与 [lo, hi]（列表坐标）相交的组与项：{groups, items}，都按顺序。等大格子按行算，不逐项比较。
export function range(L, lo, hi) {
  const groups = [],
    items = [];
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
export function near(L, k, d, far = false, view = 0) {
  if (!L.total || k < 0 || k >= L.total) return k;
  const c = cell(L, k),
    cx = c.x + c.w / 2,
    cy = c.top + c.h / 2,
    target = cy + d * (far ? view * 0.9 : 0),
    ahead = [];
  for (let g = 0; g < L.groups.length; g++)
    for (let q = L.groups[g].start, e = q + L.groups[g].n; q < e; q++) {
      const o = cell(L, q, g),
        y = o.top + o.h / 2;
      if (d > 0 ? y > cy + 1 : y < cy - 1) ahead.push([q, o.x + o.w / 2, y]);
    }
  if (!ahead.length) return k;
  const closest = (list, f) => list.reduce((a, b) => (f(b) < f(a) ? b : a))[0];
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
