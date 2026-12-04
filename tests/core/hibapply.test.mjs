// core/hibapply.ts：读回随书存档时的页名换算、整份套用、组成合并作品时复制书签。
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathMap, applyHib, copyMarks } from '../../src/core/hibapply.ts';
import { buildHib, parseHib } from '../../src/core/hib.ts';
import { newBook } from '../../src/core/normalize.ts';

const single = () =>
  newBook({
    title: 'Book',
    sources: [{ key: '', title: 'Book', path: 'Lib/Book' }],
    pages: [{ name: '1.jpg' }, { name: '2.mp4' }],
  });
const merged = () =>
  newBook({
    title: 'M',
    sources: [
      { key: 'Vol 1', title: 'Vol 1', path: 'Lib/M/Vol 1' },
      { key: 'Vol 2', title: 'Vol 2', path: 'Lib/M/Vol 2' },
    ],
    pages: [
      { name: 'Vol 1/1.jpg', src: 'Vol 1' },
      { name: 'Vol 2/1.jpg', src: 'Vol 2' },
    ],
    parked: [{ name: 'Vol 2/9.jpg', src: 'Vol 2' }],
  });
const rel = (root) => (s) => (s.path === root ? '' : s.path.slice(root.length + 1));

test('pathMap: page names by path relative to the book root (single, merged with parked pages, pack)', () => {
  assert.deepEqual(
    [...pathMap(single(), rel('Lib/Book'))],
    [
      ['1.jpg', '1.jpg'],
      ['2.mp4', '2.mp4'],
    ],
  );
  assert.deepEqual(
    [...pathMap(merged(), rel('Lib/M'))],
    [
      ['Vol 1/1.jpg', 'Vol 1/1.jpg'],
      ['Vol 2/1.jpg', 'Vol 2/1.jpg'],
      ['Vol 2/9.jpg', 'Vol 2/9.jpg'],
    ],
  );
  const pack = newBook({
    title: 'P',
    sources: [{ key: '', title: 'P', locator: { uri: 'inner' } }],
    pages: [{ name: 'a.jpg' }],
  });
  assert.deepEqual([...pathMap(pack, (s) => s.locator.uri)], [['inner/a.jpg', 'a.jpg']]);
});

test('applyHib: an exported book round-trips onto a new book (marks, positions, ranges, name, pos)', () => {
  const src = merged();
  Object.assign(src, { name: 'Shown', rating: 8, tags: ['x'], sort: 'nameDesc' });
  src.bookmarks = [
    { id: 'm1', page: 'Vol 2/1.jpg', f: 0.5, created: 1 },
    { id: 'm2', page: 'Vol 1/1.jpg', f: 0.1, created: 2, name: 'n', named: true },
  ];
  src.mediaPos = [{ page: 'Vol 1/1.jpg', t: 3 }];
  src.pages[1].a = 2;
  src.customCover = { bm: 'm1', r: 1.4, at: 9 };
  const hib = parseHib(
    JSON.stringify(buildHib(src, { pathOf: (p) => p, pos: { name: 'Vol 2/1.jpg', f: 0.3 }, version: '1', now: 10 })),
  );
  const dst = merged();
  dst.pages[0].b = 7; // 页上原有的范围由存档替换
  dst.customCover = { bm: 'm1', r: 1, at: 1 };
  const paths = pathMap(dst, rel('Lib/M'));
  const pos = applyHib(dst, hib, { pageOf: (f) => paths.get(f) ?? null, keepCover: false });
  assert.deepEqual(pos, { name: 'Vol 2/1.jpg', f: 0.3 });
  assert.equal(dst.name, 'Shown');
  assert.equal(dst.title, 'M', 'the folder name stays the title');
  assert.equal(dst.rating, 8);
  assert.deepEqual(dst.tags, ['x']);
  assert.equal(dst.sort, 'nameDesc');
  assert.deepEqual(
    dst.bookmarks.map((m) => m.id + ':' + m.page),
    ['m1:Vol 2/1.jpg', 'm2:Vol 1/1.jpg'],
  );
  assert.deepEqual(dst.mediaPos, [{ page: 'Vol 1/1.jpg', t: 3 }]);
  assert.deepEqual(
    dst.pages.map((p) => [p.a, p.b]),
    [
      [undefined, undefined],
      [2, undefined],
    ],
  );
  assert.deepEqual(
    dst.customCover,
    { bm: 'm1', r: 1.4, at: 9 },
    'not kept: the archive cover is taken over (its thumbnail is grabbed again from the bookmark)',
  );
});

