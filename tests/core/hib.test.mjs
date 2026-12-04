// 书籍小存档（core/hib.ts）：写出只放约定的字段、页名换成相对路径；往返；坏字段跳过；高版本只读；换回页名时对不上的丢弃；
// 采用存档的新旧判定；包的内容身份与 packFingerprint 一致。
import test from 'node:test';
import assert from 'node:assert/strict';
import { HIB_NAME, buildHib, hibBeside, hibWins, identityOf, isHib, parseHib, readHib } from '../../src/core/hib.ts';
import { packFingerprint, packIdentity, samePack } from '../../src/pack/fingerprint.ts';

// 合并作品：页名为「源 key/文件名」，导出后每个源一个子文件夹（名取源的 title）。
const book = () => ({
  schemaVersion: 1,
  id: 'B1',
  added: 1,
  updatedAt: 500,
  place: 'shelf',
  rank: 9,
  title: 'Root',
  name: '我的书',
  path: 'x/Root',
  rating: 8.5,
  tags: ['热血', '完结'],
  sort: 'nameDesc',
  ordered: 'nameDesc',
  folderTime: 123,
  fp: { cover: { name: '1.jpg', size: 3, hash: 'aa:3' }, thumb: true },
  coverRatio: 1.4,
  sources: [
    { key: 'v1', title: 'Vol 1', dir: { kind: 'directory', name: 'Vol 1' } },
    { key: 'v2', title: 'Vol 2', dir: { kind: 'directory', name: 'Vol 2' } },
  ],
  pages: [
    { name: 'v1/1.jpg', src: 'v1', w: 10, h: 20, size: 3 },
    { name: 'v2/ep.mp4', src: 'v2', d: 100, a: 5, b: 60, subs: [{ file: 'ep.zh.srt' }] },
    { name: 'v2/song.mp3', src: 'v2', b: 30 },
    { name: 'v2/gone.mp4', src: 'v2', a: 1 },
  ],
  bookmarks: [
    { id: 'm1', page: 'v1/1.jpg', f: 0.25, created: 10 },
    { id: 'm2', page: 'v2/ep.mp4', t: 12.5, name: '高潮', named: true, created: 11, updatedAt: 20 },
    { id: 'm3', page: 'v2/ep.mp4', t: 3, name: '书签1', pbfName: 'x', from: 'pbf', created: 12 },
    { id: 'm4', page: 'v2/gone.mp4', t: 2, name: '书签2', created: 13 },
  ],
  mediaPos: [
    { page: 'v2/ep.mp4', t: 30 },
    { page: 'v2/gone.mp4', t: 4 },
  ],
  subPick: [{ page: 'v2/ep.mp4', f: 'ep.zh.srt' }],
  customCover: { bm: 'm2', r: 0.5625, at: 99 },
});
const PATHS = { 'v1/1.jpg': 'Vol 1/1.jpg', 'v2/ep.mp4': 'Vol 2/ep.mp4', 'v2/song.mp3': 'Vol 2/song.mp3' };
const pathOf = (n) => PATHS[n] ?? null;
const BOM = String.fromCharCode(0xfeff);

test('文件名：hibako.hib、包旁的 <包名>.hib；按扩展名识别', () => {
  assert.equal(HIB_NAME, 'hibako.hib');
  assert.equal(hibBeside('作品.cbz'), '作品.cbz.hib');
  assert.equal(isHib('作品.CBZ.HIB'), true);
  assert.equal(isHib('hibako.hib'), true);
  assert.equal(isHib('作品.cbz'), false);
});

test('buildHib：只放约定的字段，页名换成相对路径，没导出的页上的条目丢弃', () => {
  const hib = buildHib(book(), {
    pathOf,
    pos: { name: 'v2/ep.mp4', f: 0.3 },
    version: '2.2.36',
    now: 1000,
    pack: 'abc:42',
  });
  assert.deepEqual(hib, {
    app: 'HiBako',
    kind: 'book',
    format: 1,
    schemaVersion: 1,
    saved: 1000,
    version: '2.2.36',
    id: 'B1',
    updatedAt: 500,
    book: {
      title: 'Root',
      name: '我的书',
      rating: 8.5,
      tags: ['热血', '完结'],
      sort: 'nameDesc',
      bookmarks: [
        { id: 'm1', file: 'Vol 1/1.jpg', f: 0.25, created: 10 },
        { id: 'm2', file: 'Vol 2/ep.mp4', t: 12.5, name: '高潮', named: true, created: 11, updatedAt: 20 },
        { id: 'm3', file: 'Vol 2/ep.mp4', t: 3, name: '书签1', created: 12 },
      ],
      mediaPos: [{ file: 'Vol 2/ep.mp4', t: 30 }],
      subPick: [{ file: 'Vol 2/ep.mp4', f: 'ep.zh.srt' }],
      pages: [
        { file: 'Vol 2/ep.mp4', a: 5, b: 60 },
        { file: 'Vol 2/song.mp3', b: 30 },
      ],
      customCover: { file: 'Vol 2/ep.mp4', bm: 'm2', r: 0.5625, at: 99 },
    },
    pos: { file: 'Vol 2/ep.mp4', f: 0.3 },
    pack: 'abc:42',
  });
  const text = JSON.stringify(hib);
  for (const no of ['rank', 'place', 'folderTime', 'coverRatio', '"fp"', '"dir"', 'pbfName', '"from"', 'v1/1.jpg'])
    assert.ok(!text.includes(no), '不放 ' + no);
});

