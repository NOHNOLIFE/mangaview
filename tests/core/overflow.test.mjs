import test from 'node:test';
import assert from 'node:assert/strict';
import { overflow } from '../../src/core/overflow.mjs';

const W = [40, 40, 40, 40, 40];
test('放得下时不收起，「⋯」不占位', () => {
  assert.deepEqual([...overflow({ widths: W, order: [4, 3, 2], avail: 216, gap: 4, more: 36 })], []);
});
test('放不下时按 order 依次收起，直到剩下的项加「⋯」放得下', () => {
  // 5 项要 216；收起第 4 项后 4 项 + 「⋯」= 160 + 36 + 4 × 4 = 212
  assert.deepEqual([...overflow({ widths: W, order: [4, 3, 2], avail: 215, gap: 4, more: 36 })], [4]);
  assert.deepEqual([...overflow({ widths: W, order: [4, 3, 2], avail: 180, gap: 4, more: 36 })], [4, 3]);
});
test('不在 order 里的项从不收起：order 用完仍放不下就到此为止', () => {
  assert.deepEqual([...overflow({ widths: W, order: [1, 3], avail: 10, gap: 4, more: 36 })], [1, 3]);
});
