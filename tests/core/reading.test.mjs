import test from 'node:test';
import assert from 'node:assert/strict';
import { listOf, inList, stepBook, stepWhere, successor, around } from '../../src/core/reading.mjs';

const book = (n, place = 'shelf') => ({ n, place });
const byN = (l) => l.sort((a, b) => a.n - b.n);

test('the reading list follows the selected shelf tab; the expired tab keeps the previous one', () => {
  assert.equal(listOf('shelf'), 'shelf');
  assert.equal(listOf('library', 'shelf'), 'library');
  assert.equal(listOf('all', 'library'), 'all');
  assert.equal(listOf('expired', 'library'), 'library');
  assert.equal(listOf('expired', 'all'), 'all');
  assert.equal(listOf('expired'), 'shelf');
  assert.equal(listOf('expired', 'expired'), 'shelf');
  assert.equal(listOf(undefined, undefined), 'shelf');
  const s = book(1),
    l = book(2, 'library');
  assert.deepEqual(
    ['shelf', 'library', 'all'].map((v) => [inList(s, v), inList(l, v)]),
    [
      [true, false],
      [false, true],
      [true, true],
    ],
  );
});

test('previous / next book: wraps around, starts from an end without a current book', () => {
  const [a, b, c] = [book(1), book(2), book(3)],
    list = [a, b, c];
  assert.equal(stepBook(list, a, 1), b);
  assert.equal(stepBook(list, c, 1), a);
  assert.equal(stepBook(list, a, -1), c);
  assert.equal(stepBook(list, null, 1), a);
  assert.equal(stepBook(list, null, -1), c);
  assert.equal(stepBook([], a, 1), null);
  // 当前书不在列表里：从它按排序应在的位置走到最近的一本
  const x = book(2.5);
  assert.equal(stepBook(list, x, 1, byN), c);
  assert.equal(stepBook(list, x, -1, byN), b);
  assert.equal(stepBook([a], x, 1, byN), a);
  assert.equal(stepBook([a], x, -1, byN), a);
});

test('deleting the current book moves to the next one in the list, else the previous one', () => {
  const [a, b, c, d] = [book(1), book(2), book(3), book(4)],
    list = [a, b, c, d];
  assert.equal(successor(list, b), c);
  assert.equal(successor(list, d), c, 'no next: the previous one');
  assert.equal(successor([a], a), null, 'the list is empty now');
  assert.equal(successor([], a), null);
  // 批量删除：一起删除的书都跳过
  assert.equal(successor(list, b, undefined, new Set([b, c])), d);
  assert.equal(successor(list, c, undefined, new Set([b, c, d])), a);
  assert.equal(successor(list, a, undefined, new Set(list)), null);
  // 当前书不在列表里（被筛选掉、在别的页签）：按它应在的位置取后一本，没有则前一本
  assert.equal(successor([a, c, d], book(2), byN), c);
  assert.equal(successor([a, b], book(9), byN), b);
});

test('previous / next book among the ones that fit: skips the others, wraps, never returns the current one', () => {
  const [a, b, c, d] = [book(1), book(2), book(3), book(4)],
    list = [a, b, c, d],
    ok = (x) => x !== b && x !== c;
  assert.equal(stepWhere(list, a, 1, ok), d);
  assert.equal(stepWhere(list, d, 1, ok), a, 'wraps to the front');
  assert.equal(stepWhere(list, a, -1, ok), d, 'wraps to the back');
  assert.equal(stepWhere(list, b, 1, ok), d, 'a current book that does not fit starts from its place');
  assert.equal(stepWhere(list, b, -1, ok), a);
  assert.equal(
    stepWhere(list, a, 1, (x) => x === a),
    null,
    'only the current one fits',
  );
  assert.equal(
    stepWhere(list, a, 1, () => false),
    null,
  );
  assert.equal(stepWhere([], a, 1, ok), null);
  assert.equal(stepWhere(list, null, 1, ok), a, 'no current book: from the head');
  assert.equal(stepWhere(list, null, -1, ok), d, 'no current book: from the tail');
  // 不在列表里的当前书：按顺序应在的位置。
  const e = book(2.5);
  assert.equal(
    stepWhere(list, e, 1, () => true, byN),
    c,
  );
  assert.equal(
    stepWhere(list, e, -1, () => true, byN),
    b,
  );
  // 逐本判断，找到即停。
  const asked = [];
  stepWhere(list, a, 1, (x) => (asked.push(x.n), true));
  assert.deepEqual(asked, [2]);
});

test('the covers around the current book: k-th on the right is k presses of next, wrapping, each book once', () => {
  const [a, b, c, d, e] = [1, 2, 3, 4, 5].map((n) => book(n)),
    list = [a, b, c, d, e];
  assert.deepEqual(around(list, c, 2), { prev: [b, a], next: [d, e] });
  assert.deepEqual(around(list, a, 2), { prev: [e, d], next: [b, c] }, 'wraps at both ends');
  // 其余的书不够 2n 本：两边重合的放在近的一边（a b [c] d e），同样远的放右边
  assert.deepEqual(around(list, c, 9), { prev: [b, a], next: [d, e] });
  assert.deepEqual(around([a, b, c, d], a, 2), { prev: [d], next: [b, c] });
  assert.deepEqual(around([a, b], a, 3), { prev: [], next: [b] });
  assert.deepEqual(around([a], a, 3), { prev: [], next: [] });
  assert.deepEqual(around(list, c, 0), { prev: [], next: [] });
  assert.deepEqual(around([], c, 2), { prev: [], next: [] });
  assert.deepEqual(around(list, null, 2), { prev: [], next: [] });
  // 与连按「下一本」/「上一本」同一套规则（含只在符合条件的书之间切换）
  const fits = (x) => x !== b && x !== d;
  const r = around(list, c, 3, fits);
  assert.deepEqual(r, { prev: [a], next: [e] });
  assert.deepEqual(around(list, c, 1, fits), { prev: [a], next: [e] });
  assert.equal(stepWhere(list, c, 1, fits), e);
  assert.equal(stepWhere(list, c, -1, fits), a);
  const six = Array.from({ length: 12 }, (_, i) => book(i)),
    odd = (x) => x.n % 2 === 0,
    far = around(six, six[0], 3, odd);
  let at = six[0];
  for (const want of far.next) assert.equal((at = stepWhere(six, at, 1, odd)), want);
  at = six[0];
  for (const want of far.prev) assert.equal((at = stepWhere(six, at, -1, odd)), want);
  // 当前书不在列表里（被筛选掉）：从它按顺序应在的位置开始
  const x = book(2.5);
  assert.deepEqual(around([a, b, c], x, 2, undefined, byN), { prev: [b], next: [c, a] });
  // 只往两边各走所需的本数：够数即停，不对整个列表求值
  const many = Array.from({ length: 1000 }, (_, i) => book(i));
  let calls = 0;
  const got = around(many, many[500], 3, () => (calls++, true));
  assert.equal(got.next.length + got.prev.length, 6);
  assert.equal(calls, 6);
});
