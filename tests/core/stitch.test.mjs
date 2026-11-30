import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stitch, groups, cuts, finder, slice, lengthOf, mergeOf, MINUTES } from '../../src/core/stitch.mjs';

const W = (d) => [{ a: 0, b: d }];
const shape = (segs) => segs.map((s) => s.spans.map((x) => x.index));

test('preferences normalize', () => {
  assert.deepEqual(mergeOf(null), { on: false, minutes: 30, force: false });
  assert.deepEqual(mergeOf({ on: true, minutes: 90, force: true }), { on: true, minutes: 90, force: true });
  assert.deepEqual(mergeOf({ on: 1, minutes: 45, force: 'x' }), { on: false, minutes: 30, force: false });
  assert.deepEqual(MINUTES, [10, 20, 30, 60, 90, 120, 180]);
});

test('lengths and slices follow the sections', () => {
  assert.equal(lengthOf(null), null);
  assert.equal(
    lengthOf([
      { a: 2, b: 5 },
      { a: 10, b: 14 },
    ]),
    7,
  );
  assert.deepEqual(
    slice(
      [
        { a: 2, b: 5 },
        { a: 10, b: 14 },
      ],
      1,
      5,
      3,
    ),
    [
      { index: 3, a: 3, b: 5 },
      { index: 3, a: 10, b: 12 },
    ],
  );
});

test('without forced cuts: adjacent whole items, closest to T, at most 1.2 T', () => {
  // 25、25、5 → [25]、[25, 5]：25 + 25 = 50 超得太多。
  assert.deepEqual(shape(stitch([W(25), W(25), W(5)], 30)), [[0], [1, 2]]);
  assert.deepEqual(groups([25, 25, 5], 30), [
    [0, 1],
    [1, 3],
  ]);
  // 长项（≥ T）与未知的项单独成段并断开，两边各自分组。
  const segs = stitch([W(10), W(10), W(40), W(12), null, W(20), W(15)], 30);
  assert.deepEqual(shape(segs), [[0, 1], [2], [3], [4], [5, 6]]);
  assert.deepEqual(
    segs.map((s) => s.alone),
    [false, true, true, true, false],
  );
  assert.deepEqual(segs[3].spans, [{ index: 4, a: 0, b: null }]);
  // 允许略超（≤ 1.2T）：20 + 15 = 35。
  assert.deepEqual(shape(stitch([W(20), W(15)], 30)), [[0, 1]]);
  assert.deepEqual(shape(stitch([W(20), W(17)], 30)), [[0], [1]]);
  // 带时间范围的项：项的时间轴是各时间段的并集，span 为实际时间。
  const s = stitch(
    [
      [
        { a: 5, b: 15 },
        { a: 20, b: 30 },
      ],
      W(10),
    ],
    30,
  );
  assert.deepEqual(s[0].spans, [
    { index: 0, a: 5, b: 15 },
    { index: 0, a: 20, b: 30 },
    { index: 1, a: 0, b: 10 },
  ]);
});

test('many short clips stay fast and grouped near T', () => {
  const items = Array.from({ length: 5000 }, (_, k) => W(2 + (k % 7)));
  const t0 = performance.now(),
    segs = stitch(items, 600);
  assert.ok(performance.now() - t0 < 500, 'linear in items × group size');
  assert.equal(segs.flatMap((s) => s.spans).length, 5000, 'every item exactly once, in order');
  assert.deepEqual(
    segs.flatMap((s) => s.spans.map((x) => x.index)),
    items.map((_, k) => k),
  );
  for (const s of segs.slice(0, -1)) {
    const len = s.spans.reduce((a, x) => a + x.b - x.a, 0);
    assert.ok(len > 300 && len <= 720, 'groups near T: ' + len);
  }
});

