import test from 'node:test';
import assert from 'node:assert/strict';
import { isMedia, key, list, cached, pageMarks, sig, folds, crossFolds } from '../../src/marks/list.mjs';

const pages = ['a', 'b', 'c', 'v'].map((name) => ({ name }));
const book = (bookmarks) => ({ id: 'B', pages, bookmarks });

test('书签按页序、页内位置排列，文件已不存在的排在最后', () => {
  const b = book([
    { id: '1', page: 'c', f: 0.2, created: 1 },
    { id: '2', page: 'gone', f: 0.1, created: 2 },
    { id: '3', page: 'a', f: 0.9, created: 3 },
    { id: '4', page: 'a', f: 0.1, created: 4 },
    { id: '5', page: 'v', t: 3, created: 5 },
  ]);
  const items = list(b);
  assert.deepEqual(
    items.map((x) => x.bm.id),
    ['4', '3', '1', '5', '2'],
  );
  assert.deepEqual(
    items.map((x) => x.i),
    [0, 0, 2, 3, -1],
  );
  assert.equal(isMedia(items[3].bm), true);
  assert.equal(isMedia(items[0].bm), false);
});
test('旧存档里书签上的 end 字段不再读：照常是一个普通书签', () => {
  const b = book([
    { id: 's', page: 'a', f: 0.5, created: 1, end: { page: 'c', f: 0.1, created: 2 } },
    { id: 'm', page: 'v', t: 2, created: 3, end: { page: 'v', t: 8, created: 4 } },
  ]);
  assert.deepEqual(
    list(b).map((x) => [x.bm.id, x.i, Object.keys(x).join()]),
    [
      ['s', 0, 'bm,i'],
      ['m', 3, 'bm,i'],
    ],
  );
  const m = pageMarks(b);
  assert.deepEqual(m.get(0), {
    n: 1,
    mark: true,
    start: false,
    end: false,
    ticks: [{ f: 0.5, kind: 'mark', id: 's' }],
  });
  assert.equal(m.has(2), false, 'The old end page gets no mark');
});
test('每页的标记汇总：计数、页内细标记，媒体页不画页内细标记', () => {
  const b = book([
    { id: 's', page: 'a', f: 0.5, created: 1 },
    { id: 'p', page: 'a', f: 0.8, created: 3 },
    { id: 'm', page: 'v', t: 2, created: 5 },
    { id: 'g', page: 'gone', f: 0.1, created: 6 },
  ]);
  const m = pageMarks(b);
  assert.deepEqual(m.get(0), {
    n: 2,
    mark: true,
    start: false,
    end: false,
    ticks: [
      { f: 0.5, kind: 'mark', id: 's' },
      { f: 0.8, kind: 'mark', id: 'p' },
    ],
  });
  assert.deepEqual(m.get(3), { n: 1, mark: true, start: false, end: false, ticks: [] });
  assert.equal(m.has(1), false);
  assert.equal(m.size, 2, 'Bookmarks on missing pages are not counted');
  assert.equal(sig(m.get(3)), '1');
  assert.notEqual(sig(m.get(0)), sig({ ...m.get(0), ticks: [] }));
});
test('书签缩略图键带书的 id', () => {
  assert.equal(key({ id: 'B' }, { id: 'x' }), 'B:bm:x');
});
test('折叠块：所在页被折叠的项，连续的一串合成一项；其余原样', () => {
  const b = book([
    { id: '1', page: 'a', f: 0.1, created: 1 },
    { id: '2', page: 'b', f: 0.1, created: 2 },
    { id: '3', page: 'c', f: 0.2, created: 3 },
    { id: '4', page: 'v', t: 1, created: 4 },
    { id: '5', page: 'gone', f: 0, created: 5 },
  ]);
  const items = list(b),
    hide = new Set([1, 2]),
    out = folds(items, (x) => hide.has(x.i));
  assert.deepEqual(
    out.map((e) => (e.fold ? 'fold:' + e.fold.map((f) => f.bm.id).join(',') : e.bm.id)),
    ['1', 'fold:2,3', '4', '5'],
  );
  assert.deepEqual(
    folds(items, () => false).map((e) => e.bm.id),
    ['1', '2', '3', '4', '5'],
  );
  assert.deepEqual(
    folds(items, (x) => x.i !== 0 && x.i >= 0).map((e) => (e.fold ? e.fold.length : e.bm.id)),
    ['1', 3, '5'],
  );
});

