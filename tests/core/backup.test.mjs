import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeMarks,
  unionById,
  BY_ID,
  parse,
  merge,
  replace,
  strip,
  build,
  inline,
  imageName,
  imageSum,
  BackupError,
} from '../../src/core/backup.ts';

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
test('随书存档：hibSync（@sync）随备份导出，包所在文件夹的句柄 parent（@device）去掉', () => {
  const out = strip({
    id: 'a',
    hibSync: true,
    sources: [{ key: '', title: 'P', locator: { provider: 'pack', uri: '' }, file: [{}], parent: {} }],
    pages: [],
  });
  assert.deepEqual(out, {
    id: 'a',
    hibSync: true,
    sources: [{ key: '', title: 'P', locator: { provider: 'pack', uri: '' } }],
    pages: [],
  });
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

// ---- 记忆图：手动导出内嵌全部记忆图；自动备份按摘要引用，parse 经 image 读回；inline 把引用转成内嵌。
function thumbEnv(recs) {
  const env = {
    flush() {},
    select() {},
    books: new Map([['a', { id: 'a', tags: [], bookmarks: [], pages: [] }]]),
    storage: {
      books: {},
      thumbs: { getAllKeys: async () => Object.keys(recs), get: async (k) => recs[k] },
      kv: { keys: () => [], get: () => null },
    },
  };
  return env;
}
const webp = (text) => new Blob([text], { type: 'image/webp' });
test('手动导出：内嵌全部记忆图（base64），不带停用的 :vp:；自动备份的 images 写在最后', async () => {
  const env = thumbEnv({
    'a:cover': { blob: webp('cover'), w: 4, h: 6 },
    'a:bm:1': { blob: webp('mark'), w: 4, h: 6 },
    'a:vt:v.mp4': { blob: webp('video'), w: 8, h: 6 },
    'a:vp:v.mp4': { blob: webp('pos'), w: 8, h: 6 },
  });
  const out = await build(env);
  const data = JSON.parse(await out.blob.text());
  assert.deepEqual(data.thumbs.map((x) => x.key).sort(), ['a:bm:1', 'a:cover', 'a:vt:v.mp4']);
  assert.equal(atob(data.thumbs.find((x) => x.key === 'a:cover').data), 'cover');
  assert.equal('images' in data, false);
  const sum = await imageSum(webp('cover'));
  const ref = { key: 'a:cover', sum, w: 4, h: 6, type: 'image/webp' };
  const auto = JSON.parse(await (await build(env, { thumbs: () => false, images: [ref], version: '1' })).blob.text());
  assert.deepEqual(auto.thumbs, []);
  assert.deepEqual(auto.images, [ref]);
  assert.deepEqual(Object.keys(auto).slice(-3), ['books', 'thumbs', 'images']);
});
test('摘要与文件名：同内容同摘要，32 位十六进制；扩展名按类型', async () => {
  const a = await imageSum(webp('x')),
    b = await imageSum(new Blob(['x']));
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, await imageSum(webp('y')));
  assert.equal(imageName(a, 'image/webp'), a + '.webp');
  assert.equal(imageName(a, 'image/png'), a + '.png');
  assert.equal(imageName(a, ''), a + '.webp');
});
test('导入按摘要引用的图：经 image 读回，读不到的跳过，已内嵌的同键不再读；摘要不合法拒绝；:vp: 丢掉', async () => {
  const one = webp('one'),
    sum = await imageSum(one),
    missing = await imageSum(webp('gone'));
  const store = new Map([[imageName(sum, 'image/webp'), new Blob(['one'])]]),
    asked = [];
  const image = async (name) => {
    asked.push(name);
    return store.get(name) ?? null;
  };
  const images = [
    { key: 'a:custom', sum, w: 4, h: 6, type: 'image/webp' },
    { key: 'a:bm:9', sum: missing, w: 4, h: 6, type: 'image/webp' },
    { key: 'a:cover', sum, w: 4, h: 6, type: 'image/webp' },
  ];
  const thumbs = [
    { key: 'a:cover', w: 1, h: 1, type: 'image/webp', data: btoa('inline') },
    { key: 'a:vp:v.mp4', w: 1, h: 1, type: 'image/webp', data: btoa('pos') },
  ];
  const data = await parse(backup({ thumbs, images }), image);
  assert.deepEqual(
    data.thumbs.map((x) => x.key),
    ['a:cover', 'a:custom'],
  );
  const custom = data.thumbs.find((x) => x.key === 'a:custom').value;
  assert.deepEqual([await custom.blob.text(), custom.blob.type, custom.w, custom.h], ['one', 'image/webp', 4, 6]);
  assert.equal(await data.thumbs[0].value.blob.text(), 'inline', 'The inline one wins');
  assert.equal(asked.length, 2);
  // 没给 image：引用照样校验，图不读
  assert.deepEqual((await parse(backup({ images }))).thumbs, []);
  await assert.rejects(parse(backup({ images: [{ key: 'a:cover', sum: '../x', w: 1, h: 1 }] }), image), {
    key: 'bakInvalid',
  });
  await assert.rejects(parse(backup({ images: {} })), { key: 'bakInvalid' });
});
test('另存为文件（inline）：引用转成内嵌，开头摘要不变；没有 images 的原样返回', async () => {
  const sum = await imageSum(webp('pic'));
  const file = new Blob([
    JSON.stringify({
      app: 'MangaView',
      format: 2,
      exported: '2026-01-01T00:00:00Z',
      version: '1',
      count: 1,
      storage: {},
      books: [{ id: 'a', pages: [] }],
      thumbs: [{ key: 'a:cover', w: 1, h: 1, type: 'image/webp', data: btoa('c') }],
      images: [
        { key: 'a:bm:1', sum, w: 4, h: 6, type: 'image/webp' },
        { key: 'a:bm:2', sum: '0'.repeat(32), w: 4, h: 6, type: 'image/webp' },
      ],
    }),
  ]);
  const out = await inline(file, async (name) => (name === imageName(sum, 'image/webp') ? new Blob(['pic']) : null));
  const text = await out.text(),
    data = JSON.parse(text);
  assert.match(text, /^\{"app":"MangaView","format":2,"exported":"[^"]+","version":"1","count":1,"storage"/);
  assert.equal('images' in data, false);
  assert.deepEqual(
    data.thumbs.map((x) => [x.key, atob(x.data)]),
    [
      ['a:cover', 'c'],
      ['a:bm:1', 'pic'],
    ],
  );
  const back = await parse(out);
  assert.deepEqual(
    back.thumbs.map((x) => x.key),
    ['a:cover', 'a:bm:1'],
  );
  const plain = new Blob(['{"app":"MangaView"}']);
  assert.equal(await inline(plain, async () => null), plain);
});
