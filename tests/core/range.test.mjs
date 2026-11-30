import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeItems, summarize, freshTitle, cut, SNAP } from '../../src/core/range.mjs';

const img = (n) => ({ name: n + '.jpg', file: n + '.jpg' });
const vid = (n, d, extra = {}) => ({ name: n + '.mp4', file: n + '.mp4', d, ...extra });
const aud = (n, d, extra = {}) => ({ name: n + '.mp3', file: n + '.mp3', d, ...extra });
const pages = [img('a'), img('b'), vid('v', 60), img('c'), aud('s', 100), img('d')];

test('images between the two ends are taken whole, in page order, in either direction', () => {
  assert.deepEqual(rangeItems(pages, { i: 0, f: 0.3 }, { i: 1, f: 0.9 }), [{ i: 0 }, { i: 1 }]);
  assert.deepEqual(rangeItems(pages, { i: 1, f: 0.9 }, { i: 0, f: 0.3 }), [{ i: 0 }, { i: 1 }], 'swapped');
  assert.deepEqual(rangeItems(pages, { i: 3, f: 0.5 }, { i: 3, f: 0.1 }), [{ i: 3 }], 'the same page');
});
test('images and media can share a range; middle media are taken whole', () => {
  assert.deepEqual(rangeItems(pages, { i: 1, f: 0.5 }, { i: 3, f: 0.5 }), [{ i: 1 }, { i: 2 }, { i: 3 }]);
});
test('only pages that are not folded are taken in the middle; the ends are always in', () => {
  const hidden = (i) => i === 2 || i === 1 || i === 3;
  assert.deepEqual(rangeItems(pages, { i: 0, f: 0 }, { i: 5, f: 1 }, { hidden }), [{ i: 0 }, { i: 4 }, { i: 5 }]);
  assert.deepEqual(rangeItems(pages, { i: 1, f: 0 }, { i: 3, f: 1 }, { hidden }), [{ i: 1 }, { i: 3 }], 'ends stay');
});
test('a media end is cut by time: front from its time, back up to its time', () => {
  assert.deepEqual(rangeItems(pages, { i: 1, f: 0.5 }, { i: 2, t: 30 }), [{ i: 1 }, { i: 2, b: 30 }]);
  assert.deepEqual(rangeItems(pages, { i: 2, t: 20 }, { i: 3, f: 0.5 }), [{ i: 2, a: 20 }, { i: 3 }]);
  assert.deepEqual(rangeItems(pages, { i: 2, t: 20.12345 }, { i: 4, t: 40 }), [
    { i: 2, a: 20.123 },
    { i: 3 },
    { i: 4, b: 40 },
  ]);
});
test('two ends in the same media: the span between them, either way round', () => {
  assert.deepEqual(rangeItems(pages, { i: 2, t: 40 }, { i: 2, t: 10 }), [{ i: 2, a: 10, b: 40 }]);
});
test('within 3 seconds of the start or end snaps to it (no a / b)', () => {
  assert.deepEqual(
    rangeItems(pages, { i: 2, t: 2.9 }, { i: 3, f: 0 }),
    [{ i: 2 }, { i: 3 }],
    'front at 2.9s starts at 0',
  );
  assert.deepEqual(rangeItems(pages, { i: 2, t: 3 }, { i: 3, f: 0 }), [{ i: 2, a: 3 }, { i: 3 }], '3s is not snapped');
  assert.deepEqual(
    rangeItems(pages, { i: 1, f: 0 }, { i: 2, t: 57.5 }),
    [{ i: 1 }, { i: 2 }],
    'back 2.5s before the end ends at the end',
  );
  assert.deepEqual(rangeItems(pages, { i: 1, f: 0 }, { i: 2, t: 57 }), [{ i: 1 }, { i: 2, b: 57 }]);
});
test('a cut shorter than 3 seconds takes the whole file; so does the same place twice', () => {
  assert.deepEqual(rangeItems(pages, { i: 2, t: 20 }, { i: 2, t: 22 }), [{ i: 2 }]);
  assert.deepEqual(rangeItems(pages, { i: 2, t: 20 }, { i: 2, t: 20 }), [{ i: 2 }]);
  assert.deepEqual(rangeItems(pages, { i: 2, t: 20 }, { i: 2, t: 23 }), [{ i: 2, a: 20, b: 23 }], 'exactly 3s is kept');
  assert.deepEqual(
    rangeItems(pages, { i: 2, t: 58 }, { i: 3, f: 0.2 }),
    [{ i: 2 }, { i: 3 }],
    'the tail left would be 2s: whole',
  );
  assert.deepEqual(rangeItems(pages, { i: 2, t: 1 }, { i: 2, t: 59 }), [{ i: 2 }], 'both snap away: whole');
});
test('unknown duration: the back end is kept as given, nothing snaps to an unknown end', () => {
  const p = [vid('u', 0), img('x')];
  assert.deepEqual(rangeItems(p, { i: 0, t: 10 }, { i: 1, f: 0 }), [{ i: 0, a: 10 }, { i: 1 }]);
  assert.deepEqual(rangeItems(p, { i: 0, t: 5 }, { i: 0, t: 30 }), [{ i: 0, a: 5, b: 30 }]);
  assert.deepEqual(rangeItems(p, { i: 0, t: 5 }, { i: 0, t: 6 }), [{ i: 0 }], 'still under 3s');
  assert.deepEqual(
    rangeItems(p, { i: 0, t: 10 }, { i: 1, f: 0 }, { dur: () => 100 }),
    [{ i: 0, a: 10 }, { i: 1 }],
    'dur() overrides the record',
  );
});
test('a page that has a time range snaps to the range, not to the file', () => {
  const p = [vid('c', 100, { a: 30, b: 70 })];
  assert.deepEqual(rangeItems(p, { i: 0, t: 31 }, { i: 0, t: 69 }), [{ i: 0 }], 'both within 3s of the range ends');
  assert.deepEqual(rangeItems(p, { i: 0, t: 40 }, { i: 0, t: 50 }), [{ i: 0, a: 40, b: 50 }]);
  assert.deepEqual(
    rangeItems(p, { i: 0, t: 10 }, { i: 0, t: 50 }),
    [{ i: 0, b: 50 }],
    'a time before the range starts at its start',
  );
  assert.deepEqual(
    rangeItems(p, { i: 0, t: 40 }, { i: 0, t: 95 }),
    [{ i: 0, a: 40 }],
    'a time after it ends at its end',
  );
});
test('cut() works on one page', () => {
  assert.deepEqual(cut(vid('v', 60), 60, 10, 20), { a: 10, b: 20 });
  assert.deepEqual(cut(vid('v', 60), 60, null, 20), { b: 20 });
  assert.equal(SNAP, 3);
});
test('summarize counts images, media and the total length (a cut counts its own length)', () => {
  const items = [
    { page: img('a') },
    { page: img('b') },
    { page: vid('v', 60) },
    { page: vid('w', 60), a: 10, b: 25 },
    { page: aud('s', 0) },
  ];
  assert.deepEqual(summarize(items), { images: 2, media: 3, seconds: 75, unknown: 1 });
  assert.deepEqual(summarize([]), { images: 0, media: 0, seconds: 0, unknown: 0 });
  assert.deepEqual(
    summarize([{ page: vid('c', 100, { a: 30, b: 70 }) }]),
    { images: 0, media: 1, seconds: 40, unknown: 0 },
    'the page range',
  );
  assert.deepEqual(
    summarize([{ page: aud('s', 0), b: 12 }]),
    { images: 0, media: 1, seconds: 12, unknown: 0 },
    'a known end',
  );
});
test('freshTitle numbers a name that is already taken', () => {
  assert.equal(freshTitle('Mix', []), 'Mix');
  assert.equal(freshTitle('Mix', ['Mix']), 'Mix 2');
  assert.equal(freshTitle('Mix', ['Mix', 'Mix 2', 'Mix 3']), 'Mix 4');
  assert.equal(freshTitle('Mix', ['Mix 2']), 'Mix');
});
