import test from 'node:test';
import assert from 'node:assert/strict';
import { linksOf, joinName, nextSpan, cutBack, UP, DOWN } from '../../src/core/mergerules.mjs';

const seg = (...s) => ({ spans: s.map(([index, a, b]) => ({ index, a, b })) });

test('links mark which neighbours share a segment; the same item twice in a row does not link', () => {
  const links = linksOf([seg([0, 0, 10], [1, 0, 10], [2, 0, 5]), seg([3, 0, 4], [3, 4, 8]), seg([4, 0, 9])]);
  assert.equal(links.get(0), DOWN);
  assert.equal(links.get(1), UP | DOWN);
  assert.equal(links.get(2), UP);
  assert.equal(links.has(3), false);
  assert.equal(links.has(4), false);
  assert.deepEqual([joinName(DOWN), joinName(UP), joinName(UP | DOWN), joinName(0)], ['down', 'up', 'both', null]);
});

test('the span after an item: next one, wrapping to the first when asked, nothing for a segment on its own', () => {
  const s = seg([0, 0, 10], [1, 0, 10], [2, 3, 5]);
  assert.deepEqual(nextSpan(s, 0), { index: 1, a: 0, same: false });
  assert.equal(nextSpan(s, 2), null);
  assert.deepEqual(nextSpan(s, 2, true), { index: 0, a: 0, same: false });
  assert.equal(nextSpan(s, 7), null);
  assert.equal(nextSpan({ ...s, alone: true }, 0), null);
  assert.deepEqual(nextSpan(seg([5, 0, 3], [5, 3, 6]), 5, true), { index: 5, a: 0, same: true });
});

test('a forced cut inside the file sends playback back to the segment start only near the cut and not after a jump', () => {
  const s = seg([0, 0, 10], [1, 0, 30]);
  assert.equal(cutBack(s, 1, 100, 29.9, 29.5, 0.25), s.spans[0]);
  assert.equal(cutBack(s, 1, 100, 29.0, 28.5, 0.25), null, 'not yet at the cut');
  assert.equal(cutBack(s, 1, 100, 29.9, 10, 0.25), null, 'a seek, not playback');
  assert.equal(cutBack(s, 1, 30, 29.9, 29.5, 0.25), null, 'the cut is the end of the file');
  assert.equal(cutBack(s, 0, 100, 9.9, 9.5, 0.25), null, 'the cut is not in this item');
  assert.equal(cutBack({ ...s, alone: true }, 1, 100, 29.9, 29.5, 0.25), null);
});
