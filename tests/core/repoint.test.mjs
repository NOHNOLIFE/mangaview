// core/repoint.ts：导出后启用新文件包的纯逻辑：能否启用、由扫描到的组建出同 id 的新书目（单文件夹、合并作品、压缩包、虚拟书）、
// 页名换算表、阅读位置与别的虚拟书的引用换算、视频的图的新键、原位置。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  frameMoves,
  pageTable,
  placesOf,
  rebuildRecord,
  remapAnchor,
  remapRefs,
  repointCheck,
  volumeKeys,
} from '../../src/core/repoint.ts';
import { buildHib } from '../../src/core/hib.ts';
import { planBook } from '../../src/core/exportplan.ts';
import { newBook } from '../../src/core/normalize.ts';
import { bind } from '../../src/core/virtual.ts';

const dir = (name) => ({ kind: 'directory', name });
const fileRef = (name) => ({ kind: 'file', name });
const hibOf = (book, plan, pos) =>
  buildHib(book, { pathOf: plan.pathOf, subOf: plan.subOf, pos, version: 't', now: 1 });
const RULES = { rules: 'windows' };

test('repointCheck: only complete, successful exports of books other than the loose images', () => {
  const book = newBook({ title: 'A', sources: [{ key: '', title: 'A' }], pages: [{ name: '1.jpg' }] }),
    loose = newBook({ title: null, pages: [{ name: '1.jpg' }] }),
    done = { ok: true, folder: {}, plan: {}, hib: {}, skipped: 0 };
  assert.equal(repointCheck({ ...done, book }), 'ok');
  assert.equal(repointCheck({ ...done, book, skipped: 2 }), 'partial');
  assert.equal(repointCheck({ ...done, book: loose }), 'loose');
  assert.equal(repointCheck({ book, ok: false, skipped: 0, error: 'NotFoundError' }), null);
  assert.equal(repointCheck({ book, ok: false, skipped: 0, cancelled: true }), null);
});

test('rebuildRecord: a folder book keeps its id, library fields and user data; pages come from the scan', () => {
  const old = newBook({
    title: 'Folio',
    name: 'Folio Shown',
    path: 'Lib/Folio',
    place: 'library',
    rank: 7,
    rating: 8,
    tags: ['t'],
    sources: [{ key: '', title: 'Folio', path: 'Lib/Folio', dir: dir('Folio') }],
    pages: [{ name: '1.jpg', w: 300, h: 420 }, { name: 'clip.mp4' }],
    bookmarks: [{ id: 'b1', page: 'clip.mp4', t: 2, name: 'm', created: 1 }],
    mediaPos: [{ page: 'clip.mp4', t: 3 }],
    customCover: { bm: null, r: 1.4, at: 5 },
    fp: { thumb: true, pic: '1.jpg' },
    coverRatio: 1.4,
  });
  old.added = 11;
  old.updatedAt = 22;
  const plan = planBook(old, RULES),
    out = dir('Folio Shown'),
    groups = [
      { title: 'Folio Shown', dir: out, path: 'Folio Shown', pages: [{ name: '1.jpg' }, { name: 'clip.mp4' }] },
    ],
    r = rebuildRecord(
      old,
      groups,
      { at: 'folder', root: 'Folio Shown', title: 'Folio Shown', dir: out },
      plan,
      hibOf(old, plan, { name: 'clip.mp4', f: 0.5 }),
    );
  const b = r.book;
  assert.equal(b.id, old.id);
  assert.deepEqual([b.added, b.updatedAt, b.place, b.rank, b.coverRatio], [11, 22, 'library', 7, 1.4]);
  assert.deepEqual([b.title, b.name, b.path, b.rating, b.tags], ['Folio Shown', undefined, 'Folio Shown', 8, ['t']]);
  assert.equal(b.sources.length, 1);
  assert.equal(b.sources[0].dir, out);
  assert.equal(b.sources[0].key, '');
  assert.deepEqual(
    b.pages.map((p) => [p.name, p.w ?? null, p.h ?? null]),
    [
      ['1.jpg', 300, 420],
      ['clip.mp4', null, null],
    ],
  );
  assert.deepEqual(b.bookmarks, [{ id: 'b1', page: 'clip.mp4', t: 2, name: 'm', created: 1 }]);
  assert.deepEqual(b.mediaPos, [{ page: 'clip.mp4', t: 3 }]);
  assert.deepEqual(b.customCover, { bm: null, r: 1.4, at: 5 }, 'a cover taken from the screen is kept (same key)');
  assert.deepEqual(b.fp, { thumb: true, pic: '1.jpg' });
  assert.equal(b.roots, undefined);
  assert.deepEqual(
    [...r.table],
    [
      ['1.jpg', '1.jpg'],
      ['clip.mp4', 'clip.mp4'],
    ],
  );
  assert.deepEqual(r.pos, { name: 'clip.mp4', f: 0.5 });
});

