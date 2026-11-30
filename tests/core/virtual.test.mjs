import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isVirtual,
  bind,
  origin,
  originOf,
  fullOf,
  settleRefs,
  lostCount,
  virtualExpired,
  makePages,
  insertPages,
  reorder,
  lay,
  removePages,
  referring,
  dropOrigin,
  clips,
  lostNames,
  dropSlot,
  movesPages,
  stayAt,
} from '../../src/core/virtual.mjs';

const src = (id, names) => ({ id, pages: names.map((name) => ({ name, w: 800, h: 1120 })), sources: [{ key: '' }] });
const books = new Map();
const A = src('A', ['1.png', '2.png', '3.png', 'song.mp3']);
const B = src('B', ['x.png', 'y.png']);
books.set('A', A);
books.set('B', B);
bind((id) => books.get(id));
const vbook = (pages = []) => ({
  id: 'V',
  virtual: true,
  ordered: 'manual',
  sources: [],
  pages,
  bookmarks: [],
  mediaPos: [],
  subPick: [],
});
const names = (list) => list.map((p) => p.name);
const ref = (id, name, extra) => ({
  book: books.get(id),
  page: books.get(id).pages.find((p) => p.name === name),
  ...extra,
});

test('isVirtual and origin resolve references into non-virtual books only', () => {
  assert.equal(isVirtual(vbook()), true);
  assert.equal(isVirtual(A), false);
  const [p] = makePages([ref('A', '2.png')]);
  assert.deepEqual(p.ref, { book: 'A', page: '2.png' });
  assert.equal(p.file, '2.png');
  assert.equal(p.w, 800);
  assert.equal(origin(p).page, A.pages[1]);
  assert.equal(originOf(A, A.pages[0]).page, A.pages[0], 'A normal book is its own origin');
  const v = vbook([p]);
  assert.equal(originOf(v, p).book, A);
  assert.equal(origin({ ref: { book: 'nope', page: 'x' } }), null, 'Missing book');
  assert.equal(origin({ ref: { book: 'A', page: 'nope' } }), null, 'Missing page');
  const nested = { ...vbook(), id: 'V2' };
  books.set('V2', nested);
  assert.equal(origin({ ref: { book: 'V2', page: 'x' } }), null, 'Never nests');
  books.delete('V2');
  assert.equal(origin(A.pages[0]), null, 'A page without a reference has no origin');
});

test('makePages: a clip shares one clip id, names are unique, taking from a virtual book follows its references', () => {
  const pages = makePages([ref('A', '1.png'), ref('A', '1.png'), ref('B', 'x.png')]);
  assert.equal(pages.length, 3);
  assert.equal(new Set(names(pages)).size, 3, 'The same page twice gives two pages');
  assert.equal(new Set(pages.map((p) => p.clip)).size, 1);
  const v = vbook(pages);
  const again = makePages([{ book: v, page: pages[2] }]);
  assert.deepEqual(again[0].ref, { book: 'B', page: 'x.png' }, 'Resolved to the original page');
  assert.notEqual(again[0].clip, pages[2].clip);
  assert.deepEqual(
    makePages([{ book: v, page: { ...pages[0], ref: { book: 'A', page: 'gone' } } }]),
    [],
    'Lost pages are skipped',
  );
});

test('makePages: media ranges are clamped into the range the page already has', () => {
  const [full] = makePages([ref('A', 'song.mp3', { a: 10, b: 40.12345 })]);
  assert.deepEqual([full.a, full.b], [10, 40.123]);
  const [whole] = makePages([ref('A', 'song.mp3')]);
  assert.equal('a' in whole || 'b' in whole, false, 'No range means the whole file');
  const [zero] = makePages([ref('A', 'song.mp3', { a: 0, b: 5 })]);
  assert.deepEqual([zero.a, zero.b], [undefined, 5], 'A start at 0 is not recorded');
  const v = vbook([full]);
  const [inner] = makePages([{ book: v, page: full, a: 5, b: 60 }]);
  assert.deepEqual([inner.a, inner.b], [10, 40.123], 'Inside the range already there');
  const [part] = makePages([{ book: v, page: full, a: 20, b: 30 }]);
  assert.deepEqual([part.a, part.b], [20, 30]);
  const [bad] = makePages([{ book: v, page: full, a: 50, b: 55 }]);
  assert.deepEqual([bad.a, bad.b], [10, 40.123], 'A range outside falls back to the existing one');
  const [img] = makePages([ref('A', '1.png', { a: 3, b: 4 })]);
  assert.equal('a' in img, false, 'Images are whole pages');
  A.pages[3].a = 12;
  A.pages[3].b = 50;
  const [normal] = makePages([ref('A', 'song.mp3', { a: 1 })]);
  assert.deepEqual([normal.a, normal.b], [12, 50], 'A range written on an ordinary page applies too');
  delete A.pages[3].a;
  delete A.pages[3].b;
});

