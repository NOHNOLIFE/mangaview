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
  pageOf,
} from '../../src/marks/list.mjs';

const pages = ['a', 'b', 'c', 'v'].map((name) => ({ name }));
const book = (bookmarks) => ({ id: 'B', pages, bookmarks });

test('书签按页序、页内位置排列，文件已不存在的排在最后', () => {
  const b = book([
    { id: '1', name: 'c', f: 0.2, at: 1 },
    { id: '2', name: 'gone', f: 0.1, at: 2 },
    { id: '3', name: 'a', f: 0.9, at: 3 },
    { id: '4', name: 'a', f: 0.1, at: 4 },
    { id: '5', name: 'v', t: 3, at: 5 },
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
    { id: 's', name: 'a', f: 0.5, at: 1, end: { name: 'c', f: 0.1, at: 2 } },
    { id: 'r', name: 'c', f: 0.5, at: 3, end: { name: 'b', f: 0.1, at: 4 } },
    { id: 'm', name: 'v', t: 2, at: 5, end: { name: 'v', t: 8, at: 6 } },
    { id: 'n', name: 'v', t: 9, at: 7, end: { name: 'v', t: 4, at: 8 } },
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
    { id: 's', name: 'a', f: 0.5, at: 1, end: { name: 'c', f: 0.1, at: 2 } },
    { id: 'p', name: 'b', f: 0.3, at: 3 },
    { id: 'q', name: 'c', f: 0.6, at: 4 },
    { id: 'r', name: 'c', f: 0.5, at: 5, end: { name: 'b', f: 0.1, at: 6 } },
    { id: 'm', name: 'v', t: 2, at: 7, end: { name: 'v', t: 8, at: 8 } },
    { id: 'n', name: 'v', t: 5, at: 9 },
    { id: 'g', name: 'a', f: 0.9, at: 10, end: { name: 'gone', f: 0.1, at: 11 } },
    { id: 'x', name: 'gone', f: 0.2, at: 12 },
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
    { id: 's', name: 'a', f: 0.5, at: 1, end: { name: 'c', f: 0.1, at: 2 } },
    { id: 'p', name: 'a', f: 0.8, at: 3 },
    { id: 'm', name: 'v', t: 2, at: 5 },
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
    { id: 'o', name: 'a', f: 0.1, at: 1, end: { name: 'c', f: 0.9, at: 2 } },
    { id: 'i', name: 'b', f: 0.2, at: 3, end: { name: 'b', f: 0.8, at: 4 } },
    { id: 'x', name: 'b', f: 0.5, at: 5, end: { name: 'c', f: 0.95, at: 6 } },
    { id: 'm', name: 'v', t: 2, at: 7, end: { name: 'v', t: 9, at: 8 } },
    { id: 'n', name: 'v', t: 3, at: 9, end: { name: 'v', t: 5, at: 10 } },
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
    { id: 's', name: 'a', f: 0.5, at: 1, end: { name: 'c', f: 0.1, at: 2 } },
    { id: 'm', name: 'v', t: 2, at: 3, end: { name: 'v', t: 8, at: 4 } },
  ];
  const live = (b) => Object.fromEntries(list(b).map((x) => [x.bm.id, x.live]));
  assert.equal(sectionable({ pages }), true, 'No sort mode recorded means name order');
  assert.equal(sectionable({ pages, sortMode: 'nameAsc' }), true);
  for (const sortMode of ['nameDesc', 'timeAsc', 'timeDesc', 'shuffle']) {
    const b = { ...book(marks), sortMode };
    assert.equal(sectionable(b), false, sortMode);
    assert.deepEqual(live(b), { s: false, m: true }, sortMode);
    assert.deepEqual(coords(list(b)), [{ id: 's', at: 0.5, end: null }], 'Inactive like a reversed section');
    assert.equal(pageMarks(b).get(0).start, false);
    assert.equal(pageMarks(b).get(0).mark, true, 'The start shows as a plain bookmark');
    assert.deepEqual(spans(b), [{ id: 'm', a: 3, b: 3, lv: 0 }]);
  }
  assert.equal(sectionable({ pages, random: true }), false, 'Old shuffled records');
  assert.deepEqual(live({ ...book(marks), sortMode: 'nameAsc' }), { s: true, m: true });
  assert.equal(marks[0].end.name, 'c', 'Nothing is rewritten');
});
test('折叠块：所在页被折叠的项，连续的一串合成一项；其余原样', () => {
  const b = book([
    { id: '1', name: 'a', f: 0.1, at: 1 },
    { id: '2', name: 'b', f: 0.1, at: 2, end: { name: 'c', f: 0.5, at: 3 } },
    { id: '3', name: 'c', f: 0.2, at: 4 },
    { id: '4', name: 'v', t: 1, at: 5 },
    { id: '5', name: 'gone', f: 0, at: 6 },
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
    { id: '1', name: 'a', f: 0.2, at: 1 },
    { id: '2', name: 'b', f: 0.5, at: 2 },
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
  b.bookmarks.push({ id: '3', name: 'c', f: 0.1, at: 3 });
  const added = cached(b);
  assert.notEqual(added, first, 'A bookmark added');
  assert.equal(added.ents.length, 3);
  b.bookmarks[0].end = { name: 'c', f: 0.9, at: 4 };
  const ended = cached(b);
  assert.notEqual(ended, added, 'A section end added');
  assert.equal(ended.ents.length, 4);
  b.bookmarks[1].f = 0.7;
  assert.notEqual(cached(b), ended, 'A position changed');
  const before = cached(b);
  b.pages = [...pages, { name: 'x' }];
  assert.notEqual(cached(b), before, 'The pages changed');
});
