import test from 'node:test';
import assert from 'node:assert/strict';
import { columns, layout, groupOf, cell, range, near } from '../../src/core/tilegrid.mjs';

test('列数与列宽同 CSS 的 repeat(auto-fill, minmax(min, 1fr))，或固定列数', () => {
  assert.deepEqual(columns(228, { min: 68, gap: 6 }), { n: 3, w: 72 });
  assert.equal(columns(216, { min: 68, gap: 6 }).n, 3);
  assert.equal(columns(215, { min: 68, gap: 6 }).n, 2);
  assert.equal(columns(40, { min: 68, gap: 6 }).n, 1, 'At least one column');
  assert.deepEqual(columns(318, { cols: 4, gap: 6 }), { n: 4, w: 75 });
});

test('等大格子：组盒子含内边距、组头与组间距，列表总高与各项位置', () => {
  // 书架书签栏的样子：每组内边距 6、格子间距 6、组间距 8，宽 240（内容 228：3 列，每列 72），格子高 = 宽 × 1.25。
  const L = layout([5, 1, 3], { width: 240, min: 68, gap: 6, ratio: 1.25, pad: [6, 6, 6, 6], space: 8 });
  assert.equal(L.n, 3);
  assert.equal(L.w, 72);
  assert.equal(L.h, 90);
  assert.deepEqual(
    L.groups.map((g) => [g.y, g.h, g.start, g.n]),
    [
      [0, 6 + 90 * 2 + 6 + 6, 0, 5],
      [206, 6 + 90 + 6, 5, 1],
      [316, 6 + 90 + 6, 6, 3],
    ],
  );
  assert.equal(L.height, 316 + 102);
  assert.equal(L.total, 9);
  assert.deepEqual(cell(L, 4), { g: 0, j: 4, x: 6 + 78, y: 6 + 96, w: 72, h: 90, top: 102 });
  assert.deepEqual(cell(L, 5), { g: 1, j: 0, x: 6, y: 6, w: 72, h: 90, top: 212 });
  assert.deepEqual([groupOf(L, 0), groupOf(L, 4), groupOf(L, 5), groupOf(L, 6), groupOf(L, 8)], [0, 0, 1, 2, 2]);
  // 组头：全屏书架书签的组头在格子区之上。
  const H = layout([2], { width: 304, min: 150, gap: 4, ratio: 1, pad: [0, 0, 10, 0], head: 40 });
  assert.deepEqual(cell(H, 1), { g: 0, j: 1, x: 154, y: 40, w: 150, h: 150, top: 40 });
  assert.equal(H.height, 40 + 150 + 10);
  assert.equal(layout([], { width: 300, min: 150, ratio: 1 }).height, 0);
});

test('瀑布流：按各项比例放进最短的一列，高度取整；没有比例的用默认比例', () => {
  const r = [2, 1, undefined, 0.5];
  const L = layout([4], { width: 204, min: 100, gap: 4, ratio: 1.5, masonry: (k) => r[k] });
  assert.equal(L.n, 2);
  assert.equal(L.w, 100);
  assert.deepEqual(
    [0, 1, 2, 3].map((k) => cell(L, k)).map((c) => [c.x, c.y, c.h]),
    [
      [0, 0, 200],
      [104, 0, 100],
      [104, 104, 150],
      [0, 204, 50],
    ],
  );
  assert.equal(L.height, 254);
});

test('可见范围：只取与区间相交的组与项，等大格子按行算', () => {
  const L = layout([30, 30], { width: 240, min: 68, gap: 6, ratio: 1.25, pad: [6, 6, 6, 6], space: 8 });
  // 每组 10 行，每行 96（含间距）；第一组 0–966，第二组 974–1940。
  const a = range(L, 0, 110);
  assert.deepEqual(a.groups, [0]);
  assert.deepEqual(a.items, [0, 1, 2, 3, 4, 5]);
  const b = range(L, 900, 1000);
  assert.deepEqual(b.groups, [0, 1]);
  assert.deepEqual(b.items, [27, 28, 29, 30, 31, 32]);
  assert.deepEqual(range(L, 5000, 6000), { groups: [], items: [] });
  // 与逐项比较的结果一致。
  for (const [lo, hi] of [
    [0, 0],
    [95, 97],
    [480, 700],
    [960, 980],
    [1500, 1940],
  ]) {
    const brute = [];
    for (let k = 0; k < L.total; k++) {
      const c = cell(L, k);
      if (c.top + c.h >= lo && c.top <= hi) brute.push(k);
    }
    assert.deepEqual(range(L, lo, hi).items, brute, lo + '–' + hi);
  }
  const M = layout([3, 2], { width: 204, min: 100, gap: 4, ratio: 1, masonry: (k) => [3, 0.2, 0.2, 1, 1][k] });
  assert.deepEqual(range(M, 30, 120).items, [0, 2]);
  assert.deepEqual(range(M, 100, 120).items, [0]);
});