test('buildHib：字幕随页改名（subOf）；直接取画面的封面、找不到的阅读位置、没有包身份时不写', () => {
  const b = book();
  b.customCover = { bm: null, r: 1, at: 1 };
  const hib = buildHib(b, {
    pathOf,
    pos: { name: 'v2/gone.mp4', f: 0 },
    version: 'v',
    now: 1,
    subOf: (page) => (page === 'v2/ep.mp4' ? '0002 ep.zh.srt' : null),
  });
  assert.deepEqual(hib.book.subPick, [{ file: 'Vol 2/ep.mp4', f: '0002 ep.zh.srt' }]);
  assert.equal('customCover' in hib.book, false);
  assert.equal('pos' in hib, false);
  assert.equal('pack' in hib, false);
  const bare = buildHib(
    { ...b, name: undefined, rating: undefined, updatedAt: undefined, schemaVersion: undefined },
    { pathOf, version: 'v', now: 1 },
  );
  assert.equal(bare.schemaVersion, 1, '缺省按 1');
  for (const k of ['name', 'rating']) assert.equal(k in bare.book, false);
  assert.equal('updatedAt' in bare, false);
});

test('往返：buildHib → JSON → parseHib → readHib 得到新书的页名与字段', () => {
  const hib = buildHib(book(), { pathOf, pos: { name: 'v1/1.jpg', f: 0.7 }, version: 'v', now: 1 });
  const parsed = parseHib(JSON.stringify(hib, null, 2));
  assert.deepEqual(parsed, hib);
  // 读回时成为以导出文件夹为根的合并作品：源 key 变了，页名跟着变
  const back = { 'Vol 1/1.jpg': 'Vol 1/1.jpg', 'Vol 2/ep.mp4': 'Vol 2/ep.mp4' };
  const { patch, pos } = readHib(parsed, { pageOf: (f) => back[f] ?? null });
  assert.deepEqual(patch, {
    title: 'Root',
    name: '我的书',
    rating: 8.5,
    tags: ['热血', '完结'],
    sort: 'nameDesc',
    bookmarks: [
      { id: 'm1', page: 'Vol 1/1.jpg', created: 10, f: 0.25 },
      { id: 'm2', page: 'Vol 2/ep.mp4', created: 11, updatedAt: 20, t: 12.5, name: '高潮', named: true },
      { id: 'm3', page: 'Vol 2/ep.mp4', created: 12, t: 3, name: '书签1' },
    ],
    mediaPos: [{ page: 'Vol 2/ep.mp4', t: 30 }],
    subPick: [{ page: 'Vol 2/ep.mp4', f: 'ep.zh.srt' }],
    ranges: [{ page: 'Vol 2/ep.mp4', a: 5, b: 60 }],
    customCover: { bm: 'm2', r: 0.5625, at: 99 },
  });
  assert.deepEqual(pos, { name: 'Vol 1/1.jpg', f: 0.7 });
  // 封面所在的书签对不上时封面不带；阅读位置对不上为 null
  const part = readHib(parsed, { pageOf: (f) => (f === 'Vol 1/1.jpg' ? 'p1' : null) });
  assert.equal('customCover' in part.patch, false);
  assert.deepEqual(
    part.patch.bookmarks.map((m) => [m.id, m.page]),
    [['m1', 'p1']],
  );
  assert.deepEqual(part.pos, { name: 'p1', f: 0.7 });
  assert.equal(readHib(parsed, { pageOf: () => null }).pos, null);
});

