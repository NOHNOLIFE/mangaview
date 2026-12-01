import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY,
  whole,
  ofRanges,
  ownLine,
  clipOf,
  startIn,
  EPS,
  length,
  has,
  toAxis,
  at,
  fromAxis,
  seps,
  files,
  sig,
  slot,
  snap,
  EDGE_PAD,
  within,
  stepBy,
  atEdge,
} from '../../src/core/timeline.mjs';

const B = { id: 'b' },
  C = { id: 'c' },
  p1 = { name: '1.webm' },
  p2 = { name: '2.webm' },
  p3 = { name: '3.wav' };

test('a whole file is one span; unknown durations give an empty axis', () => {
  assert.deepEqual(whole(B, p1, 12).spans, [{ book: B, page: p1, a: 0, b: 12 }]);
  assert.equal(whole(B, p1, null), EMPTY);
  assert.equal(whole(B, p1, 0), EMPTY);
  assert.equal(length(whole(B, p1, 12)), 12);
  assert.equal(length(EMPTY), 0);
  assert.equal(fromAxis(EMPTY, 3), null);
  assert.equal(toAxis(EMPTY, B, p1, 3), null);
});

test('time ranges of one file: spans keep their order and map to actual times', () => {
  const tl = ofRanges(B, p1, [
    { a: 10, b: 20 },
    { a: 50, b: 55 },
  ]);
  assert.equal(length(tl), 15);
  assert.deepEqual(
    [0, 10, 15, 20, 30, 50, 52, 55, 99].map((t) => toAxis(tl, B, p1, t)),
    [0, 0, 5, 10, 10, 10, 12, 15, 15],
  );
  assert.deepEqual(
    [0, 5, 10, 12, 15, 20, -1].map((u) => fromAxis(tl, u).t),
    [10, 15, 50, 52, 55, 55, 10],
  );
  assert.deepEqual(
    [5, 30, 52, 60].map((t) => at(tl, B, p1, t)),
    [null, null, 12, null],
    'marks outside the spans are not drawn',
  );
  assert.equal(at(tl, B, p1, 20), 10, 'a span end is on the axis');
  assert.deepEqual(seps(tl), [{ u: 10, file: false }]);
});

test('several files: positions, the file under a point and the separators', () => {
  const tl = {
    spans: [
      { book: B, page: p1, a: 0, b: 4 },
      { book: B, page: p2, a: 2, b: 5 },
      { book: B, page: p2, a: 8, b: 10 },
      { book: C, page: p3, a: 0, b: 6 },
    ],
  };
  assert.equal(length(tl), 15);
  assert.deepEqual(
    [
      [p1, 1],
      [p2, 3],
      [p2, 6],
      [p2, 9],
      [p3, 0],
    ].map(([pg, t]) => toAxis(tl, pg === p3 ? C : B, pg, t)),
    [1, 5, 7, 8, 9],
  );
  assert.equal(toAxis(tl, B, p3, 1), null, 'a different book is a different file');
  assert.equal(has(tl, C, p3), true);
  assert.equal(has(tl, B, { name: '1.webm' }), false, 'files are matched by the page object');
  const r = fromAxis(tl, 4);
  assert.deepEqual([r.k, r.span.page, r.t], [1, p2, 2], 'at a boundary: the start of the next span');
  assert.deepEqual([fromAxis(tl, 99).span.page, fromAxis(tl, 99).t], [p3, 6]);
  assert.deepEqual(seps(tl), [
    { u: 4, file: true },
    { u: 7, file: false },
    { u: 9, file: true },
  ]);
  assert.deepEqual(
    files(tl).map((f) => f.page),
    [p1, p2, p3],
  );
  assert.notEqual(sig(tl), sig({ spans: tl.spans.slice(1) }));
  assert.equal(sig(tl), sig({ spans: tl.spans.map((s) => ({ ...s })) }));
});

test('preview slots: at most about 100 per axis, at least one second wide', () => {
  const short = whole(B, p1, 30),
    long = whole(B, p1, 3600);
  assert.deepEqual(slot(short, 3.2), { k: 3, w: 1, u: 3.5 });
  assert.equal(slot(long, 100).w, 36);
  assert.equal(slot(long, 100).k, 2);
  assert.equal(slot(long, 3600).u, 3600, 'the middle of the last slot stays on the axis');
  const ks = new Set();
  for (let u = 0; u < 3600; u += 7) ks.add(slot(long, u).k);
  assert.ok(ks.size <= 100);
});

test('seeking outside the spans of a file lands inside them (time ranges)', () => {
  const tl = ofRanges(B, p1, [
      { a: 10, b: 20 },
      { a: 50, b: 55 },
    ]),
    s = (from, to) => snap(tl, B, p1, from, to);
  assert.equal(snap(EMPTY, B, p1, 0, 33), 33, 'no spans: unchanged');
  assert.equal(snap(tl, B, p2, 0, 33), 33, 'another file: unchanged');
  assert.equal(s(12, 15), 15, 'inside: unchanged');
  assert.equal(s(12, 20), 20);
  assert.equal(s(18, 23), 50, 'forward into a gap: the next span start');
  assert.equal(s(0, 5), 10, 'forward before the first span');
  assert.equal(s(52, 70), 55, 'forward past the last span: its end');
  assert.equal(s(51, 47), 17, 'backward into a gap: carries on from the previous span end');
  assert.equal(s(50, 49.99), 19.9, 'at least 2 × EPS back, not within EPS of the end');
  assert.equal(s(51, 2), 10, 'backward before the first span: its start');
  assert.equal(s(99, 70), 55, 'backward but still after the last span');
});

