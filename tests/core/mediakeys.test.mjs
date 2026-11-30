import test from 'node:test';
import assert from 'node:assert/strict';
import { volumeKey } from '../../src/core/mediakeys.mjs';

test("音量 / 切换键：Q、; 为 -1，E、' 为 +1，带 Shift 时按 code 认（; 变成 :，' 变成 \"），别的键为 0", () => {
  assert.equal(volumeKey({ key: 'q', code: 'KeyQ' }), -1);
  assert.equal(volumeKey({ key: 'Q', code: 'KeyQ', shiftKey: true }), -1);
  assert.equal(volumeKey({ key: ';', code: 'Semicolon' }), -1);
  assert.equal(volumeKey({ key: ':', code: 'Semicolon', shiftKey: true }), -1, 'Shift+; reports ":"');
  assert.equal(volumeKey({ key: 'e', code: 'KeyE' }), 1);
  assert.equal(volumeKey({ key: 'E', code: 'KeyE', shiftKey: true }), 1);
  assert.equal(volumeKey({ key: "'", code: 'Quote' }), 1);
  assert.equal(volumeKey({ key: '"', code: 'Quote', shiftKey: true }), 1, "Shift+' reports '\"'");
  assert.equal(volumeKey({ key: 'w', code: 'KeyW' }), 0);
  assert.equal(volumeKey({ key: 'Enter', code: 'Enter' }), 0);
  assert.equal(volumeKey({ key: 'q', code: 'Quote' }), -1, 'The key wins when both name a direction');
});
