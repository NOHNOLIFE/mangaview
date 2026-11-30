import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isMedia,
  key,
  endKey,
  list,
  cached,
  entries,
  coord,
  coords,
  mediaRanges,
  pageMarks,
  sig,
  spans,
  sectionable,
  folds,
  crossFolds,
  pageOf,
} from '../../src/marks/list.mjs';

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
test('区段书签：终点在起点之后才生效；媒体只在同一文件内按时间', () => {
  const b = book([
    { id: 's', page: 'a', f: 0.5, created: 1, end: { page: 'c', f: 0.1, created: 2 } },
    { id: 'r', page: 'c', f: 0.5, created: 3, end: { page: 'b', f: 0.1, created: 4 } },
    { id: 'm', page: 'v', t: 2, created: 5, end: { page: 'v', t: 8, created: 6 } },
    { id: 'n', page: 'v', t: 9, created: 7, end: { page: 'v', t: 4, created: 8 } },
  ]);
  const by = Object.fromEntries(list(b).map((x) => [x.bm.id, x]));
  assert.equal(by.s.live, true);
  assert.equal(by.s.e, 2);
  assert.equal(by.r.live, false);
  assert.equal(by.m.live, true);
  assert.equal(by.n.live, false);
  assert.equal(coord(2, { f: 0.25 }), 2.25);
  assert.deepEqual(coords(list(b)), [
    { id: 's', at: 0.5, end: 2.1 },
    { id: 'r', at: 2.5, end: null },
  ]);
  assert.deepEqual(coords(list(b), 3), [
    { id: 'm', at: 2, end: 8 },
    { id: 'n', at: 9, end: null },
  ]);
  assert.deepEqual([...mediaRanges(b)], [['v', [{ id: 'm', a: 2, b: 8 }]]]);
  assert.deepEqual(spans(b), [
    { id: 's', a: 0, b: 2, lv: 0 },
    { id: 'm', a: 3, b: 3, lv: 0 },
  ]);
});
test('列表里的项：区段书签单独一项，与其他书签一起按位置排序', () => {
  const b = book([
    { id: 's', page: 'a', f: 0.5, created: 1, end: { page: 'c', f: 0.1, created: 2 } },
    { id: 'p', page: 'b', f: 0.3, created: 3 },
    { id: 'q', page: 'c', f: 0.6, created: 4 },
    { id: 'r', page: 'c', f: 0.5, created: 5, end: { page: 'b', f: 0.1, created: 6 } },
    { id: 'm', page: 'v', t: 2, created: 7, end: { page: 'v', t: 8, created: 8 } },
    { id: 'n', page: 'v', t: 5, created: 9 },
    { id: 'g', page: 'a', f: 0.9, created: 10, end: { page: 'gone', f: 0.1, created: 11 } },
    { id: 'x', page: 'gone', f: 0.2, created: 12 },
  ]);
  const names = entries(list(b)).map(({ x, end }) => x.bm.id + (end ? ':end' : ''));
  assert.deepEqual(
    names,
    ['s', 'g', 'r:end', 'p', 's:end', 'r', 'q', 'm', 'n', 'm:end', 'g:end', 'x'],
    '区段内的书签夹在两项之间；暂不生效的区段书签按自己的位置排在起点之前；页已不存在的排最后',
  );
  assert.deepEqual(entries([]), []);
});
test('每页的标记汇总：计数不含区段书签，媒体页不画页内细标记', () => {
  const b = book([
    { id: 's', page: 'a', f: 0.5, created: 1, end: { page: 'c', f: 0.1, created: 2 } },
    { id: 'p', page: 'a', f: 0.8, created: 3 },
    { id: 'm', page: 'v', t: 2, created: 5 },
  ]);
  const m = pageMarks(b);
  assert.deepEqual(m.get(0), {
    n: 2,
    mark: true,
    start: true,
    end: false,
    ticks: [
      { f: 0.5, kind: 'start', id: 's', lv: 0 },
      { f: 0.8, kind: 'mark', id: 'p' },
    ],
  });
  assert.deepEqual(m.get(2), {
    n: 0,
    mark: false,
    start: false,
    end: true,
    ticks: [{ f: 0.1, kind: 'end', id: 's', lv: 0 }],
  });
  assert.deepEqual(m.get(3), { n: 1, mark: true, start: false, end: false, ticks: [] });
  assert.equal(m.has(1), false);
  assert.equal(sig(m.get(3)), '1|true|false|false');
});
test('嵌套、交叉的区段：细标记和区段范围带嵌套层级，图片与每个媒体文件各自分层', () => {
  const b = book([
    { id: 'o', page: 'a', f: 0.1, created: 1, end: { page: 'c', f: 0.9, created: 2 } },
    { id: 'i', page: 'b', f: 0.2, created: 3, end: { page: 'b', f: 0.8, created: 4 } },
    { id: 'x', page: 'b', f: 0.5, created: 5, end: { page: 'c', f: 0.95, created: 6 } },
    { id: 'm', page: 'v', t: 2, created: 7, end: { page: 'v', t: 9, created: 8 } },
    { id: 'n', page: 'v', t: 3, created: 9, end: { page: 'v', t: 5, created: 10 } },
  ]);
  assert.deepEqual(
    spans(b).map((s) => [s.id, s.lv]),
    [
      ['o', 0],
      ['i', 1],
      ['x', 2],
      ['m', 0],
      ['n', 1],
    ],
  );
  const m = pageMarks(b);
  assert.deepEqual(
    m.get(1).ticks.map((t) => t.kind + ':' + t.id + ':' + t.lv),
    ['start:i:1', 'end:i:1', 'start:x:2'],
  );
  assert.notEqual(sig(m.get(1)), sig({ ...m.get(1), ticks: m.get(1).ticks.map((t) => ({ ...t, lv: 0 })) }));
});
test('书签缩略图键带书的 id，区段书签另加 :end', () => {
  assert.equal(key({ id: 'B' }, { id: 'x' }), 'B:bm:x');
  assert.equal(endKey({ id: 'B' }, { id: 'x' }), 'B:bm:x:end');
});