test('clipOf: the time range on the page record, null when it is the whole file or makes no sense', () => {
  assert.equal(clipOf({ name: 'x' }, 100), null, 'No a / b');
  assert.deepEqual(clipOf({ a: 5, b: 10 }, 100), { a: 5, b: 10 });
  assert.deepEqual(clipOf({ a: 5 }, 100), { a: 5, b: 100 }, 'No b: to the end');
  assert.deepEqual(clipOf({ b: 30 }, 100), { a: 0, b: 30 }, 'No a: from the start');
  assert.deepEqual(clipOf({ a: 5, b: 500 }, 100), { a: 5, b: 100 }, 'b is capped at the duration');
  assert.equal(clipOf({ a: 0, b: 100 }, 100), null, 'The whole file');
  assert.deepEqual(clipOf({ a: 10, b: 10 }, 100), { a: 10, b: 100 }, 'b not after a is ignored: to the end');
  assert.deepEqual(clipOf({ a: 10, b: 5 }, 100), { a: 10, b: 100 });
  assert.equal(clipOf({ b: 0 }, 100), null, 'b of 0 is no range');
  assert.equal(clipOf({ a: 100 }, 100), null, 'Starts at the end');
  assert.deepEqual(clipOf({ a: 5, b: 10 }, null), { a: 5, b: 10 }, 'Unknown duration: b as given');
  assert.deepEqual(clipOf({ a: 5 }, null), { a: 5, b: Infinity }, 'Unknown duration and no b');
  assert.deepEqual(clipOf({ a: 5, b: 10, d: 100 }), { a: 5, b: 10 }, 'The duration defaults to the page record');
});

test('startIn: a position inside the range stays, anything else starts at the range start', () => {
  const c = { a: 10, b: 20 };
  assert.equal(startIn(null, 33), 33, 'No range: unchanged');
  assert.equal(startIn(c, 12), 12);
  assert.equal(startIn(c, 10), 10);
  assert.equal(startIn(c, 0), 10, 'Before the range');
  assert.equal(startIn(c, 25), 10, 'After the range');
  assert.equal(startIn(c, 20), 10, 'At the end counts as finished: start over');
  assert.equal(startIn(c, 20 - EPS / 2), 10);
  assert.equal(startIn(c, 10 - EPS / 2), 10 - EPS / 2, 'Within EPS of the start');
});

test('ownLine: a page with a time range has that range as its own axis, otherwise the whole file (unknown duration: empty)', () => {
  const book = { id: 'b' },
    page = { name: 'a.mp4' };
  assert.deepEqual(ownLine(book, page, 100), whole(book, page, 100));
  assert.deepEqual(ownLine(book, page, null), EMPTY);
  const ranged = { name: 'r.mp4', a: 5, b: 30 };
  assert.deepEqual(ownLine(book, ranged, 100), ofRanges(book, ranged, [{ a: 5, b: 30 }]));
  assert.equal(length(ownLine(book, ranged, 100)), 25);
  assert.equal(toAxis(ownLine(book, ranged, 100), book, ranged, 12), 7, 'File time 12 is 7 seconds into the range');
  assert.equal(toAxis(ownLine(book, ranged, 100), book, ranged, 2), 0, 'Before the range: its start');
  assert.deepEqual(ownLine(book, ranged, null), ofRanges(book, ranged, [{ a: 5, b: 30 }]), 'b given, duration unknown');
  assert.deepEqual(ownLine(book, { name: 'o.mp4', a: 5 }, null), EMPTY, 'No b and no duration: no axis');
});

test('相对定位：到轴的两端即停，末端留一点（不播完、不落到下一段），不往反方向挪', () => {
  const end = 60 - EDGE_PAD;
  assert.deepEqual([within(-3, 60), within(12, 60), within(99, 60)], [0, 12, end]);
  assert.equal(within(5, 0.1), 0, 'a track shorter than the margin');
  assert.equal(stepBy(10, 2, 60), 12);
  assert.equal(stepBy(59, 30, 60), end, 'the step does not carry past the end');
  assert.equal(stepBy(1, -30, 60), 0);
  assert.equal(stepBy(59.9, 2, 60), 59.9, 'already inside the margin: not pulled back');
  assert.equal(stepBy(59.9, -2, 60), 57.9);
  assert.equal(stepBy(100, 30, Infinity), 130, 'duration unknown');
  assert.deepEqual(
    [atEdge(end, 1, 60), atEdge(30, 1, 60), atEdge(0, -1, 60), atEdge(0, 1, 60)],
    [true, false, true, false],
  );
});
