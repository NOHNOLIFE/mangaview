import test from 'node:test';
import assert from 'node:assert/strict';
import { withTimeout, idle } from '../../src/core/async.mjs';

test('withTimeout 在时限内返回结果，超时以 TimeoutError 拒绝，原操作的失败原样抛出', async () => {
  assert.equal(await withTimeout(Promise.resolve(7), 50), 7);
  await assert.rejects(withTimeout(new Promise(() => {}), 10), { name: 'TimeoutError' });
  await assert.rejects(withTimeout(Promise.reject(new Error('boom')), 50), /boom/);
});
test('idle 在没有 requestIdleCallback 的环境里按回退时间完成', async () => {
  const t0 = Date.now();
  await idle(1000, 5);
  assert.ok(Date.now() - t0 < 500);
});
