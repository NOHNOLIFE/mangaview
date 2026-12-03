// core/packlru.ts：解压缓存的上限换算与按最近访问的淘汰选择（以切片为单位）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { GB, CACHE_DEFAULT, CACHE_SIZES, cacheLimits, pickEvict, usedBy } from '../../src/core/packlru.ts';

test('cacheLimits：90% / 70%（单个文件不另设上限）', () => {
  assert.deepEqual(cacheLimits(10 * GB), { high: 9 * GB, low: 7 * GB });
  assert.deepEqual(cacheLimits(1000), { high: 900, low: 700 });
  assert.deepEqual(cacheLimits(NaN), { high: 0, low: 0 });
  assert.equal(CACHE_DEFAULT, 10);
  assert.ok(CACHE_SIZES.includes(CACHE_DEFAULT));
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

test('pickEvict：跳过守护中的，往后补', () => {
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