test('applyHib: display name, cleared fields and the custom cover kept only when it is the same bookmark', () => {
  const hibOf = (book) => parseHib(JSON.stringify(buildHib(book, { pathOf: (p) => p, version: '1', now: 1 })));
  const a = single();
  a.title = 'Orig';
  const b = single();
  Object.assign(b, { name: 'Old', rating: 3 });
  applyHib(b, hibOf(a), { pageOf: (f) => f, keepCover: true });
  assert.equal(b.name, 'Orig', 'the exported title differs from the folder name: kept as the display name');
  assert.equal(b.rating, undefined, 'taken over as a whole');
  const c = single();
  c.name = 'Old';
  applyHib(c, hibOf(single()), { pageOf: (f) => f, keepCover: true });
  assert.equal('name' in c, false, 'same as the folder name: no display name');
  const withCover = single();
  withCover.bookmarks = [{ id: 'k', page: '1.jpg', f: 0, created: 1 }];
  withCover.customCover = { bm: 'k', r: 2, at: 5 };
  const d = single();
  d.customCover = { bm: 'k', r: 1.5, at: 3 };
  applyHib(d, hibOf(withCover), { pageOf: (f) => f, keepCover: true });
  assert.deepEqual(
    d.customCover,
    { bm: 'k', r: 1.5, at: 3 },
    'same bookmark: the existing cover (and thumbnail) stays',
  );
  const e = single();
  e.customCover = { bm: 'other', r: 1, at: 3 };
  e.bookmarks = [{ id: 'other', page: '1.jpg', f: 0, created: 1 }];
  const old = e.customCover;
  applyHib(e, hibOf(withCover), { pageOf: (f) => f, keepCover: true });
  assert.deepEqual(e.customCover, { bm: 'k', r: 2, at: 5 }, 'another bookmark: the archive cover replaces it');
  assert.notEqual(e.customCover, old, 'a new object: the caller grabs its thumbnail');
  const f = single();
  f.customCover = { bm: 'k', r: 1, at: 3 };
  applyHib(f, hibOf(single()), { pageOf: (x) => x, keepCover: true });
  assert.equal(f.customCover, undefined, 'no cover in the archive: cleared');
});

test('copyMarks: new ids, renamed pages, unmatched and .pbf bookmarks dropped', () => {
  let n = 0;
  const out = copyMarks(
    [
      { id: 'a', page: '1.jpg', f: 0.2, created: 1 },
      { id: 'b', page: 'x.mp4', t: 5, name: 'p', from: 'pbf', created: 2 },
      { id: 'c', page: 'gone.jpg', f: 0, created: 3 },
      { id: 'd', page: 'v.mp4', t: 9, name: 'mine', named: true, created: 4 },
    ],
    (p) => (p === 'gone.jpg' ? null : 'K/' + p),
    () => 'new' + ++n,
  );
  assert.deepEqual(out, [
    { id: 'new1', page: 'K/1.jpg', f: 0.2, created: 1 },
    { id: 'new2', page: 'K/v.mp4', t: 9, name: 'mine', named: true, created: 4 },
  ]);
  assert.match(copyMarks([{ id: 'a', page: 'p', f: 0, created: 1 }], (p) => p)[0].id, /^[0-9a-f-]{36}$/);
});