test('rebuildRecord: a merged work becomes one rooted at the exported folder; renamed volumes are mapped', () => {
  // 两卷同名（a/Vol、b/Vol）：导出成 Vol 与 Vol (2)，页名随之改变。
  const old = newBook({
    title: 'Duo',
    sources: [
      { key: 'a/Vol', title: 'Vol', path: 'Duo/a/Vol' },
      { key: 'b/Vol', title: 'Vol', path: 'Duo/b/Vol' },
    ],
    pages: [
      { name: 'a/Vol/1.jpg', src: 'a/Vol' },
      { name: 'b/Vol/1.jpg', src: 'b/Vol' },
      { name: 'b/Vol/v.mp4', src: 'b/Vol' },
    ],
    bookmarks: [{ id: 'm', page: 'b/Vol/1.jpg', f: 0.5, created: 1 }],
  });
  const plan = planBook(old, RULES),
    root = dir('Duo');
  assert.equal(plan.pathOf('b/Vol/1.jpg'), 'Vol (2)/1.jpg');
  const groups = [
    { title: 'Vol', dir: dir('Vol'), path: 'Duo/Vol', pages: [{ name: '1.jpg' }] },
    { title: 'Vol (2)', dir: dir('Vol (2)'), path: 'Duo/Vol (2)', pages: [{ name: '1.jpg' }, { name: 'v.mp4' }] },
  ];
  const r = rebuildRecord(old, groups, { at: 'folder', root: 'Duo', title: 'Duo', dir: root }, plan, hibOf(old, plan));
  assert.deepEqual(
    r.book.sources.map((s) => [s.key, s.title, s.path]),
    [
      ['Vol', 'Vol', 'Duo/Vol'],
      ['Vol (2)', 'Vol (2)', 'Duo/Vol (2)'],
    ],
  );
  assert.deepEqual(r.book.roots, [root]);
  assert.deepEqual([r.book.title, r.book.path], ['Duo', 'Duo']);
  assert.deepEqual(
    r.book.pages.map((p) => [p.name, p.src]),
    [
      ['Vol/1.jpg', 'Vol'],
      ['Vol (2)/1.jpg', 'Vol (2)'],
      ['Vol (2)/v.mp4', 'Vol (2)'],
    ],
  );
  assert.deepEqual(
    [...r.table],
    [
      ['a/Vol/1.jpg', 'Vol/1.jpg'],
      ['b/Vol/1.jpg', 'Vol (2)/1.jpg'],
      ['b/Vol/v.mp4', 'Vol (2)/v.mp4'],
    ],
  );
  assert.deepEqual(
    r.book.bookmarks.map((m) => m.page),
    ['Vol (2)/1.jpg'],
  );
  // 视频的图：本书自己的键改到新页名。
  assert.deepEqual(
    frameMoves(old, r.table, (b, p) => b.id + ':vt:' + p.name),
    [{ from: old.id + ':vt:b/Vol/v.mp4', to: old.id + ':vt:Vol (2)/v.mp4', move: true }],
  );
});

test('rebuildRecord: an archive book points at the written archive and remembers its folder', () => {
  const old = newBook({
    title: 'Packed',
    sources: [
      {
        key: '',
        title: 'Packed',
        path: 'pk/Packed',
        locator: { provider: 'pack', uri: '', fingerprint: 'x:1:Packed.zip' },
        file: [fileRef('Packed.zip')],
      },
    ],
    pages: [{ name: 'p1.jpg' }, { name: 'p2.jpg' }],
  });
  const plan = planBook(old, RULES),
    zip = fileRef('Packed.zip'),
    parent = dir('out'),
    groups = [
      {
        title: 'Packed',
        path: 'Packed',
        locator: { provider: 'pack', uri: '', fingerprint: 'y:2:Packed.zip' },
        file: [zip],
        pages: [{ name: 'p1.jpg' }, { name: 'p2.jpg' }],
      },
    ];
  const r = rebuildRecord(old, groups, { at: 'pack', root: 'Packed', title: 'Packed', parent }, plan, hibOf(old, plan));
  const s = r.book.sources[0];
  assert.deepEqual(
    [s.key, s.locator.fingerprint, s.file[0], s.parent, s.dir],
    ['', 'y:2:Packed.zip', zip, parent, undefined],
  );
  assert.deepEqual(placesOf(old), ['Packed.zip']);
});