test('settleRefs parks lost pages and brings them back to their place', () => {
  const p = makePages([ref('A', '1.png'), ref('B', 'x.png'), ref('A', '2.png'), ref('B', 'y.png')]);
  const v = vbook(p);
  assert.equal(settleRefs(v), false);
  assert.deepEqual(v.order, names(p));
  const memo = new Map();
  assert.equal(
    settleRefs(v, (b) => b.id !== 'B', memo),
    true,
    'B expired',
  );
  assert.deepEqual(names(v.pages), [p[0].name, p[2].name]);
  assert.deepEqual(names(v.parked), [p[1].name, p[3].name]);
  assert.equal(lostCount(v), 2);
  assert.equal(virtualExpired(v), false);
  assert.deepEqual(names(fullOf(v)), names(p), 'The full order is kept');
  assert.equal(
    settleRefs(v, (b) => b.id !== 'B'),
    false,
    'Nothing changes the second time',
  );
  assert.equal(settleRefs(v), true, 'B is back');
  assert.deepEqual(names(v.pages), names(p), 'Back in the original places');
  assert.equal('parked' in v, false);
  const all = vbook(makePages([ref('B', 'x.png')]));
  settleRefs(all, () => false);
  assert.equal(virtualExpired(all), true, 'Every page lost means expired');
  assert.equal(virtualExpired(vbook()), false, 'An empty virtual book is not expired');
  assert.equal(lostCount(A), 0);
  books.get('B').pages.shift();
  assert.equal(settleRefs(v), true, 'A page missing from the original table is lost');
  assert.deepEqual(names(v.parked), [p[1].name]);
  books.get('B').pages.unshift({ name: 'x.png', w: 800, h: 1120 });
  settleRefs(v);
  assert.equal(v.parked, undefined);
});

test('reorder moves pages before a position and keeps their relative order', () => {
  const p = makePages([ref('A', '1.png'), ref('A', '2.png'), ref('A', '3.png'), ref('B', 'x.png'), ref('B', 'y.png')]);
  const n = (list) => list.map((x) => p.indexOf(x));
  assert.deepEqual(n(reorder(p, p, [p[3].name, p[1].name], 0)), [1, 3, 0, 2, 4], 'To the front, keeping their order');
  assert.deepEqual(n(reorder(p, p, [p[0].name, p[1].name], 'end')), [2, 3, 4, 0, 1]);
  assert.deepEqual(n(reorder(p, p, [p[4].name], 'start')), [4, 0, 1, 2, 3]);
  assert.deepEqual(n(reorder(p, p, [p[0].name], 3)), [1, 2, 0, 3, 4], 'Before the page at the position');
  assert.deepEqual(
    n(reorder(p, p, [p[1].name, p[2].name], 2)),
    [0, 1, 2, 3, 4],
    'On a moved page: before the next page that stays',
  );
  assert.deepEqual(n(reorder(p, p, [p[3].name], 5)), [0, 1, 2, 4, 3], 'The end');
  const lost = [p[0], p[1], p[2]].map((x) => x);
  assert.deepEqual(
    n(reorder(p, [p[0], p[2], p[3], p[4]], [p[4].name], 1)),
    [0, 1, 4, 2, 3],
    'Positions count visible pages: before the second visible page, after a lost one',
  );
  assert.ok(lost);
});

test('lay and insertPages build the page table on the full order', () => {
  const p = makePages([ref('A', '1.png'), ref('B', 'x.png')]);
  const v = vbook([p[0]]);
  const more = makePages([ref('A', '2.png')]);
  lay(v, insertPages(fullOf(v), more, 'start'), (b) => b.id === 'A');
  assert.deepEqual(names(v.pages), [more[0].name, p[0].name]);
  assert.deepEqual(v.order, [more[0].name, p[0].name]);
  const lostOne = makePages([ref('B', 'y.png')]);
  lay(v, insertPages(fullOf(v), lostOne, 'end'), (b) => b.id === 'A');
  assert.deepEqual(names(v.pages), [more[0].name, p[0].name]);
  assert.deepEqual(names(v.parked), names(lostOne), 'Added while its book is unavailable: kept, hidden');
});

test('removePages takes bookmarks, play positions and subtitle picks with the pages', () => {
  const p = makePages([ref('A', '1.png'), ref('A', '2.png'), ref('A', 'song.mp3')]);
  const v = vbook(p);
  v.bookmarks = [
    { id: 'm1', page: p[0].name },
    { id: 'm2', page: p[1].name },
  ];
  v.mediaPos = [{ page: p[2].name, t: 3 }];
  v.subPick = [{ page: p[2].name, file: 'a.srt' }];
  assert.equal(removePages(v, [p[0].name, p[2].name, 'nope']), 2);
  assert.deepEqual(names(v.pages), [p[1].name]);
  assert.deepEqual(v.order, [p[1].name]);
  assert.deepEqual(
    v.bookmarks.map((m) => m.id),
    ['m2'],
  );
  assert.deepEqual([v.mediaPos, v.subPick], [[], []]);
  assert.equal(removePages(v, ['nope']), 0);
});

