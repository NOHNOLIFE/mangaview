import test from 'node:test';
import assert from 'node:assert/strict';
import { newBook, folderSource, normalize } from '../../src/core/normalize.mjs';

test('newBook：建书记录的默认值只在这里，传入的字段覆盖默认', () => {
  const a = newBook(),
    b = newBook({ title: 'B', place: 'library', rank: 3 });
  assert.notEqual(a.id, b.id);
  assert.ok(Number.isFinite(a.added));
  assert.equal(a.place, 'shelf');
  assert.equal(a.sortOverride, null);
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
