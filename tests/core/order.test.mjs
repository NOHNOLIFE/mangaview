import test from 'node:test';
import assert from 'node:assert/strict';
import { SORTS, rankOf, byRank, arrange, lift, topRank, sorter, pickRange } from '../../src/shelf/order.mjs';

const apply = (pairs) => {
  for (const [b, r] of pairs) b.rank = r;
};
const names = (list) => list.map((b) => b.id).join('');
const shown = (list) => names([...list].sort(byRank((a, b) => (a.id < b.id ? -1 : 1))));
const book = (id, added, extra = {}) => ({ id, added, ...extra });

test('位次：没有 rank 时取添加时间，新添加的在前；相同时用给出的比较', () => {
  assert.equal(rankOf({ added: 5 }), 5);
  assert.equal(rankOf({ added: 5, rank: 9 }), 9);
  assert.equal(rankOf({}), 0);
  assert.equal(rankOf({ rank: NaN, added: 3 }), 3);
  const list = [book('a', 1), book('b', 3), book('c', 2), book('d', 3)];
  assert.equal(shown(list), 'bdca');
});
test('整理：只在这些书原有的位置之间重排，其余的书不动；只返回有变化的', () => {
  const [a, b, c, d, e] = [book('a', 50), book('b', 40), book('c', 30), book('d', 20), book('e', 10)];
  const all = [a, b, c, d, e];
  const pairs = arrange([e, c, a]); // a、c、e 之间改成 e、c、a
  assert.deepEqual(
    pairs.map(([x, r]) => [x.id, r]),
    [
      ['e', 50],
      ['c', 30],
      ['a', 10],
    ],
  );
  apply(pairs);
  assert.equal(shown(all), 'ebcda', 'b and d keep their places');
  assert.deepEqual(arrange([e, c, a]), [], 'Already in this order: nothing to write');
});
test('整理：原有位次相同的拉开，结果严格按给出的顺序', () => {
  const list = [book('x', 7), book('y', 7), book('z', 7), book('w', 9)];
  apply(arrange([list[2], list[0], list[3], list[1]]));
  assert.equal(shown(list), 'zxwy');
  assert.equal(new Set(list.map(rankOf)).size, 4);
});
test('移动到顶部：位次大于其余的书，保持给出的先后；已在最前时不改', () => {
  const [a, b, c, d] = [book('a', 40), book('b', 30), book('c', 20), book('d', 10)];
  const all = [a, b, c, d];
  apply(lift([d, b], all, 1000));
  assert.equal(shown(all), 'dbac');
  assert.deepEqual([d.rank, b.rank], [1000, 999], 'Uses the current time when it is ahead of every book');
  assert.deepEqual(lift([d, b], all, 2000), [], 'Already first, in this order');
  assert.deepEqual(lift([d], all, 2000), []);
  apply(lift([b, d], all, 5)); // 时间落后于已有位次时仍排在最前
  assert.equal(shown(all), 'bdac');
  assert.ok(d.rank > a.added);
  assert.deepEqual(lift([], all), []);
});
test('新添加、重复添加的书的位次比所有书都靠前', () => {
  const all = [book('a', 10), book('b', 20, { rank: 500 })];
  assert.equal(topRank(all, 100), 501);
  assert.equal(topRank(all, 9000), 9000);
  assert.equal(topRank([], 7), 7);
});
test('一次性排序：添加时间、文件夹时间（未知的排在最后）、名称，正反序', () => {
  const name = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const list = [
    book('b', 2, { folderTime: 30 }),
    book('a', 3),
    book('d', 1, { folderTime: 10 }),
    book('c', 2, { folderTime: 30 }),
  ];
  const by = (k) => names([...list].sort(sorter(k, name)));
  assert.equal(by('addedNew'), 'abcd');
  assert.equal(by('addedOld'), 'dbca');
  assert.equal(by('folderNew'), 'bcda', 'Unknown folder time goes last; ties by name');
  assert.equal(by('folderOld'), 'dbca');
  assert.equal(by('nameAsc'), 'abcd');
  assert.equal(by('nameDesc'), 'dcba');
  for (const k of SORTS) assert.equal(typeof sorter(k), 'function');
});
test('Shift+右键选一段：按显示顺序取两本之间（含两端），方向不限', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(pickRange(order, 'b', 'd'), ['b', 'c', 'd']);
  assert.deepEqual(pickRange(order, 'd', 'b'), ['b', 'c', 'd']);
  assert.deepEqual(pickRange(order, 'c', 'c'), ['c']);
  assert.deepEqual(pickRange(order, 'gone', 'c'), ['c'], 'The previous pick is no longer listed: only this one');
  assert.deepEqual(pickRange(order, 'a', 'gone'), []);
});
