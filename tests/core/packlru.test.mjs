// core/packlru.ts：解压缓存的上限换算与按最近访问的淘汰选择。
import test from 'node:test';
import assert from 'node:assert/strict';
import { GB, ENTRY_CAP, cacheLimits, pickEvict, usedBy } from '../../src/core/packlru.ts';

test('cacheLimits：90% / 70%，单个条目 min(2GB, 上限 / 2)', () => {
  assert.deepEqual(cacheLimits(10 * GB), { high: 9 * GB, low: 7 * GB, entry: ENTRY_CAP });
  assert.equal(cacheLimits(1 * GB).entry, GB / 2);
  assert.equal(cacheLimits(4 * GB).entry, 2 * GB);
  assert.equal(cacheLimits(5 * GB).entry, 2 * GB);
  assert.deepEqual(cacheLimits(NaN), { high: 0, low: 0, entry: 0 });
});

test('pickEvict：从最久没访问的开始删到不超过目标', () => {
  const packs = [
    { id: 'c', size: 30, at: 300 },
    { id: 'a', size: 50, at: 100 },
    { id: 'b', size: 40, at: 200 },
  ];
  assert.equal(usedBy(packs), 120);
  assert.deepEqual(pickEvict(packs, 120), []);
  assert.deepEqual(pickEvict(packs, 100), ['a']);
  assert.deepEqual(pickEvict(packs, 30), ['a', 'b']);
  assert.deepEqual(pickEvict(packs, 0), ['a', 'b', 'c']);
});

test('pickEvict：跳过打开中的包，往后补', () => {
  const packs = [
    { id: 'a', size: 50, at: 100 },
    { id: 'b', size: 40, at: 200 },
    { id: 'c', size: 30, at: 300 },
  ];
  assert.deepEqual(
    pickEvict(packs, 70, (id) => id === 'a'),
    ['b', 'c'],
  );
  assert.deepEqual(
    pickEvict(packs, 0, () => true),
    [],
  );
});

test('pickEvict：访问时间相同按 id 排，结果稳定', () => {
  const packs = [
    { id: 'y', size: 10, at: 5 },
    { id: 'x', size: 10, at: 5 },
  ];
  assert.deepEqual(pickEvict(packs, 10), ['x']);
  assert.deepEqual(pickEvict([...packs].reverse(), 10), ['x']);
});