test('forced cuts: every T, snapped to a file edge within T/10, no tiny tail', () => {
  assert.deepEqual(cuts([100], 30), [
    [0, 30],
    [30, 60],
    [60, 90],
    [90, 100],
  ]); // 剩 10 ≥ T/10：照常成段
  assert.deepEqual(cuts([92], 30), [
    [0, 30],
    [30, 60],
    [60, 92],
  ]);
  assert.deepEqual(cuts([61], 30), [
    [0, 30],
    [30, 61],
  ]); // 最后不足 T/10（1 秒）并入前一段
  // 切点离文件头不到 T/10：移到文件头（段变短）；离文件尾不到 T/10：移到文件尾（段变长）。
  assert.deepEqual(cuts([28, 40], 30), [
    [0, 28],
    [28, 58],
    [58, 68],
  ]);
  assert.deepEqual(cuts([32, 40], 30), [
    [0, 32],
    [32, 62],
    [62, 72],
  ]);
  const segs = stitch([W(28), W(40)], 30, { force: true });
  assert.deepEqual(
    segs.map((s) => s.spans),
    [[{ index: 0, a: 0, b: 28 }], [{ index: 1, a: 0, b: 30 }], [{ index: 1, a: 30, b: 40 }]],
  );
  assert.deepEqual(
    segs.map((s) => s.alone),
    [true, false, false],
  );
  // 短项首尾相接，切在文件中间；未知的项断开，后面重新起算。
  const f = stitch([W(20), W(20), null, W(50)], 30, { force: true });
  assert.deepEqual(
    f.map((s) => s.spans),
    [
      [
        { index: 0, a: 0, b: 20 },
        { index: 1, a: 0, b: 10 },
      ],
      [{ index: 1, a: 10, b: 20 }],
      [{ index: 2, a: 0, b: null }],
      [{ index: 3, a: 0, b: 30 }],
      [{ index: 3, a: 30, b: 50 }],
    ],
  );
  // 长视频切开后各段长度在 0.9T–1.1T 之间。
  const lens = Array.from({ length: 40 }, (_, k) => 3 + ((k * 37) % 50));
  const c = cuts(lens, 30);
  for (const [s, e] of c.slice(0, -1)) assert.ok(e - s >= 27 - 1e-9 && e - s <= 33 + 1e-9, e - s);
  assert.equal(
    c.at(-1)[1],
    lens.reduce((a, x) => a + x, 0),
  );
});

test('finding the segment by item and time', () => {
  const segs = stitch([W(28), W(40)], 30, { force: true }),
    find = finder(segs);
  assert.equal(find(0, 5), 0);
  assert.equal(find(1, 0), 1);
  assert.equal(find(1, 29.9), 1);
  assert.equal(find(1, 30), 2, 'a cut belongs to the next segment');
  assert.equal(find(1, 99), 2);
  assert.equal(find(5, 0), -1);
  // 时间段之间的空隙：取后面那个 span 的段。
  const s2 = stitch(
      [
        [
          { a: 0, b: 20 },
          { a: 50, b: 70 },
        ],
      ],
      30,
      { force: true },
    ),
    f2 = finder(s2);
  assert.deepEqual(
    s2.map((s) => s.spans),
    [
      [
        { index: 0, a: 0, b: 20 },
        { index: 0, a: 50, b: 60 },
      ],
      [{ index: 0, a: 60, b: 70 }],
    ],
  );
  assert.equal(f2(0, 30), 0);
  assert.equal(f2(0, 65), 1);
});

// 强制切分的参照实现：对每一刀扫描整个 run（切点多、项多时是二次的），用来核对线性的实现结果一致。
function forcedBrute(items, T) {
  const lens = items.map(lengthOf),
    run = items.map((_, k) => k),
    offs = [];
  run.reduce((o, k) => (offs.push(o), o + lens[k]), 0);
  const segs = [];
  for (const [s, e] of cuts(
    run.map((k) => lens[k]),
    T,
  )) {
    const spans = [];
    run.forEach((k, m) => {
      const o = offs[m],
        from = Math.max(s, o) - o,
        to = Math.min(e, o + lens[k]) - o;
      if (to > from) spans.push(...slice(items[k], from, to, k));
    });
    const only = run.filter((k, m) => offs[m] < e && offs[m] + lens[k] > s),
      m0 = run.indexOf(only[0]);
    if (spans.length) segs.push({ spans, alone: only.length === 1 && s <= offs[m0] && e >= offs[m0] + lens[only[0]] });
  }
  return segs;
}

test('forced cuts give the same segments as scanning every item for every cut', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let round = 0; round < 40; round++) {
    const n = 1 + Math.floor(rnd() * 30),
      items = Array.from({ length: n }, () => {
        const d = rnd() < 0.15 ? 0 : 1 + Math.floor(rnd() * 90);
        return rnd() < 0.2
          ? [
              { a: 3, b: 3 + d / 2 },
              { a: 10, b: 10 + d / 2 },
            ]
          : W(d);
      }),
      T = 10 + Math.floor(rnd() * 60);
    assert.deepEqual(stitch(items, T, { force: true }), forcedBrute(items, T), 'round ' + round);
  }
});

test('forced cuts over thousands of items cover every item once and stay linear', () => {
  const items = Array.from({ length: 5000 }, (_, k) => W(100 + (k % 5))),
    t0 = performance.now(),
    segs = stitch(items, 120, { force: true });
  assert.ok(performance.now() - t0 < 1000, 'linear in items + cuts');
  const total = items.length ? segs.flatMap((s) => s.spans).reduce((a, x) => a + x.b - x.a, 0) : 0;
  assert.equal(
    total,
    items.reduce((a, x) => a + x[0].b, 0),
    'nothing lost or doubled',
  );
});