test('上下导航按排布数据：方向上最近的一行里横向最近的一格，跨组；Page Up / Down 先找约一屏处；瀑布流优先同一列', () => {
  const L = layout([5, 2], { width: 240, min: 68, gap: 6, ratio: 1.25, pad: [6, 6, 6, 6], space: 8 });
  // 第一组：0 1 2 / 3 4；第二组：5 6。
  assert.equal(near(L, 1, 1), 4);
  assert.equal(near(L, 2, 1), 4, 'Nearest across in the next row');
  assert.equal(near(L, 4, 1), 6);
  assert.equal(near(L, 3, 1), 5);
  assert.equal(near(L, 5, -1), 3);
  assert.equal(near(L, 6, -1), 4);
  assert.equal(near(L, 1, -1), 1, 'Nothing above: stays');
  assert.equal(near(L, 6, 1), 6);
  assert.equal(near(L, 0, 1, true, 200), 5, 'About 0.9 screen down');
  assert.equal(near(L, 6, -1, true, 120), 4);
  const M = layout([4], { width: 204, min: 100, gap: 4, ratio: 1, masonry: (k) => [2, 1, 1.5, 0.5][k] });
  // 列 0：0（0–200）、3（204–254）；列 1：1（0–100）、2（104–254）。
  assert.equal(near(M, 0, 1), 3, 'Same column first');
  assert.equal(near(M, 1, 1), 2);
  assert.equal(near(M, 3, -1), 0);
  assert.equal(near(M, 2, -1), 1);
});

test('横条（折叠块）：独占一行、占满宽度、高度为 bandH，之后另起一行；瀑布流里各列都从它下面接着排；可见范围与逐项比较一致', () => {
  // 3 列（每列 72，行高 90，间距 6）：0 1 | 横条 2 | 3 4 5 | 6 | 横条 7 | 横条 8
  const bands = new Set([2, 7, 8]);
  const L = layout([9], { width: 228, min: 68, gap: 6, ratio: 1.25, band: (k) => bands.has(k), bandH: 40 });
  assert.deepEqual(
    [0, 1, 2, 3, 5, 6, 7, 8].map((k) => cell(L, k)).map((c) => [c.x, c.y, c.w, c.h]),
    [
      [0, 0, 72, 90],
      [78, 0, 72, 90],
      [0, 96, 228, 40],
      [0, 142, 72, 90],
      [156, 142, 72, 90],
      [0, 238, 72, 90],
      [0, 334, 228, 40],
      [0, 380, 228, 40],
    ],
  );
  assert.equal(L.height, 420);
  for (const [lo, hi] of [
    [0, 0],
    [95, 97],
    [130, 140],
    [236, 335],
    [400, 900],
  ]) {
    const brute = [];
    for (let k = 0; k < L.total; k++) {
      const c = cell(L, k);
      if (c.top + c.h >= lo && c.top <= hi) brute.push(k);
    }
    assert.deepEqual(range(L, lo, hi).items, brute, lo + '–' + hi);
  }
  // 上下导航：横条上下都是它上一行 / 下一行里横向最近的一格。
  assert.equal(near(L, 1, 1), 2);
  assert.equal(near(L, 2, 1), 4);
  assert.equal(near(L, 2, -1), 1);
  // 瀑布流：横条在各列最低处之下，之后各列从它下面接着排。
  const r = [2, 1, 0, 1, 1];
  const M = layout([5], {
    width: 204,
    min: 100,
    gap: 4,
    ratio: 1,
    masonry: (k) => r[k],
    band: (k) => k === 2,
    bandH: 30,
  });
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((k) => cell(M, k)).map((c) => [c.x, c.y, c.w, c.h]),
    [
      [0, 0, 100, 200],
      [104, 0, 100, 100],
      [0, 204, 204, 30],
      [0, 238, 100, 100],
      [104, 238, 100, 100],
    ],
  );
  assert.equal(M.height, 338);
});
