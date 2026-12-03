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

// 压缩包书（2.3.x）：源没有 dir，记 locator（包内目录前缀 + 包指纹）、file（包文件句柄，@device）、enc（有加密条目）、pass（记住的密码，@sync）。
// 句柄在这里用带原型的替身（同 FileSystemFileHandle：不是普通对象、带 kind 与 name）。
class FakeHandle {
  constructor(name) {
    this.kind = 'file';
    this.name = name;
  }
}
const pack23 = () => ({
  id: 'p1',
  schemaVersion: 1,
  title: 'Gamma',
  added: 1700000002000,
  place: 'shelf',
  sort: null,
  tags: [],
  bookmarks: [{ id: 'm2', page: '02.jpg', f: 0 }],
  mediaPos: [],
  subPick: [],
  sources: [
    {
      key: '',
      title: 'Gamma',
      path: 'Gamma',
      locator: { provider: 'pack', uri: '', fingerprint: '00112233445566778899aabb:1234:Gamma.zip' },
      file: [new FakeHandle('Gamma.zip')],
      enc: true,
      pass: 'secret',
    },
  ],
  pages: [{ name: '01.jpg' }, { name: '02.jpg' }],
});
test('冻结样本：压缩包书的源字段读入时原样保留，类型不对的去掉', () => {
  const b = normalize(pack23());
  assert.deepEqual(b.sources[0].locator, {
    provider: 'pack',
    uri: '',
    fingerprint: '00112233445566778899aabb:1234:Gamma.zip',
  });
  assert.equal(b.sources[0].file.length, 1);
  assert.equal(b.sources[0].file[0].name, 'Gamma.zip');
  assert.equal(b.sources[0].enc, true);
  assert.equal(b.sources[0].pass, 'secret');
  const bad = pack23();
  Object.assign(bad.sources[0], { locator: { provider: 'pack' }, file: 'x', enc: 'yes', pass: 7 });
  const s = normalize(bad).sources[0];
  assert.deepEqual(
    ['locator', 'file', 'enc', 'pass'].map((k) => k in s),
    [false, false, false, false],
  );
  const empty = pack23();
  Object.assign(empty.sources[0], { file: [], pass: '' });
  assert.deepEqual(Object.keys(normalize(empty).sources[0]).sort(), ['enc', 'key', 'locator', 'path', 'title']);
  const junk = pack23();
  junk.sources[0].file = [{ kind: 'directory', name: 'x' }];
  assert.equal('file' in normalize(junk).sources[0], false);
});
test('冻结样本：备份导出剔除压缩包源的 file（@device），locator、enc 与记住的密码照常导出', async () => {
  const out = await build(env([normalize(pack23())]));
  const json = JSON.parse(await out.blob.text());
  assert.deepEqual(json.books[0].sources, [
    {
      key: '',
      title: 'Gamma',
      path: 'Gamma',
      locator: { provider: 'pack', uri: '', fingerprint: '00112233445566778899aabb:1234:Gamma.zip' },
      enc: true,
      pass: 'secret',
    },
  ]);
  const data = await parse(new File([out.blob], 'b.json'));
  assert.deepEqual(data.books[0].sources, json.books[0].sources);
  assert.deepEqual(data.books[0].bookmarks, [{ id: 'm2', page: '02.jpg', f: 0 }]);
});