test('图片区段只在文件名正序下生效，视频、音频的区段不受排序影响；数据不变', () => {
  const marks = [
    { id: 's', page: 'a', f: 0.5, created: 1, end: { page: 'c', f: 0.1, created: 2 } },
    { id: 'm', page: 'v', t: 2, created: 3, end: { page: 'v', t: 8, created: 4 } },
  ];
  const live = (b) => Object.fromEntries(list(b).map((x) => [x.bm.id, x.live]));
  assert.equal(sectionable({ pages }), true, 'No sort mode recorded means name order');
  assert.equal(sectionable({ pages, ordered: 'nameAsc' }), true);
  for (const ordered of ['nameDesc', 'timeAsc', 'timeDesc', 'shuffle']) {
    const b = { ...book(marks), ordered };
    assert.equal(sectionable(b), false, ordered);
    assert.deepEqual(live(b), { s: false, m: true }, ordered);
    assert.deepEqual(coords(list(b)), [{ id: 's', at: 0.5, end: null }], 'Inactive like a reversed section');
    assert.equal(pageMarks(b).get(0).start, false);
    assert.equal(pageMarks(b).get(0).mark, true, 'The start shows as a plain bookmark');
    assert.deepEqual(spans(b), [{ id: 'm', a: 3, b: 3, lv: 0 }]);
  }
  assert.deepEqual(live({ ...book(marks), ordered: 'nameAsc' }), { s: true, m: true });
  assert.equal(marks[0].end.page, 'c', 'Nothing is rewritten');
});
test('折叠块：所在页被折叠的项，连续的一串合成一项；其余原样', () => {
  const b = book([
    { id: '1', page: 'a', f: 0.1, created: 1 },
    { id: '2', page: 'b', f: 0.1, created: 2, end: { page: 'c', f: 0.5, created: 3 } },
    { id: '3', page: 'c', f: 0.2, created: 4 },
    { id: '4', page: 'v', t: 1, created: 5 },
    { id: '5', page: 'gone', f: 0, created: 6 },
  ]);
  const ents = entries(list(b)),
    hide = new Set([1, 2]),
    out = folds(ents, (e) => hide.has(pageOf(e)));
  assert.deepEqual(
    out.map((e) => (e.fold ? 'fold:' + e.fold.map((f) => f.x.bm.id + (f.end ? '/end' : '')).join(',') : e.x.bm.id)),
    ['1', 'fold:2,3,2/end', '4', '5'],
  );
  assert.deepEqual(
    folds(ents, () => false).map((e) => e.x.bm.id),
    ['1', '2', '3', '2', '4', '5'],
  );
  assert.deepEqual(
    folds(ents, (e) => pageOf(e) !== 0 && pageOf(e) >= 0).map((e) => (e.fold ? e.fold.length : e.x.bm.id)),
    ['1', 4, '5'],
  );
});

test('cached：页表与书签没变就沿用上次整理的结果，增删、改位置、改终点、页表变了才重新整理', () => {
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
  assert.equal(added.ents.length, 3);
  b.bookmarks[0].end = { page: 'c', f: 0.9, created: 4 };
  const ended = cached(b);
  assert.notEqual(ended, added, 'A section end added');
  assert.equal(ended.ents.length, 4);
  b.bookmarks[1].f = 0.7;
  assert.notEqual(cached(b), ended, 'A position changed');
  const before = cached(b);
  b.pages = [...pages, { name: 'x' }];
  assert.notEqual(cached(b), before, 'The pages changed');
});

test('跨书折叠：连续被折叠的项不分书合成一个折叠块；只在一本书里的仍留在该书的分组', () => {
  // 每本书的项用 id 字符串代替，折叠与否直接给出（'x' 为被折叠）。
  const part = (name, ids) => ({
    book: { id: name },
    ents: [...ids].map((c, j) => ({ x: { bm: { id: name + j }, i: j }, end: false })),
    hid: [...ids].map((c) => c === 'x'),
  });
  const show = (out) =>
    out.map((g) =>
      g.run
        ? 'cross:' +
          g.run.map((e) => e.book.id + e.x.bm.id.slice(1)).join(',') +
          '/' +
          g.books.map((b) => b.id).join('')
        : g.book.id + ':' + g.tiles.map((e) => (e.fold ? 'fold' + e.fold.length : e.x.bm.id.slice(1))).join(','),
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
  const plain = { book: { id: 'P' }, ents: [{ x: { bm: { id: 'p0' }, i: 0 }, end: false }], hid: null };
  assert.deepEqual(show(crossFolds([plain])), ['P:0']);
  assert.deepEqual(crossFolds([]), []);
  // 跨书折叠块的项保留原来的项（x、end）并带上所在的书，不改原来的项。
  const parts = [part('A', 'x'), part('B', 'x')],
    out = crossFolds(parts);
  assert.equal(out[0].run[1].x, parts[1].ents[0].x);
  assert.equal(out[0].run[1].book, parts[1].book);
  assert.equal('book' in parts[1].ents[0], false);
});
