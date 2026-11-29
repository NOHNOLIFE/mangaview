import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOLD_H,
  foldOn,
  folded,
  runsOf,
  fits,
  runAt,
  unfolded,
  collapse,
  secLength,
  toSec,
  fromSec,
  secSnap,
} from '../../src/core/fold.mjs';

const K = { i: 'image', v: 'video', a: 'audio' },
  kinds = (s) => [...s].map((c) => K[c]),
  list = (h) => [...h].join('');
const span = (ai, af, bi, bf) => ({ a: { i: ai, f: af }, b: { i: bi, f: bf } });

test('folding is on in comic and media modes, or with either section switch', () => {
  assert.equal(foldOn('mixed'), false);
  assert.equal(foldOn(undefined, false, false), false);
  assert.equal(foldOn('comic'), true);
  assert.equal(foldOn('media'), true);
  assert.equal(foldOn('mixed', true, false), true);
  assert.equal(foldOn('mixed', false, true), true);
});

test('comic mode folds video and audio, media mode folds images, mixed folds nothing by type', () => {
  const k = kinds('iivaai');
  assert.equal(list(folded({ kinds: k, mode: 'comic' })), '001110');
  assert.equal(list(folded({ kinds: k, mode: 'media' })), '110001');
  assert.equal(list(folded({ kinds: k, mode: 'mixed' })), '000000');
});

test('image sections fold images outside every image section; media sections fold media without their own', () => {
  const k = kinds('iiiviaiv'),
    spans = [span(1, 0.5, 4, 0.2)],
    own = new Set([5]);
  // 图片区段只管图片：0、6 整页在区段外折叠；1、4 部分在区段内整页保留；媒体（3、5、7）不管，即使 3 整个在区段内。
  assert.equal(list(folded({ kinds: k, sectionsImage: true, spans, own })), '10000010');
  // 音视频区段只管媒体：没有自己区段的 3、7 折叠（整个在图片区段内也折叠），图片不管。
  assert.equal(list(folded({ kinds: k, sectionsMedia: true, spans, own })), '00010001');
  // 两个都开：取并。
  assert.equal(list(folded({ kinds: k, sectionsImage: true, sectionsMedia: true, spans, own })), '10010011');
  // 终点正好在页首的不算这一页；停在一点的区段保留那一页。
  assert.equal(list(folded({ kinds: kinds('iii'), sectionsImage: true, spans: [span(0, 0.2, 1, 0)] })), '011');
  assert.equal(list(folded({ kinds: kinds('iii'), sectionsImage: true, spans: [span(1, 0.3, 1, 0.3)] })), '101');
  // 没有那一类区段：那一类全部折叠。
  assert.equal(list(folded({ kinds: k, sectionsImage: true })), '11101010');
  assert.equal(list(folded({ kinds: k, sectionsMedia: true })), '00010101');
  assert.equal(list(folded({ kinds: k, sectionsImage: true, sectionsMedia: true })), '11111111');
  // 与模式同时生效：漫画模式下有区段的媒体也折叠；own 里的图片页不算。
  assert.equal(list(folded({ kinds: k, mode: 'comic', sectionsMedia: true, own: new Set([5, 0]) })), '00010101');
});

test('fits: at least one page stays', () => {
  assert.equal(fits(folded({ kinds: kinds('vav'), mode: 'comic' })), false);
  assert.equal(fits(folded({ kinds: kinds('vai'), mode: 'comic' })), true);
  assert.equal(fits(folded({ kinds: kinds('iii'), mode: 'media' })), false);
  assert.equal(fits(new Uint8Array(0)), false);
});

test('runs of folded pages and the run a page is in', () => {
  const runs = runsOf(Uint8Array.from([1, 1, 0, 1, 0, 0, 1, 1, 1]));
  assert.deepEqual(runs, [
    [0, 2],
    [3, 4],
    [6, 9],
  ]);
  assert.deepEqual(runAt(runs, 1), [0, 2]);
  assert.deepEqual(runAt(runs, 3), [3, 4]);
  assert.deepEqual(runAt(runs, 8), [6, 9]);
  assert.equal(runAt(runs, 2), null);
  assert.equal(runAt(runs, 5), null);
  assert.equal(runAt([], 0), null);
});

test('collapse: a folded run takes one row on its first page, the rest are zero high', () => {
  const starts = [0, 100, 200, 300, 400, 500];
  assert.equal(collapse(starts, []), starts);
  assert.deepEqual(collapse(starts, [[1, 4]]), [0, 100, 100 + FOLD_H, 100 + FOLD_H, 100 + FOLD_H, 200 + FOLD_H]);
  assert.deepEqual(
    collapse(starts, [
      [0, 1],
      [4, 5],
    ]),
    [0, FOLD_H, FOLD_H + 100, FOLD_H + 200, FOLD_H + 300, 2 * FOLD_H + 300],
  );
});

test('the section timeline: sections end to end, gaps fall on the boundary', () => {
  const rs = [
    { a: 10, b: 20 },
    { a: 50, b: 55 },
  ];
  assert.equal(secLength(rs), 15);
  assert.deepEqual(
    [0, 10, 15, 20, 30, 50, 52, 55, 99].map((t) => toSec(rs, t)),
    [0, 0, 5, 10, 10, 10, 12, 15, 15],
  );
  assert.deepEqual(
    [0, 5, 10, 12, 15, 20, -1].map((u) => fromSec(rs, u)),
    [10, 15, 50, 52, 55, 55, 10],
  );
});

test('seeking outside the sections lands inside them', () => {
  const rs = [
    { a: 10, b: 20 },
    { a: 50, b: 55 },
  ];
  assert.equal(secSnap([], 0, 33), 33, 'no sections: unchanged');
  assert.equal(secSnap(rs, 12, 15), 15, 'inside: unchanged');
  assert.equal(secSnap(rs, 12, 20), 20);
  assert.equal(secSnap(rs, 18, 23), 50, 'forward into a gap: the next section start');
  assert.equal(secSnap(rs, 0, 5), 10, 'forward before the first section');
  assert.equal(secSnap(rs, 52, 70), 55, 'forward past the last section: its end');
  assert.equal(secSnap(rs, 51, 47), 17, 'backward into a gap: carries on from the previous section end');
  assert.equal(secSnap(rs, 50, 49.99), 19.9, 'at least 2 × EPS back, not within EPS of the end');
  assert.equal(secSnap(rs, 51, 2), 10, 'backward before the first section: its start');
  assert.equal(secSnap(rs, 99, 70), 55, 'backward but still after the last section');
});

test('the reading focus never rests on a folded page: the nearest unfolded one after the row, else before, else the row itself', () => {
  const hide = Uint8Array.from([0, 1, 1, 0, 1, 1]),
    runs = runsOf(hide);
  assert.equal(unfolded(runs, 6, 0), 0, 'Not folded: as it is');
  assert.equal(unfolded(runs, 6, 1), 3, 'The first page after the row');
  assert.equal(unfolded(runs, 6, 2), 3);
  assert.equal(unfolded(runs, 6, 4), 3, 'A row at the end: the nearest page before it');
  assert.equal(unfolded(runs, 6, 5), 3);
  const all = runsOf(Uint8Array.from([1, 1, 1]));
  assert.equal(unfolded(all, 3, 2), 0, 'Everything folded: the first page of the row');
  assert.equal(unfolded([], 3, 1), 1, 'Nothing folded');
});
