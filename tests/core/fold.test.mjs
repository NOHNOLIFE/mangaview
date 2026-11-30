import test from 'node:test';
import assert from 'node:assert/strict';
import { FOLD_H, foldOn, folded, runsOf, fits, runAt, unfolded, collapse } from '../../src/core/fold.mjs';

const K = { i: 'image', v: 'video', a: 'audio' },
  kinds = (s) => [...s].map((c) => K[c]),
  list = (h) => [...h].join('');

test('folding is on in comic and media modes only, no other switch folds', () => {
  assert.equal(foldOn('mixed'), false);
  assert.equal(foldOn(undefined), false);
  assert.equal(foldOn('comic'), true);
  assert.equal(foldOn('media'), true);
  assert.equal(foldOn('mixed', true, true), false, 'Extra arguments (the removed section switches) change nothing');
});

test('comic mode folds video and audio, media mode folds images, mixed folds nothing by type', () => {
  const k = kinds('iivaai');
  assert.equal(list(folded({ kinds: k, mode: 'comic' })), '001110');
  assert.equal(list(folded({ kinds: k, mode: 'media' })), '110001');
  assert.equal(list(folded({ kinds: k, mode: 'mixed' })), '000000');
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