test('rebuildRecord: a virtual book becomes an ordinary book sorted by name; refs elsewhere and anchors are remapped', () => {
  const lib = new Map();
  bind((id) => lib.get(id));
  const orig = newBook({
    title: 'O',
    sources: [{ key: '', title: 'O' }],
    pages: [{ name: 'a.jpg' }, { name: 'v.mp4' }],
  });
  lib.set(orig.id, orig);
  const v = newBook({
    virtual: true,
    title: 'Mix',
    ordered: 'manual',
    sort: null,
    pages: [
      { name: 'v1', file: 'v.mp4', ref: { book: orig.id, page: 'v.mp4' } },
      { name: 'v2', file: 'a.jpg', ref: { book: orig.id, page: 'a.jpg' } },
      { name: 'v3', file: 'v.mp4', ref: { book: orig.id, page: 'v.mp4' }, a: 1, b: 2 },
    ],
    order: ['v1', 'v2', 'v3'],
    bookmarks: [{ id: 'k', page: 'v3', t: 1.5, name: 'n', created: 1 }],
  });
  lib.set(v.id, v);
  const plan = planBook(v, RULES);
  const groups = [
    {
      title: 'Mix',
      dir: dir('Mix'),
      path: 'Mix',
      pages: [{ name: '0001 v.mp4' }, { name: '0002 a.jpg' }, { name: '0003 v.mp4' }],
    },
  ];
  const r = rebuildRecord(
    v,
    groups,
    { at: 'folder', root: 'Mix', title: 'Mix', dir: dir('Mix') },
    plan,
    hibOf(v, plan),
  );
  const b = r.book;
  assert.deepEqual([b.virtual, b.order, b.ordered, b.sort], [undefined, undefined, undefined, 'nameAsc']);
  assert.deepEqual(
    b.pages.map((p) => [p.name, p.ref ?? null, p.a ?? null, p.b ?? null]),
    [
      ['0001 v.mp4', null, null, null],
      ['0002 a.jpg', null, null, null],
      ['0003 v.mp4', null, 1, 2],
    ],
  );
  assert.deepEqual(
    b.bookmarks.map((m) => [m.page, m.t]),
    [['0003 v.mp4', 1.5]],
  );
  assert.deepEqual(remapAnchor({ name: 'v2', f: 0.3 }, r.table), { name: '0002 a.jpg', f: 0.3 });
  assert.equal(remapAnchor({ name: 'gone', f: 0.3 }, r.table), null);
  assert.equal(remapAnchor(null, r.table), null);
  assert.deepEqual(placesOf(v), [], 'a virtual book has no files of its own');
  // 视频的图：整个文件的视频原来用原书的键（复制），带范围的用虚拟书自己的键（改键）。
  const key = (book, p) => (p.ref && p.a == null ? p.ref.book + ':vt:' + p.ref.page : book.id + ':vt:' + p.name);
  assert.deepEqual(frameMoves(v, r.table, key), [
    { from: orig.id + ':vt:v.mp4', to: v.id + ':vt:0001 v.mp4', move: false },
    { from: v.id + ':vt:v3', to: v.id + ':vt:0003 v.mp4', move: true },
  ]);
});

test('remapRefs: virtual pages (visible and parked) follow the new page names; unmatched refs stay for parking', () => {
  const id = 'book-1',
    table = pageTable(
      ['x/1.jpg', 'x/2.jpg', 'x/3.jpg'],
      (n) => n.replace('x/', 'y/'),
      (f) => (f === 'y/3.jpg' ? null : f),
    );
  assert.deepEqual(
    [...table],
    [
      ['x/1.jpg', 'y/1.jpg'],
      ['x/2.jpg', 'y/2.jpg'],
      ['x/3.jpg', null],
    ],
  );
  const v1 = {
      virtual: true,
      pages: [
        { name: 'v1', ref: { book: id, page: 'x/1.jpg' } },
        { name: 'v2', ref: { book: 'other', page: 'x/1.jpg' } },
        { name: 'v3', ref: { book: id, page: 'x/3.jpg' } },
      ],
      parked: [{ name: 'v4', ref: { book: id, page: 'x/2.jpg' } }],
    },
    v2 = { virtual: true, pages: [{ name: 'w', ref: { book: 'other', page: 'x/1.jpg' } }] };
  assert.deepEqual(remapRefs([v1, v2], id, table), [v1]);
  assert.deepEqual(
    [...v1.pages, ...v1.parked].map((p) => [p.name, p.ref.book, p.ref.page]),
    [
      ['v1', id, 'y/1.jpg'],
      ['v2', 'other', 'x/1.jpg'],
      ['v3', id, 'x/3.jpg'],
      ['v4', id, 'y/2.jpg'],
    ],
  );
});

test('volumeKeys and placesOf for merged works', () => {
  const groups = [
    { title: 'B', path: 'R/B', pages: [] },
    { title: 'A', path: 'R/A', pages: [] },
  ];
  assert.deepEqual(
    volumeKeys(groups, { at: 'folder', root: 'R' }).map((x) => [x.group.title, x.key]),
    [
      ['A', 'A'],
      ['B', 'B'],
    ],
  );
  const m = newBook({
    title: 'R',
    path: 'Lib/R',
    sources: [
      { key: 'A', title: 'A', path: 'Lib/R/A' },
      { key: 'B', title: 'B', path: 'Lib/R/B' },
    ],
    pages: [],
  });
  assert.deepEqual(placesOf(m), ['Lib/R']);
  delete m.path;
  assert.deepEqual(placesOf(m), ['Lib/R/A', 'Lib/R/B']);
});
