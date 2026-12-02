import test from 'node:test';
import assert from 'node:assert/strict';
import { create, note, go, same, LIMIT } from '../../src/core/navstack.mjs';

const st = (book, view = null, deck = false) => ({ book, view, deck });

test('导航栈：书、书架页签依次记下，后退 / 前进按顺序走，新的操作丢掉前进的部分', () => {
  const s = create();
  for (const x of [st('A'), st('A', 'shelf'), st('A', 'library'), st('B'), st('C')]) note(s, x);
  assert.deepEqual(go(s, -1), st('B'));
  assert.deepEqual(go(s, -1), st('A', 'library'));
  assert.deepEqual(go(s, -1), st('A', 'shelf'));
  assert.deepEqual(go(s, -1), st('A'));
  assert.equal(go(s, -1), null, '到头不动');
  assert.deepEqual(go(s, 1), st('A', 'shelf'));
  note(s, st('D'));
  assert.equal(go(s, 1), null, '后退之后的新操作丢掉前进的部分');
  assert.deepEqual(go(s, -1), st('A', 'shelf'));
});

test('导航栈：相同状态不重复记，auto 只改写栈顶，起点由第一次记录给出', () => {
  const s = create();
  note(s, st('A'), true);
  note(s, st('A'));
  assert.equal(s.list.length, 1);
  note(s, st('B'));
  note(s, st('C'), true);
  assert.deepEqual(s.list, [st('A'), st('C')]);
  assert.equal(s.at, 1);
  assert.ok(same(s.list[1], st('C')) && !same(st('C'), st('C', null, true)));
});

test('导航栈：go 跳过不可用的状态；找不到可走的状态时栈不动；记录有上限', () => {
  const s = create();
  for (const b of ['A', 'B', 'C', 'D']) note(s, st(b));
  assert.deepEqual(
    go(s, -1, (x) => x.book !== 'C'),
    st('B'),
  );
  assert.equal(s.at, 1);
  assert.equal(
    go(s, 1, () => false),
    null,
  );
  assert.equal(s.at, 1);
  const t = create();
  for (let i = 0; i < LIMIT + 20; i++) note(t, st('b' + i));
  assert.equal(t.list.length, LIMIT);
  assert.equal(t.at, LIMIT - 1);
  assert.equal(t.list.at(-1).book, 'b' + (LIMIT + 19));
});

test('导航栈：播放器模式是状态的一部分，进入 / 退出各一条', () => {
  const s = create();
  note(s, st('A'));
  note(s, st('A', null, true));
  note(s, st('A'));
  assert.deepEqual(go(s, -1), st('A', null, true));
  assert.deepEqual(go(s, -1), st('A'));
  assert.deepEqual(go(s, 1), st('A', null, true));
});
