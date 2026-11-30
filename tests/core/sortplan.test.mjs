import test from 'node:test';
import assert from 'node:assert/strict';
import { sortPlan, applySort, missingTimes } from '../../src/core/sortplan.mjs';
import { needsSort } from '../../src/core/model.mjs';

const page = (name, lastModified) => ({ name, lastModified });
const book = (extra = {}) => ({ pages: [page('b.jpg', 2), page('a.jpg', 1), page('c.jpg', 3)], ...extra });
const def = { mode: 'nameAsc', revision: 1 };

test('计划：本书自己的排序优先，否则跟随默认', () => {
  assert.deepEqual(sortPlan(book(), def), { own: null, mode: 'nameAsc', reorder: true, times: false });
  const own = sortPlan(book({ sort: 'timeDesc' }), def);
  assert.equal(own.mode, 'timeDesc');
  assert.equal(own.own, 'timeDesc');
});

test('计划：乱序只在手动选择或默认的乱序版本变了时重排', () => {
  const shuffled = book({ ordered: 'shuffle', shuffleRevision: 1 });
  const d = { mode: 'shuffle', revision: 1 };
  assert.equal(sortPlan(shuffled, d).reorder, false);
  assert.equal(sortPlan(shuffled, d, true).reorder, true);
  assert.equal(sortPlan(shuffled, { mode: 'shuffle', revision: 2 }).reorder, true);
});

test('计划：按时间排序而有页没读到修改时间时要先读', () => {
  const b = book();
  b.pages[0].lastModified = undefined;
  assert.equal(missingTimes(b), true);
  assert.equal(sortPlan(b, { mode: 'timeAsc', revision: 0 }).times, true);
  assert.equal(sortPlan(b, def).times, false);
  assert.equal(missingTimes(book()), false);
});

test('落实：重排页、记下排序与乱序版本，返回是否变化', () => {
  const b = book();
  assert.equal(applySort(b, sortPlan(b, def), def), true);
  assert.deepEqual(
    b.pages.map((p) => p.name),
    ['a.jpg', 'b.jpg', 'c.jpg'],
  );
  assert.equal(b.ordered, 'nameAsc');
  assert.equal('shuffleRevision' in b, false);
  // 同一排序再落实一次：页是新数组，仍算变化（页序对象换了）；排序没变时不重排则不变化
  const again = { ...def };
  const plan = { ...sortPlan(b, again), reorder: false };
  assert.equal(applySort(b, plan, again), false);
});

test('落实：默认的乱序记下版本，本书自己的排序不记', () => {
  const d = { mode: 'shuffle', revision: 7 };
  const b = book();
  applySort(b, sortPlan(b, d, true), d);
  assert.equal(b.ordered, 'shuffle');
  assert.equal(b.shuffleRevision, 7);
  const own = book({ sort: 'shuffle' });
  applySort(own, sortPlan(own, d, true), d);
  assert.equal('shuffleRevision' in own, false);
});

test('计划：虚拟书只有手动顺序，不重排也不读时间', () => {
  const v = { virtual: true, pages: [page('b.jpg'), page('a.jpg')] };
  assert.deepEqual(sortPlan(v, def), { own: null, mode: 'manual', reorder: false, times: false });
  assert.deepEqual(sortPlan(v, { mode: 'timeAsc', revision: 0 }, true), {
    own: null,
    mode: 'manual',
    reorder: false,
    times: false,
  });
  assert.equal(needsSort(v, { mode: 'shuffle', revision: 3 }), false);
  applySort(v, sortPlan(v, def), def, () => '');
  assert.deepEqual(
    v.pages.map((p) => p.name),
    ['b.jpg', 'a.jpg'],
    "The order is the user's",
  );
  assert.equal(v.ordered, 'manual');
});