test('parseHib：不是 HiBako 的书籍存档为 null；坏字段跳过、不抛', () => {
  for (const bad of [
    '',
    'not json',
    '[]',
    'null',
    '{"app":"MangaView","kind":"book","format":1}',
    '{"app":"HiBako","kind":"library","format":1}',
    '{"app":"HiBako","kind":"book","format":"1"}',
    '{"app":"HiBako","kind":"book","format":0}',
    '{"app":"HiBako","kind":"book"}',
  ])
    assert.equal(parseHib(bad), null, bad);
  assert.deepEqual(
    parseHib(BOM + '{"app":"HiBako","kind":"book","format":1,"id":"X"}'),
    { app: 'HiBako', kind: 'book', format: 1, id: 'X', book: {} },
    '开头的 BOM 忽略；没有 book 为空',
  );
  const p = parseHib(
    JSON.stringify({
      app: 'HiBako',
      kind: 'book',
      format: 1,
      schemaVersion: 'x',
      saved: 'yesterday',
      version: 3,
      id: '',
      updatedAt: null,
      pos: { file: 'a.jpg' },
      pack: 7,
      book: {
        title: 5,
        name: '',
        rating: 11,
        tags: ['ok', 3, ''],
        sort: 'random',
        bookmarks: [
          { id: 'a', file: 'a.jpg', f: 0.1, created: 1 },
          { id: 'b', file: 'a.jpg', f: 0.1, t: 2, name: 'x', created: 1 },
          { id: 'c', file: 'a.jpg', t: 2, created: 1 },
          { id: 'd', file: 'a.jpg', created: 1, f: 0.2, named: 'yes' },
          { file: 'a.jpg', f: 0.3, created: 1 },
          'junk',
        ],
        mediaPos: { file: 'x' },
        subPick: [{ file: 'v.mp4', f: 'v.srt' }, { file: 'v.mp4' }],
        pages: [{ file: 'v.mp4', a: -1, b: 9 }, { file: 'w.mp4', a: 5, b: 2 }, { file: 'u.mp4' }],
        customCover: { file: 'a.jpg', bm: 'a', r: 0, at: 1 },
      },
    }),
  );
  assert.deepEqual(p, {
    app: 'HiBako',
    kind: 'book',
    format: 1,
    book: {
      tags: ['ok'],
      bookmarks: [
        { id: 'a', file: 'a.jpg', f: 0.1, created: 1 },
        { id: 'd', file: 'a.jpg', f: 0.2, created: 1 },
      ],
      subPick: [{ file: 'v.mp4', f: 'v.srt' }],
      pages: [
        { file: 'v.mp4', b: 9 },
        { file: 'w.mp4', a: 5 },
      ],
    },
  });
  // 坏掉被跳过的字段不进补丁（不会把库里的清空）
  const { patch } = readHib(p, { pageOf: (f) => f });
  assert.deepEqual(Object.keys(patch).sort(), ['bookmarks', 'ranges', 'subPick', 'tags']);
});

test('高版本只读认得的字段，标 newer', () => {
  const p = parseHib(
    JSON.stringify({ app: 'HiBako', kind: 'book', format: 9, id: 'X', future: { x: 1 }, book: { name: 'N', more: 1 } }),
  );
  assert.deepEqual(p, { app: 'HiBako', kind: 'book', format: 9, id: 'X', book: { name: 'N' }, newer: true });
  assert.equal(parseHib('{"app":"HiBako","kind":"book","format":1,"schemaVersion":2}').newer, true);
  assert.equal('newer' in parseHib('{"app":"HiBako","kind":"book","format":1,"schemaVersion":1}'), false);
});

test('hibWins：存档较新、相同或无法比较取存档，库里较新不取', () => {
  assert.equal(hibWins(1, 2), true);
  assert.equal(hibWins(2, 2), true);
  assert.equal(hibWins(3, 2), false);
  assert.equal(hibWins(undefined, 2), true);
  assert.equal(hibWins(3, undefined), true);
  assert.equal(hibWins(null, null), true);
});

test('identityOf：与 packFingerprint 的身份部分相同（头部 64KB 摘要 + 大小）', async () => {
  const bytes = new Uint8Array(70000).map((_, i) => (i * 7) & 255);
  const id = await identityOf(bytes, bytes.length);
  const fp = await packFingerprint('作品.cbz', new Blob([bytes]));
  assert.equal(id, packIdentity(fp));
  assert.equal(samePack(id, fp), true);
  assert.equal(await identityOf(bytes.subarray(0, 65536), bytes.length), id, '只看前 64KB');
  assert.notEqual(await identityOf(bytes, bytes.length + 1), id);
});
