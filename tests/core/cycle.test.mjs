// 轮换按钮的纯规则（src/core/cycle.mjs 的 step）：按状态的顺序逐个切换，两端相接，反向也相接；不认识的当前值从第一个算起。
import test from 'node:test';
import assert from 'node:assert/strict';
import { step } from '../../src/core/cycle.mjs';
import { MODES, LOOPS } from '../../src/core/control.mjs';

test('轮换：下一个、上一个，两端相接', () => {
  assert.equal(step(MODES, 'comic'), 'mixed');
  assert.equal(step(MODES, 'mixed'), 'media');
  assert.equal(step(MODES, 'media'), 'comic');
  assert.equal(step(MODES, 'comic', -1), 'media');
  assert.equal(step(MODES, 'mixed', -1), 'comic');
  assert.equal(step(LOOPS, 'file'), 'book');
  assert.equal(step(LOOPS, 'book'), 'books');
  assert.equal(step(LOOPS, 'books'), 'file');
  assert.equal(step(['a', 'b'], 'b'), 'a', 'Two states toggle');
});

test('不认识的当前值：从第一个状态算起', () => {
  assert.equal(step(MODES, 'bogus'), 'comic');
  assert.equal(step(LOOPS, undefined, -1), 'file');
});
