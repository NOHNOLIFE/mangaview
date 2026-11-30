import test from 'node:test';
import assert from 'node:assert/strict';
import { MODES, LOOK, modeOf } from '../../src/core/viewmode.mjs';
import { step } from '../../src/core/cycle.mjs';

test('显示模式：三种，轮换按钮按 全图 → 填充 → 瀑布流 的顺序', () => {
  assert.deepEqual(MODES, ['fit', 'fill', 'masonry']);
  assert.equal(step(MODES, 'fit'), 'fill');
  assert.equal(step(MODES, 'fill'), 'masonry');
  assert.equal(step(MODES, 'masonry'), 'fit');
  for (const m of MODES) assert.ok(LOOK[m].icon && LOOK[m].label);
});
test('显示模式：不认识的值（含旧版的 grid）取默认', () => {
  assert.equal(modeOf('grid'), 'fit');
  assert.equal(modeOf('grid', 'fill'), 'fill');
  assert.equal(modeOf(undefined, 'fill'), 'fill');
  assert.equal(modeOf('masonry', 'fill'), 'masonry');
});
