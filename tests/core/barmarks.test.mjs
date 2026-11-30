import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutBar, GAP_MIN } from '../../src/core/barmarks.mjs';
import { whole, ofRanges } from '../../src/core/timeline.mjs';

const B = { id: 'b' },
  p1 = { name: '1.webm' },
  p2 = { name: '2.webm' };
const join = (...ls) => ({ spans: ls.flatMap((l) => l.spans) });

test('an empty axis lays out nothing', () => {
  assert.deepEqual(layoutBar({ spans: [] }, []), { L: 0, gaps: [], nodes: [] });
});

test('plain bookmarks sit at their time as a percentage of the axis; marks outside the spans are dropped', () => {
  const tl = whole(B, p1, 200),
    r = layoutBar(tl, [
      {
        book: B,
        page: p1,
        items: [
          { t: 50, end: null, id: 'x' },
          { t: 250, end: null, id: 'y' },
        ],
      },
    ]);
  assert.equal(r.L, 200);
  assert.deepEqual(r.nodes, [{ type: 'mark', kind: 'mark', left: 25, t: 50, g: 0, k: 0 }]);
});

test('a section bookmark gives a span and a start and an end mark', () => {
  const tl = whole(B, p1, 100),
    r = layoutBar(tl, [{ book: B, page: p1, items: [{ t: 10, end: 30, id: 's' }] }]);
  assert.deepEqual(r.nodes, [
    { type: 'span', left: 10, width: 20, sec: 's' },
    { type: 'mark', kind: 'start', left: 10, t: 10, sec: 's', g: 0, k: 0 },
    { type: 'mark', kind: 'end', left: 30, t: 30, sec: 's', g: 0, k: 0 },
  ]);
});

test('on a folded axis, a section end outside the ranges is placed at the nearest edge and its mark is dropped', () => {
  const tl = ofRanges(B, p1, [{ a: 10, b: 20 }]),
    r = layoutBar(tl, [{ book: B, page: p1, items: [{ t: 12, end: 40, id: 's' }] }]);
  assert.deepEqual(
    r.nodes.map((n) => [n.type, n.kind ?? '']),
    [
      ['span', ''],
      ['mark', 'start'],
    ],
  );
  assert.equal(r.nodes[0].width, 80);
});

test('dimmed blocks cover what lies outside the section union', () => {
  const tl = whole(B, p1, 100),
    r = layoutBar(tl, [], {
      dim: [
        { a: 10, b: 20 },
        { a: 50, b: 60 },
      ],
      d: 100,
    });
  assert.deepEqual(r.nodes, [
    { type: 'dim', left: 10 - 10, width: 10 },
    { type: 'dim', left: 20, width: 30 },
    { type: 'dim', left: 60, width: 40 },
  ]);
});

test('separators within one file are lines; between files they leave a gap unless a side is too short', () => {
  const tl = join(
      ofRanges(B, p1, [
        { a: 0, b: 10 },
        { a: 20, b: 30 },
      ]),
      whole(B, p2, 20),
    ),
    r = layoutBar(tl, []);
  assert.deepEqual(r.nodes, [{ type: 'sep', left: 25 }]);
  assert.deepEqual(r.gaps, [(20 / 40) * 100]);
  const tiny = join(whole(B, p1, 1000), whole(B, p2, 1000 * GAP_MIN * 0.5));
  assert.deepEqual(layoutBar(tiny, []).gaps, []);
});

test('marks are grouped by file on a joined axis', () => {
  const tl = join(whole(B, p1, 10), whole(B, p2, 10)),
    r = layoutBar(tl, [
      { book: B, page: p1, items: [{ t: 5, end: null, id: 'a' }] },
      { book: B, page: p2, items: [{ t: 5, end: null, id: 'b' }] },
    ]);
  assert.deepEqual(
    r.nodes.map((n) => [n.g, n.left]),
    [
      [0, 25],
      [1, 75],
    ],
  );
});
