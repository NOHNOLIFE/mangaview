import test from 'node:test';
import assert from 'node:assert/strict';
import { line, before, recent } from '../../src/core/recent.mjs';

// list(book) 的结果（按位置排序）：i 所在页。
const item = (id, i, pos) => ({ bm: { id, ...pos }, i });

test('一本书的线：页序 → 页内位置 / 时间，页已不存在的不算', () => {
  const items = [
    item('a', 1, { f: 0.5 }),
    item('b', 2, { f: 0.3 }),
    item('m', 3, { t: 65 }),
    item('n', 3, { t: 120 }),
    item('g', -1, { f: 0.1 }),
    item('h', 5, { f: 0.9 }),
  ];
  assert.deepEqual(line(items), [
    { id: 'a', i: 1, v: 0.5 },
    { id: 'b', i: 2, v: 0.3 },
    { id: 'm', i: 3, v: 65 },
    { id: 'n', i: 3, v: 120 },
    { id: 'h', i: 5, v: 0.9 },
  ]);
  assert.deepEqual(
    line([item('y', 2, { f: 0.5 }), item('x', 1, { f: 0.9 })]).map((e) => e.id),
    ['x', 'y'],
    'Sorted by page, then position',
  );
});

test('最近书签：当前位置之前最近的一项，后面的不参与', () => {
  // 例：播放到 6:30，本文件 5:23 的书签最近，4:20 的更远，前面页的更远；7:00 的在后面不算。
  const items = [
    item('img', 0, { f: 0.5 }),
    item('t1', 1, { t: 260 }),
    item('t2', 1, { t: 323 }),
    item('t3', 1, { t: 420 }),
  ];
  const own = (b) => (b === 'A' ? line(items) : []);
  assert.deepEqual(recent(['A'], 'A', own, { i: 1, v: 390 }), { book: 'A', id: 't2' });
  assert.deepEqual(recent(['A'], 'A', own, { i: 1, v: 100 }), { book: 'A', id: 'img' }, '本文件里还没到第一个');
  assert.deepEqual(recent(['A'], 'A', own, { i: 0, v: 0.2 }), null, '前面没有书签：不高亮');
  assert.deepEqual(recent(['A'], 'A', own, { i: 0, v: 0.5 }), { book: 'A', id: 'img' }, '正好在这里也算');
  assert.deepEqual(recent(['A'], 'A', own, { i: 9, v: 0 }), { book: 'A', id: 't3' });
});

test('最近书签：本书前面没有时取列表里前面最近一本有书签的书的最后一项', () => {
  const marks = {
    A: line([item('a1', 0, { f: 0.5 }), item('a2', 2, { f: 0.5 })]),
    B: [],
    C: line([item('c1', 3, { f: 0.5 })]),
  };
  const entries = (b) => marks[b] ?? [];
  assert.deepEqual(recent(['A', 'B', 'C'], 'C', entries, { i: 1, v: 0 }), { book: 'A', id: 'a2' });
  assert.deepEqual(recent(['A', 'B', 'C'], 'B', entries, { i: 0, v: 0 }), { book: 'A', id: 'a2' });
  assert.deepEqual(recent(['A', 'B', 'C'], 'A', entries, { i: 0, v: 0.1 }), null, '列表开头之前没有');
  assert.deepEqual(recent(['A', 'B'], 'C', entries, { i: 1, v: 0 }), null, '当前书不在列表里：只看本书');
  assert.deepEqual(recent(['C'], 'C', entries, { i: 1, v: 0 }), null, '只看本书（书签面板）');
});

test('在前面：先比页序，同一页比位置（含相等）', () => {
  assert.equal(before({ i: 1, v: 0.9 }, { i: 2, v: 0 }), true);
  assert.equal(before({ i: 2, v: 0.5 }, { i: 2, v: 0.5 }), true);
  assert.equal(before({ i: 2, v: 0.6 }, { i: 2, v: 0.5 }), false);
  assert.equal(before({ i: 2, v: 0.6 }, { i: 2, v: Infinity }), true, '单文件模式：这一页上的都算');
  assert.equal(before({ i: 3, v: 0 }, { i: 2, v: Infinity }), false);
});
