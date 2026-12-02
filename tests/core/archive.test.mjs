// 2.3.0 存档字段的冻结样本：2.2.24 形态的记录（没有 schemaVersion / updatedAt）经 normalize 升级，以及备份的导出 → 解析往返。
// 样本只含测试里手写的数据；以后改 normalize / backup 不得让这些断言变化（变了说明动了冻结的存档格式）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, upgrade, schemaOf, isNewerSchema, SCHEMA_VERSION } from '../../src/core/normalize.ts';
import { build, parse, BackupError } from '../../src/core/backup.ts';

// 2.2.24 的一本文件夹书与一本虚拟书（字段取自当时的记录形状）。
const folder224 = () => ({
  id: 'b1',
  title: 'Alpha',
  added: 1700000000000,
  place: 'library',
  sort: null,
  tags: ['action'],
  bookmarks: [{ id: 'm1', page: '1.svg', f: 0.5 }],
  mediaPos: [],
  subPick: [],
  sources: [{ key: '', title: 'Alpha', missing: true }],
  pages: [{ name: '1.svg', w: 60, h: 90 }],
});
const virtual224 = () => ({
  id: 'v1',
  title: 'Mix',
  added: 1700000001000,
  virtual: true,
  tags: [],
  bookmarks: [],
  pages: [{ name: 'p', file: 'p.svg', ref: { book: 'b1', page: '1.svg' } }],
});

test('冻结样本：2.2.24 的记录没有 schemaVersion，按 1 升级，其余字段原样', () => {
  const raw = folder224();
  assert.equal(schemaOf(raw), 1);
  assert.equal(isNewerSchema(raw), false);
  const b = normalize(raw);
  assert.equal(b.schemaVersion, 1);
  assert.equal(SCHEMA_VERSION, 1);
  assert.equal(b.updatedAt, undefined, '读入不写 updatedAt（只有用户修改才写）');
  assert.deepEqual([b.id, b.title, b.added, b.place, b.tags], ['b1', 'Alpha', 1700000000000, 'library', ['action']]);
  assert.deepEqual(b.bookmarks, [{ id: 'm1', page: '1.svg', f: 0.5 }]);
  assert.deepEqual(b.sources, [{ key: '', title: 'Alpha' }], '失效标记只在会话内有效，读入时清掉');
  const v = normalize(virtual224());
  assert.equal(v.schemaVersion, 1);
  assert.equal(v.virtual, true);
  assert.deepEqual(v.sources, []);
});
test('冻结样本：upgrade 不动已是当前版本的记录，更高版本的记录不降级', () => {
  const cur = { ...folder224(), schemaVersion: 1 };
  assert.deepEqual(upgrade({ ...cur }), cur);
  const newer = { ...folder224(), schemaVersion: 7, future: { x: 1 } };
  assert.equal(isNewerSchema(newer), true);
  const b = normalize(newer);
  assert.equal(b.schemaVersion, 7);
  assert.deepEqual(b.future, { x: 1 }, '不认识的字段原样保留');
  for (const bad of [0, -1, 1.5, '2', null]) assert.equal(schemaOf({ schemaVersion: bad }), 1, String(bad));
});

// 备份用的存储替身：只有导出用到的 kv / thumbs。
const env = (list) => {
  const store = { 'mv2:lang': '"en"', 'mv2:deckLast': 'x', other: 'y' };
  return {
    flush() {},
    select() {},
    books: new Map(list.map((b) => [b.id, b])),
    storage: {
      kv: { get: (k) => store[k] ?? null, keys: () => Object.keys(store) },
      thumbs: { getAllKeys: async () => [] },
      books: {},
    },
  };
};
test('冻结样本：备份往返，导出写 format 2 与 schemaVersion，解析后书目一致', async () => {
  const out = await build(env([normalize(folder224()), normalize(virtual224())]));
  const json = JSON.parse(await out.blob.text());
  assert.deepEqual(Object.keys(json), ['app', 'format', 'schemaVersion', 'exported', 'storage', 'books', 'thumbs']);
  assert.deepEqual([json.app, json.format, json.schemaVersion], ['MangaView', 2, 1]);
  assert.deepEqual(json.storage, { 'mv2:lang': '"en"' }, '只带 mv2: 键，deckLast 除外');
  assert.deepEqual([out.books, out.thumbs], [2, 0]);
  const data = await parse(new File([out.blob], 'b.json'));
  assert.deepEqual(
    data.books.map((b) => [b.id, b.schemaVersion]),
    [
      ['b1', 1],
      ['v1', 1],
    ],
  );
  assert.deepEqual(data.books[0].tags, ['action']);
  assert.deepEqual(data.books[0].bookmarks, [{ id: 'm1', page: '1.svg', f: 0.5 }]);
});
test('冻结样本：2.2.24 的备份（没有 schemaVersion）可导入；更高的数据版本拒绝', async () => {
  const old = {
    app: 'MangaView',
    format: 2,
    exported: '2026-01-01T00:00:00.000Z',
    storage: {},
    books: [folder224()],
    thumbs: [],
  };
  const read = (o) => parse({ text: async () => JSON.stringify(o) });
  assert.equal((await read(old)).books[0].schemaVersion, 1);
  await assert.rejects(read({ ...old, schemaVersion: 2 }), (e) => e instanceof BackupError && e.key === 'bakNewer');
  await assert.rejects(read({ ...old, schemaVersion: 'x' }), (e) => e instanceof BackupError && e.key === 'bakInvalid');
  await assert.rejects(read({ ...old, format: 3 }), (e) => e instanceof BackupError && e.key === 'bakNewer');
});
