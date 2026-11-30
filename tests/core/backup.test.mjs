import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMarks, unionById, BY_ID, parse, merge, replace, strip, BackupError } from '../../src/core/backup.mjs';

test('合并备份：书签取并集，区段书签补缺（嵌套、交叉的也并入），本机的保留', () => {
  const mine = [
    { id: 'a', page: '1', f: 0.5, end: { page: '2', f: 0.5 } },
    { id: 'b', page: '3', f: 0.2 },
  ];
  const theirs = [
    { id: 'a', page: '1', f: 0.5, end: { page: '4', f: 0.1 } },
    { id: 'b', page: '3', f: 0.2, end: { page: '4', f: 0.9 } },
    { id: 'c', page: '0', f: 0.1, end: { page: '1', f: 0.9 } },
    { id: 'd', page: '5', f: 0.1, end: { page: '5', f: 0.8 } },
    { id: 'e', page: '9', f: 0.1, end: { page: '9', f: 0.5 } },
  ];
  const out = mergeMarks(
    mine.map((m) => ({ ...m })),
    theirs,
  );
  const get = (id) => out.find((m) => m.id === id);
  assert.deepEqual(get('a').end, { page: '2', f: 0.5 }, '本机已有的区段书签不被覆盖');
  assert.deepEqual(get('b').end, { page: '4', f: 0.9 }, '本机没有区段书签的同一个书签补上');
  assert.deepEqual(get('c').end, { page: '1', f: 0.9 }, '与已有区段交叉的区段书签照常并入（区段可以交叉）');
  assert.equal(get('c').page, '0');
  assert.deepEqual(get('d').end, { page: '5', f: 0.8 });
  assert.deepEqual(get('e').end, { page: '9', f: 0.5 }, '位置无法换算（页不存在）时照常保留');
  assert.equal(out.length, 5);
});
test('合并备份：媒体的区段书签与已有区段嵌套、交叉时照常并入', () => {
  const mine = [
    { id: 'i1', page: '1.jpg', f: 0.2, end: { page: '2.jpg', f: 0.5 } },
    { id: 'a1', page: 'a.webm', t: 10, end: { page: 'a.webm', t: 20 } },
  ];
  const incoming = [
    { id: 'a2', page: 'a.webm', t: 15, end: { page: 'a.webm', t: 30 } },
    { id: 'b1', page: 'b.webm', t: 15, end: { page: 'b.webm', t: 30 } },
    { id: 'a3', page: 'a.webm', t: 25, end: { page: 'a.webm', t: 28 } },
  ];
  const out = mergeMarks(structuredClone(mine), incoming);
  assert.deepEqual(
    out.map((m) => [m.id, !!m.end]),
    [
      ['i1', true],
      ['a1', true],
      ['a2', true],
      ['b1', true],
      ['a3', true],
    ],
    'Sections may nest and cross, so nothing is dropped',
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
test('导入 2.2.16 改名前的备份：书签与排序字段转成新名', async () => {
  const data = await parse(
    backup({
      books: [
        {
          id: 'a',
          pages: [{ name: '1.png' }],
          sortOverride: 'nameDesc',
          bookmarks: [{ id: 'm', name: '1.png', f: 0.5, at: 3, end: { name: '1.png', f: 0.9, at: 4 } }],
          mediaPos: [{ id: 'v.mp4', t: 2 }],
        },
      ],
    }),
  );
  const [b] = data.books;
  assert.equal(b.sort, 'nameDesc');
  assert.deepEqual(b.bookmarks, [
    { id: 'm', page: '1.png', f: 0.5, created: 3, end: { page: '1.png', f: 0.9, created: 4 } },
  ]);
  assert.deepEqual(b.mediaPos, [{ page: 'v.mp4', t: 2 }]);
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
  const env = {
    flush() {},
    select: (b) => log.push(['select', b]),
    books: new Map(),
    library: async (m, ...a) =>
      m === 'getAllKeys'
        ? ['mine', 'only-stored']
        : m === 'get'
          ? { id: a[0], tags: [], bookmarks: [] }
          : log.push([m]),
    thumbs: async (m) => (m === 'getAllKeys' ? ['a:cover'] : log.push([m])),
    putMany: async (store, items) => log.push(['putMany', store, items.length]),
  };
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