test('cached：页表与书签没变就沿用上次整理的结果，增删、改位置、页表变了才重新整理', () => {
  const b = book([
    { id: '1', page: 'a', f: 0.2, created: 1 },
    { id: '2', page: 'b', f: 0.5, created: 2 },
  ]);
  const first = cached(b);
  assert.equal(cached(b), first, 'Unchanged: the same result');
  assert.deepEqual(
    first.items.map((x) => x.bm.id),
    ['1', '2'],
  );
  assert.deepEqual(
    first.line.map((e) => e.id),
    ['1', '2'],
  );
  assert.equal(cached({ ...b, id: 'other' }) === first, false, 'Another book has its own result');
  b.bookmarks.push({ id: '3', page: 'c', f: 0.1, created: 3 });
  const added = cached(b);
  assert.notEqual(added, first, 'A bookmark added');
  assert.equal(added.items.length, 3);
  b.bookmarks[1].f = 0.7;
  assert.notEqual(cached(b), added, 'A position changed');
  const before = cached(b);
  b.pages = [...pages, { name: 'x' }];
  assert.notEqual(cached(b), before, 'The pages changed');
});

test('跨书折叠：连续被折叠的项不分书合成一个折叠块；只在一本书里的仍留在该书的分组', () => {
  // 每本书的项用 id 字符串代替，折叠与否直接给出（'x' 为被折叠）。
  const part = (name, ids) => ({
    book: { id: name },
    items: [...ids].map((c, j) => ({ bm: { id: name + j }, i: j })),
    hid: [...ids].map((c) => c === 'x'),
  });
  const show = (out) =>
    out.map((g) =>
      g.run
        ? 'cross:' + g.run.map((e) => e.book.id + e.bm.id.slice(1)).join(',') + '/' + g.books.map((b) => b.id).join('')
        : g.book.id + ':' + g.tiles.map((e) => (e.fold ? 'fold' + e.fold.length : e.bm.id.slice(1))).join(','),
    );
  // 前一本结尾被折叠的 + 中间整本被折叠的 + 后一本开头被折叠的：一个跨书折叠块，独立成组，中间那本没有自己的分组。
  assert.deepEqual(show(crossFolds([part('A', 'ooxx'), part('B', 'xx'), part('C', 'xoo')])), [
    'A:0,1',
    'cross:A2,A3,B0,B1,C0/ABC',
    'C:1,2',
  ]);
  // 一段只在一本书里：与 folds 相同（该书分组里的折叠块），整本被折叠、前后的书都有没被折叠的项时也是自己的一组。
  assert.deepEqual(show(crossFolds([part('A', 'oxo'), part('B', 'xx'), part('C', 'ooo')])), [
    'A:0,fold1,2',
    'B:fold2',
    'C:0,1,2',
  ]);
  // 书的两头各有被折叠的：两头各与相邻的书合成跨书折叠块，中间的留在书的分组里。
  assert.deepEqual(show(crossFolds([part('A', 'ox'), part('B', 'xox'), part('C', 'xo')])), [
    'A:0',
    'cross:A1,B0/AB',
    'B:1',
    'cross:B2,C0/BC',
    'C:1',
  ]);
  // 连续的若干本整本被折叠：合成一个块，涉及的书去重、按顺序；开头、结尾都能成块。
  assert.deepEqual(show(crossFolds([part('A', 'xx'), part('B', 'x'), part('C', 'x')])), ['cross:A0,A1,B0,C0/ABC']);
  assert.deepEqual(show(crossFolds([part('A', 'o'), part('B', 'xx'), part('C', 'xx')])), [
    'A:0',
    'cross:B0,B1,C0,C1/BC',
  ]);
  // 没有折叠（hid 为 null）：只是各书的分组，项原样。
  const plain = { book: { id: 'P' }, items: [{ bm: { id: 'p0' }, i: 0 }], hid: null };
  assert.deepEqual(show(crossFolds([plain])), ['P:0']);
  assert.deepEqual(crossFolds([]), []);
  // 跨书折叠块的项保留原来的项（bm、i）并带上所在的书，不改原来的项。
  const parts = [part('A', 'x'), part('B', 'x')],
    out = crossFolds(parts);
  assert.equal(out[0].run[1].bm, parts[1].items[0].bm);
  assert.equal(out[0].run[1].book, parts[1].book);
  assert.equal('book' in parts[1].items[0], false);
});
