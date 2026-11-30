import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutBar, GAP_MIN } from '../../src/core/barmarks.mjs';
import { whole } from '../../src/core/timeline.mjs';

const B = { id: 'b' },
  p1 = { name: '1.webm' },
  p2 = { name: '2.webm' };
const join = (...ls) => ({ spans: ls.flatMap((l) => l.spans) });
// 一个文件的若干时间段（页带时间范围、轴上有分隔时的样子），不依赖时间轴模块的构造函数。
const parts = (book, page, ...ranges) => ({ spans: ranges.map(([a, b]) => ({ book, page, a, b })) });

test('an empty axis lays out nothing', () => {
  assert.deepEqual(layoutBar({ spans: [] }, []), { L: 0, gaps: [], nodes: [] });
});

test('bookmarks sit at their time as a percentage of the axis; marks outside the spans are dropped', () => {
  const tl = whole(B, p1, 200),
    r = layoutBar(tl, [
      {
        book: B,
        page: p1,
        items: [
          { t: 50, id: 'x' },
          { t: 250, id: 'y' },
        ],
      },
    ]);
  assert.equal(r.L, 200);
  assert.deepEqual(r.nodes, [{ type: 'mark', left: 25, t: 50, g: 0, k: 0 }]);
});

test('on an axis made of a time range, marks outside the range are not drawn and those inside are shifted', () => {
  const tl = parts(B, p1, [10, 30]),
    r = layoutBar(tl, [
      {
        book: B,
        page: p1,
        items: [
          { t: 5, id: 'a' },
          { t: 20, id: 'b' },
          { t: 50, id: 'c' },
        ],
      },
    ]);
  assert.deepEqual(r.nodes, [{ type: 'mark', left: 50, t: 20, g: 0, k: 1 }]);
});

test('separators within one file are lines; between files they leave a gap unless a side is too short', () => {
  const tl = join(parts(B, p1, [0, 10], [20, 30]), whole(B, p2, 20)),
    r = layoutBar(tl, []);
  assert.deepEqual(r.nodes, [{ type: 'sep', left: 25 }]);
  assert.deepEqual(r.gaps, [(20 / 40) * 100]);
  const tiny = join(whole(B, p1, 1000), whole(B, p2, 1000 * GAP_MIN * 0.5));
  assert.deepEqual(layoutBar(tiny, []).gaps, []);
});

test('marks are grouped by file on a joined axis', () => {
  const tl = join(whole(B, p1, 10), whole(B, p2, 10)),
    r = layoutBar(tl, [
      { book: B, page: p1, items: [{ t: 5, id: 'a' }] },
      { book: B, page: p2, items: [{ t: 5, id: 'b' }] },
    ]);
  assert.deepEqual(
    r.nodes.map((n) => [n.g, n.left]),
    [
      [0, 25],
      [1, 75],
    ],
  );
});
