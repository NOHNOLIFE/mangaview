import test from 'node:test';
import assert from 'node:assert/strict';
import { pickRange, shelfIds, plan, sameShelf, sameOrder, savedAs, cleanSets } from '../../src/shelf/picks.mjs';

test('Shift+右键选一段：按显示顺序取两本之间（含两端），方向不限', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(pickRange(order, 'b', 'd'), ['b', 'c', 'd']);
  assert.deepEqual(pickRange(order, 'd', 'b'), ['b', 'c', 'd']);
  assert.deepEqual(pickRange(order, 'c', 'c'), ['c']);
  assert.deepEqual(pickRange(order, 'gone', 'c'), ['c'], 'The previous pick is no longer listed: only this one');
  assert.deepEqual(pickRange(order, 'a', 'gone'), []);
});
test('书架预设：应用时把预设里的书放进书架、其余移到书库，过期书不动，已不存在的忽略', () => {
  const list = [
    { id: 'a', place: 'shelf' },
    { id: 'b', place: 'shelf' },
    { id: 'c', place: 'library' },
    { id: 'd', place: 'library' },
    { id: 'x', place: 'shelf', expired: true },
    { id: 'y', place: 'library', expired: true },
    { id: 'u' }, // 旧记录没有 place：算在书架里
  ];
  assert.deepEqual(shelfIds(list), ['a', 'b', 'u']);
  assert.deepEqual(plan(list, ['a', 'c', 'y', 'gone']), { toShelf: ['c'], toLibrary: ['b', 'u'] });
  assert.equal(sameShelf(list, ['u', 'b', 'a', 'gone', 'x']), true, 'Missing and expired books do not count');
  assert.equal(sameShelf(list, ['a', 'b']), false);
  const sets = [
    { id: 's1', ids: ['a'] },
    { id: 's2', ids: ['a', 'b', 'u'] },
  ];
  assert.equal(savedAs(list, sets)?.id, 's2');
  assert.equal(savedAs(list, sets.slice(0, 1)), null);
});
test('书架预设的顺序：书架里的书的先后与预设相同才算一致，过期、已不存在、不在书架里的不算', () => {
  const list = [
    { id: 'b', place: 'shelf' },
    { id: 'x', place: 'shelf', expired: true },
    { id: 'a', place: 'shelf' },
    { id: 'c', place: 'library' },
    { id: 'u' },
  ];
  assert.deepEqual(shelfIds(list), ['b', 'a', 'u'], 'In the order given');
  assert.equal(sameOrder(list, ['b', 'gone', 'x', 'a', 'u']), true);
  assert.equal(sameOrder(list, ['a', 'b', 'u']), false);
  assert.equal(sameShelf(list, ['a', 'b', 'u']), true, 'Same books, different order');
  assert.equal(sameOrder(list, ['b', 'a']), false);
  assert.equal(sameOrder([], []), true);
});
test('书架预设读入：坏数据跳过，名称修整，ids 去重且只留字符串', () => {
  assert.deepEqual(cleanSets(null), []);
  assert.deepEqual(cleanSets({ a: 1 }), []);
  const out = cleanSets([
    null,
    { name: '  ' },
    { id: 'p', name: ' Mine ', ids: ['a', 'a', 3, 'b'] },
    { id: 'q', name: 'No ids', ids: 'bad' },
  ]);
  assert.deepEqual(out, [
    { id: 'p', name: 'Mine', ids: ['a', 'b'] },
    { id: 'q', name: 'No ids', ids: [] },
  ]);
  assert.equal(typeof cleanSets([{ name: 'x' }])[0].id, 'string', 'A missing id gets one');
  assert.deepEqual(
    cleanSets([
      { id: 'o', name: 'Kept', ids: ['b', 'a'], ordered: true },
      { id: 'n', name: 'Not', ids: [], ordered: 1 },
    ]),
    [
      { id: 'o', name: 'Kept', ids: ['b', 'a'], ordered: true },
      { id: 'n', name: 'Not', ids: [] },
    ],
    'ordered survives only when true; the order of ids is kept',
  );
});
