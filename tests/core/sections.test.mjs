import test from 'node:test';
import assert from 'node:assert/strict';
import { stepIn } from '../../src/core/sections.mjs';

test('没有当前曲目时的上一个 / 下一个媒体：按页序，两端相接；不在列表里时取页序上的前后', () => {
  const list = [1, 2, 4, 5];
  assert.equal(stepIn(list, 2, 1), 4);
  assert.equal(stepIn(list, 2, -1), 1);
  assert.equal(stepIn(list, 5, 1), 1);
  assert.equal(stepIn(list, 1, -1), 5);
  assert.equal(stepIn(list, 3, 1), 4);
  assert.equal(stepIn(list, 3, -1), 2);
  assert.equal(stepIn([2], 2, 1), null, 'Only itself');
  assert.equal(stepIn([], 2, 1), null);
});