test('dropOrigin removes the pages that came from a deleted book from every virtual book', () => {
  const v1 = vbook(makePages([ref('A', '1.png'), ref('B', 'x.png')])),
    v2 = { ...vbook(makePages([ref('B', 'y.png')])), id: 'V2' },
    v3 = { ...vbook(makePages([ref('A', '2.png')])), id: 'V3' };
  settleRefs(v2, () => false); // lost pages count too
  assert.deepEqual(referring([v1, v2, v3], 'B'), [v1, v2]);
  assert.deepEqual(dropOrigin([v1, v2, v3], 'B'), [v1, v2]);
  assert.deepEqual(
    v1.pages.map((p) => p.ref.book),
    ['A'],
  );
  assert.equal(fullOf(v2).length, 0);
  assert.equal(v3.pages.length, 1);
  assert.deepEqual(dropOrigin([v1, v2, v3], 'B'), []);
});

test('clips: runs of adjacent pages with the same clip id; pages without one are no clip', () => {
  const pages = [{ clip: 'x' }, { clip: 'x' }, { clip: 'y' }, {}, { clip: 'x' }, { clip: 'x' }, { clip: 'x' }];
  assert.deepEqual(clips(pages), [
    { from: 0, to: 1, clip: 'x' },
    { from: 2, to: 2, clip: 'y' },
    { from: 4, to: 6, clip: 'x' },
  ]);
  assert.deepEqual(clips([]), []);
  const v = vbook(makePages([ref('A', '1.png'), ref('A', '2.png')]));
  v.pages.push(...makePages([ref('B', 'x.png')]));
  assert.deepEqual(
    clips(v.pages).map((c) => [c.from, c.to]),
    [
      [0, 1],
      [2, 2],
    ],
    'One add is one clip',
  );
});

test('lostNames: the names of the pages that cannot be shown', () => {
  const v = vbook(makePages([ref('A', '1.png'), ref('B', 'x.png')]));
  assert.deepEqual(lostNames(v), []);
  settleRefs(v, (b) => b.id !== 'B');
  assert.deepEqual(lostNames(v), [fullOf(v).find((p) => p.ref.book === 'B').name]);
});

test('dropSlot: the nearest cell, before it left of its centre and after it right of the centre', () => {
  // Two rows of three 100 x 100 cells (gap 10); the last cell stands for pages 5..6 (a fold block).
  const cells = [0, 1, 2, 3, 4, 5].map((k) => ({
    x: (k % 3) * 110,
    y: Math.floor(k / 3) * 110,
    w: 100,
    h: 100,
    at: k,
    end: k === 5 ? 6 : k,
  }));
  assert.deepEqual(dropSlot(cells, 10, 10), { cell: 0, after: false, at: 0 });
  assert.deepEqual(dropSlot(cells, 90, 50), { cell: 0, after: true, at: 1 });
  assert.deepEqual(dropSlot(cells, 115, 20), { cell: 1, after: false, at: 1 });
  assert.deepEqual(dropSlot(cells, 105, 20), { cell: 0, after: true, at: 1 }, 'In the gap: the nearer cell');
  assert.deepEqual(dropSlot(cells, 300, 60), { cell: 2, after: true, at: 3 });
  assert.deepEqual(dropSlot(cells, 5000, 5), { cell: 2, after: true, at: 3 }, 'Right of the row: after its last cell');
  assert.deepEqual(dropSlot(cells, 5, 5000), { cell: 3, after: false, at: 3 }, 'Below the grid: the nearest cell');
  assert.deepEqual(
    dropSlot(cells, 280, 160),
    { cell: 5, after: true, at: 7 },
    'After a fold block: after its last page',
  );
  assert.deepEqual(dropSlot(cells, 230, 160), { cell: 5, after: false, at: 5 }, 'Before a fold block: its first page');
  assert.equal(dropSlot([], 10, 10), null);
});

test('movesPages: a drop that leaves the order alone is not a move', () => {
  const v = vbook(makePages([ref('A', '1.png'), ref('A', '2.png'), ref('A', '3.png')])),
    [p0, p1, p2] = v.pages.map((p) => p.name),
    full = fullOf(v);
  assert.equal(movesPages(full, v.pages, [p1], 1), false, 'Dropped before itself');
  assert.equal(movesPages(full, v.pages, [p1], 2), false, 'Dropped right after itself');
  assert.equal(movesPages(full, v.pages, [p0, p1], 'start'), false);
  assert.equal(movesPages(full, v.pages, [p2], 'end'), false);
  assert.equal(movesPages(full, v.pages, [p0], 'end'), true);
  assert.equal(movesPages(full, v.pages, [p2], 0), true);
});

test('stayAt: the reading position stays on its page; a removed page falls back to the next, then the previous', () => {
  const old = ['a', 'b', 'c', 'd'];
  assert.equal(stayAt(old, ['d', 'a', 'c'], 'c'), 'c', 'Moved pages keep the reading page');
  assert.equal(stayAt(old, ['a', 'c', 'd'], 'b'), 'c', 'Removed: the next page that is left');
  assert.equal(stayAt(old, ['a', 'b'], 'c'), 'b', 'Nothing after it: the previous page');
  assert.equal(stayAt(old, [], 'a'), null);
  assert.equal(stayAt(old, ['a'], 'zz'), null, 'Not a page of this book');
});
