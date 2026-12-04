import test from 'node:test';
import assert from 'node:assert/strict';
import { newBook, folderSource, normalize } from '../../src/core/normalize.ts';

test('newBook：建书记录的默认值只在这里，传入的字段覆盖默认', () => {
  const a = newBook(),
    b = newBook({ title: 'B', place: 'library', rank: 3 });
  assert.notEqual(a.id, b.id);
  assert.ok(Number.isFinite(a.added));
  assert.equal(a.place, 'shelf');
  assert.equal(a.sort, null);
  for (const k of ['tags', 'bookmarks', 'mediaPos', 'subPick', 'sources', 'pages']) assert.deepEqual(a[k], [], k);
  assert.notEqual(a.tags, b.tags, '各本书的数组互不共用');
  assert.deepEqual([b.title, b.place, b.rank], ['B', 'library', 3]);
});
test('folderSource：一组文件对应的源，路径与句柄有才带', () => {
  const dir = { kind: 'directory' };
  assert.deepEqual(folderSource({ title: 'A', dir, path: 'x/A', pages: [] }), {
    key: '',
    title: 'A',
    path: 'x/A',
    dir,
  });
  assert.deepEqual(folderSource({ title: 'V1', path: 'V1', pages: [] }, 'V1'), { key: 'V1', title: 'V1', path: 'V1' });
  assert.deepEqual(folderSource({ pages: [] }), { key: '', title: null });
  // 压缩包里的组：没有 dir，源只写 locator 与 file，有加密条目的记 enc
  const zip = { kind: 'file', name: 'B.zip' },
    locator = { provider: 'pack', uri: 'b/c', fingerprint: 'ff:9:B.zip' };
  const s = folderSource({ title: 'c', path: 'B/b/c', pages: [], locator, file: [zip], encrypted: true }, 'k');
  assert.deepEqual(s, { key: 'k', title: 'c', path: 'B/b/c', locator, file: [zip], enc: true });
  assert.notEqual(s.locator, locator, '复制一份，不与扫描结果共用');
});
test('读入时：数组字段不是数组就置空，place 取不到认识的值放书架，不补 added', () => {
  const b = normalize({ id: 'a', place: 'x', tags: 'bad', mediaPos: {}, subPick: null, pages: [{ name: '1.png' }] });
  assert.equal(b.place, 'shelf');
  assert.equal('added' in b, false);
  for (const k of ['tags', 'bookmarks', 'mediaPos', 'subPick', 'sources']) assert.deepEqual(b[k], [], k);
  assert.deepEqual(b.pages, [{ name: '1.png' }]);
  assert.equal(normalize({ id: 'b', place: 'library' }).place, 'library');
  assert.deepEqual(normalize({ id: 'x', sources: 'bad', pages: 3 }).sources, []);
  assert.deepEqual(normalize({ id: 'x', pages: 3 }).pages, []);
});
test('坏的源和字段跳过；暂存的页放回原位并按书的排序排好', () => {
  const b = normalize({
    id: 'b',
    place: 'library',
    sources: [{ key: 'V1', title: 'V1', missing: true }, null, { key: 3 }, { key: 'V2', title: 'V2' }],
    roots: 'bad',
    pages: [{ name: 'V2/1.png', src: 'V2' }],
    parked: [{ name: 'V1/1.png', src: 'V1' }],
  });
  assert.equal(b.place, 'library');
  assert.deepEqual(
    b.sources.map((s) => s.key),
    ['V1', 'V2'],
  );
  assert.equal(b.sources[0].missing, undefined);
  assert.equal('roots' in b, false);
  assert.equal('parked' in b, false);
  assert.deepEqual(
    b.pages.map((p) => p.name),
    ['V1/1.png', 'V2/1.png'],
  );
});
test('随书存档：hibSync 只能是 true，虚拟书不带；源的 parent 要像目录句柄', () => {
  const dir = { kind: 'directory', name: 'lib' };
  const b = normalize({
    id: 'b',
    hibSync: true,
    sources: [
      { key: 'a', title: 'a', parent: dir },
      { key: 'b', title: 'b', parent: { kind: 'file', name: 'x' } },
      { key: 'c', title: 'c', parent: 'lib' },
    ],
    pages: [],
  });
  assert.equal(b.hibSync, true);
  assert.equal(b.sources[0].parent, dir);
  assert.equal('parent' in b.sources[1], false);
  assert.equal('parent' in b.sources[2], false);
  assert.equal('hibSync' in normalize({ id: 'c', hibSync: 1, sources: [], pages: [] }), false);
  assert.equal('hibSync' in normalize({ id: 'v', virtual: true, hibSync: true, title: 'V', pages: [] }), false);
});
test('虚拟书：没有源、只有手动顺序；坏的页跳过，时间范围不合理的去掉，暂存的页按完整页序放回', () => {
  const page = (name, extra) => ({ name, file: name + '.png', ref: { book: 'A', page: name + '.png' }, ...extra });
  const b = normalize({
    id: 'v',
    virtual: true,
    sort: 'nameDesc',
    ordered: 'nameAsc',
    sources: [{ key: 'x' }],
    roots: [1],
    order: ['c', 'a', 'b'],
    pages: [page('a'), page('b', { a: -3, b: 2 }), { name: 'bad', file: 'bad.png' }, page('m', { a: 10, b: 4 }), null],
    parked: [page('c', { a: 'x' }), { name: 'd', file: 'd.png', ref: { book: 5 } }],
  });
  assert.deepEqual([b.virtual, b.ordered, b.sort, b.sources], [true, 'manual', null, []]);
  assert.equal('roots' in b, false);
  assert.equal('parked' in b, false);
  assert.deepEqual(
    b.pages.map((p) => p.name),
    ['c', 'a', 'b', 'm'],
    'The full order puts the parked page back',
  );
  assert.equal('a' in b.pages[0], false);
  assert.equal('a' in b.pages[2] || 'b' in b.pages[3], false, 'A range that cannot hold is dropped');
  assert.equal(b.pages[2].b, 2);
  assert.equal(normalize({ id: 'p', pages: [{ name: 'p' }] }).virtual, undefined, 'An ordinary book stays as it is');
});
