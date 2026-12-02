import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMarks, unionById, BY_ID, parse, merge, replace, strip, BackupError } from '../../src/core/backup.ts';

test('合并备份：书签按 id 取并集，本机的保留', () => {
  const mine = [
    { id: 'a', page: '1', f: 0.5 },
    { id: 'b', page: '3', f: 0.2 },
  ];
  const theirs = [
    { id: 'a', page: '9', f: 0.9 },
    { id: 'c', page: '0', f: 0.1 },
  ];
  const out = mergeMarks(
    mine.map((m) => ({ ...m })),
    theirs,
  );
  assert.deepEqual(
    out.map((m) => [m.id, m.page]),
    [
      ['a', '1'],
      ['b', '3'],
      ['c', '0'],
    ],
    '本机已有的不被覆盖，备份里多出的接在后面',
  );
});
test('合并备份：收藏的播放列表按 id 取并集，本机的保留', () => {
  const mine = JSON.stringify([
    { id: 'a', name: 'Mine', items: [] },
    { id: 'b', name: 'B', items: [] },
  ]);
  const theirs = JSON.stringify([
    { id: 'b', name: 'B renamed', items: [{ book: 'x', page: '1.wav' }] },
    { id: 'c', name: 'C', items: [] },
  ]);
  assert.deepEqual(
    JSON.parse(unionById(mine, theirs)).map((f) => f.id + ':' + f.name),
    ['a:Mine', 'b:B', 'c:C'],
  );
  assert.equal(unionById(null, theirs), theirs, 'Nothing here yet: take the backup');
  assert.equal(unionById('{bad', theirs), theirs);
  assert.equal(unionById(mine, 'null'), mine, 'A broken backup value leaves this one alone');
});
test('按 id 合并的存储键：收藏的播放列表、搜索预设、书架预设', () => {
  assert.ok(BY_ID.has('mv2:playlists'));
  assert.ok(BY_ID.has('mv2:shelfPresets'));
  assert.ok(BY_ID.has('mv2:shelfSets'));
});
const backup = (patch = {}) => ({
  text: async () =>
    JSON.stringify({
      app: 'MangaView',
      format: 2,
      exported: '2026-01-01T00:00:00Z',
      storage: { 'mv2:fit': 'true', other: '1' },
      books: [{ id: 'a', pages: [{ name: '1.png' }], roots: [1], sources: [{ key: '', dir: {}, missing: true }] }],
      ...patch,
    }),
});
test('导入校验：格式、版本、书目的结构；通过后书带上标签与书签数组，只留 mv2: 键', async () => {
  const bad = async (patch, key) =>
    await assert.rejects(parse(backup(patch)), (e) => e instanceof BackupError && e.key === key);
  await bad({ app: 'Other' }, 'bakNotBackup');
  await bad({ format: 1 }, 'bakInvalid');
  await bad({ format: 3 }, 'bakNewer');
  await bad(
    {
      books: [
        { id: 'a', pages: [] },
        { id: 'a', pages: [] },
      ],
    },
    'bakInvalid',
  );
  await bad({ books: [{ id: 'a' }] }, 'bakInvalid');
  await bad({ thumbs: [{ key: 'a:cover' }] }, 'bakInvalid');
  await assert.rejects(parse({ text: async () => '{bad' }), { key: 'bakInvalid' });
  const data = await parse(backup());
  assert.deepEqual(data.storage, [['mv2:fit', 'true']]);
  assert.deepEqual(data.books[0].tags, []);
  assert.deepEqual(data.books[0].bookmarks, []);
  assert.equal('roots' in data.books[0], false);
  assert.deepEqual(data.books[0].sources, [{ key: '' }]);
});
test('虚拟书随备份导出与导入：引用原样保留，引用不全的页跳过', async () => {
  const page = { name: 'v1', file: '1.png', ref: { book: 'A', page: '1.png' }, a: 2.5 };
  const v = { id: 'v', virtual: true, sources: [], ordered: 'manual', order: ['v1'], pages: [page, { name: 'x' }] };
  const out = JSON.parse(JSON.stringify(strip(v)));
  assert.deepEqual(out.pages[0], page);
  const data = await parse(backup({ books: [out] }));
  assert.deepEqual(data.books[0].pages, [page], 'The incomplete page is skipped');
  assert.deepEqual([data.books[0].virtual, data.books[0].ordered], [true, 'manual']);
});
test('导出前去掉句柄与会话标记', () => {
  const out = strip({ id: 'a', roots: [1], sources: [{ key: 'k', title: 'T', dir: {}, missing: true }], pages: [] });
  assert.deepEqual(out, { id: 'a', sources: [{ key: 'k', title: 'T' }], pages: [] });
});
function fake() {
  // 与真正的 localStorage 一样：键是对象自己的可枚举属性，方法不可枚举。
  const store = {},
    ls = {
      get: (k) => store[k],
      set: (k, v) => (store[k] = v),
      has: (k) => k in store,
    };
  const methods = {
    getItem: (k) => store[k] ?? null,
    setItem: (k, v) => (store[k] = String(v)),
    removeItem: (k) => delete store[k],
  };
  for (const [k, f] of Object.entries(methods)) Object.defineProperty(store, k, { value: f });
  globalThis.localStorage = store;
  const log = [];
  // StorageAdapter 的替身（只有备份用到的 books / thumbs / kv）：kv 读写上面的 localStorage 替身。
  const storage = {
    books: {
      getAllKeys: async () => ['mine', 'only-stored'],
      get: async (id) => ({ id, tags: [], bookmarks: [] }),
      clear: async () => log.push(['clear']),
      putMany: async (items) => log.push(['putMany', 'books', items.length]),
    },
    thumbs: {
      getAllKeys: async () => ['a:cover'],
      clear: async () => log.push(['clear']),
      putMany: async (items) => log.push(['putMany', 'thumbs', items.length]),
    },
    kv: {
      get: (k) => store[k] ?? null,
      set: (k, v) => (store[k] = String(v)),
      remove: (k) => delete store[k],
      keys: () => Object.keys(store),
    },
  };
  const env = { flush() {}, select: (b) => log.push(['select', b]), books: new Map(), storage };
  return { ls, log, env };
}
test('合并导入：书目与缩略图各一个事务，本机的书只并入标签、书签，按 id 合并的设置取并集、其余覆盖', async () => {
  const { ls, log, env } = fake();
  env.books.set('mine', { id: 'mine', tags: ['x'], bookmarks: [{ id: 'm1', page: '1', f: 0 }] });
  ls.set('mv2:shelfPresets', JSON.stringify([{ id: 'p1', name: 'Mine' }]));
  ls.set('mv2:last', '"keep"');
  const thumbs = [
    { key: 'a:cover', value: {} },
    { key: 'b:cover', value: {} },
  ];
  const storage = [
    [
      'mv2:shelfPresets',
      JSON.stringify([
        { id: 'p1', name: 'Theirs' },
        { id: 'p2', name: 'New' },
      ]),
    ],
    ['mv2:last', '"other"'],
    ['mv2:fit', 'true'],
  ];
  const books = ['mine', 'only-stored', 'new'].map((id) => ({ id, tags: ['t'], bookmarks: [{ id: 'b' + id }] }));
  const r = await merge(env, { books, thumbs, storage });
  assert.deepEqual(r, { added: 1, merged: 2 });
  assert.deepEqual(log, [
    ['putMany', 'books', 3],
    ['putMany', 'thumbs', 1],
  ]);
  assert.deepEqual(env.books.get('mine').tags, ['x', 't']);
  assert.deepEqual(
    env.books.get('mine').bookmarks.map((m) => m.id),
    ['m1', 'bmine'],
  );
  assert.deepEqual(
    JSON.parse(ls.get('mv2:shelfPresets')).map((p) => p.id + ':' + p.name),
    ['p1:Mine', 'p2:New'],
  );
  assert.equal(ls.get('mv2:last'), '"keep"');
  assert.equal(ls.get('mv2:fit'), 'true');
});
test('替换导入：先清空再各用一个事务写入', async () => {
  const { ls, log, env } = fake();
  env.books.set('old', { id: 'old' });
  ls.set('mv2:custom', '1');
  ls.set('other', '1');
  await replace(env, {
    books: [{ id: 'a' }, { id: 'b' }],
    thumbs: [{ key: 'k', value: {} }],
    storage: [['mv2:fit', 'true']],
  });
  assert.equal(env.books.size, 0);
  assert.deepEqual(log, [['select', null], ['clear'], ['clear'], ['putMany', 'books', 2], ['putMany', 'thumbs', 1]]);
  assert.equal(ls.has('mv2:custom'), false);
  assert.equal(ls.get('other'), '1');
  assert.equal(ls.get('mv2:fit'), 'true');
});
