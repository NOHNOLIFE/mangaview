import test from 'node:test';
import assert from 'node:assert/strict';
import { planRestore } from '../../src/shelf/restoreplan.mjs';

const dir = { name: 'root' };
const book = (title = 'Book') => ({ id: 'b', title, pages: [{ name: '1.jpg' }] });
const cand = (title, extra = {}) => ({ title, names: ['1.jpg'], dir: { name: title }, ...extra });
const graded = (b, c, level, score = level * 10) => ({ book: b, source: {}, merged: false, cand: c, level, score });
const single = (b) => [{ book: b, source: {}, merged: false, t: b }];

test('恢复计划：没有候选或没有槽时不恢复，并给出提示文案的 key', () => {
  const b = book();
  assert.deepEqual(planRestore({ book: b, dir, cands: [], mine: single(b) }), { kind: 'none', note: 'noImages' });
  assert.deepEqual(planRestore({ book: b, dir, cands: [cand('x')], mine: [] }), { kind: 'none', note: 'noMatch' });
});

test('恢复计划：单文件夹书取得分最高的候选；完全匹配直接接回，其余都要确认', () => {
  const b = book(),
    a = cand('A'),
    c = cand('C');
  const sure = planRestore({
    book: b,
    dir,
    cands: [a, c],
    mine: single(b),
    graded: [graded(b, a, 1), graded(b, c, 2)],
  });
  assert.equal(sure.kind, 'sure');
  assert.equal(sure.best.cand, c);
  const maybe = planRestore({
    book: b,
    dir,
    cands: [a, c],
    mine: single(b),
    graded: [graded(b, a, 0), graded(b, c, 1)],
  });
  assert.equal(maybe.kind, 'force');
  assert.equal(maybe.best.cand, c);
});

test('恢复计划：都不匹配时强制恢复到所选文件夹本身，没有就取唯一的候选，否则不恢复', () => {
  const b = book(),
    own = cand('Own', { dir }),
    other = cand('Other');
  const forced = planRestore({
    book: b,
    dir,
    cands: [other, own],
    mine: single(b),
    graded: [graded(b, other, 0, 1), graded(b, own, 0, 0)],
  });
  assert.deepEqual([forced.kind, forced.best.cand, forced.best.level], ['force', own, 0]);
  const only = planRestore({ book: b, dir, cands: [other], mine: single(b), graded: [graded(b, other, 0)] });
  assert.equal(only.best.cand, other);
  const none = planRestore({
    book: b,
    dir,
    cands: [other, cand('Z')],
    mine: single(b),
    graded: [graded(b, other, 0), graded(b, cand('Z'), 0)],
  });
  assert.deepEqual(none, { kind: 'none', note: 'noMatch' });
});

const volumes = (b, n) =>
  Array.from({ length: n }, (_, i) => ({
    book: b,
    source: { key: 'v' + i, title: 'V' + i },
    merged: true,
    t: { title: 'V' + i, pages: [{ name: '1.jpg' }], fp: undefined },
  }));

test('恢复计划：合并作品有配对时分成直接接回与待确认两组', () => {
  const b = book(),
    mine = volumes(b, 2),
    c = cand('V0'),
    plan = planRestore({
      book: b,
      dir,
      cands: [c],
      mine,
      matched: [
        { level: 2, cand: c },
        { level: 1, cand: c },
      ],
    });
  assert.equal(plan.kind, 'volumes');
  assert.equal(plan.sure.length, 1);
  assert.equal(plan.maybe.length, 1);
});

test('恢复计划：合并作品一卷都对不上时，整本过期按所选文件夹重建，只缺一卷时强制接到这一卷，缺多卷不猜', () => {
  const b = book('Work'),
    mine = volumes(b, 2),
    c = cand('Whatever', { dir });
  const rebuilt = planRestore({ book: b, dir, cands: [c], mine, expired: true });
  assert.equal(rebuilt.kind, 'forceMerged');
  assert.equal(rebuilt.row.cand.title, 'root');
  assert.deepEqual(rebuilt.row.cand.names, ['1.jpg']);
  assert.equal(rebuilt.row.same, false);
  assert.equal(rebuilt.row.cover, null);
  assert.equal(planRestore({ book: b, dir, cands: [c], mine, expired: true }).row.book, b);

  const one = planRestore({ book: b, dir, cands: [c], mine, lost: [mine[1].source] });
  assert.equal(one.kind, 'forceVolume');
  assert.equal(one.source, mine[1].source);
  assert.equal(one.cand, c);
  assert.equal(one.row.merged, true);

  assert.deepEqual(planRestore({ book: b, dir, cands: [c], mine, lost: mine.map((x) => x.source) }), {
    kind: 'none',
    note: 'noMatch',
  });
  const two = [cand('A'), cand('B')];
  assert.equal(planRestore({ book: b, dir, cands: two, mine, lost: [mine[0].source] }).kind, 'none');
});
