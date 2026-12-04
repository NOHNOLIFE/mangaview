// 书籍小存档（core/hib.ts）：写出只放约定的字段、页名换成相对路径；往返；坏字段跳过；高版本只读；换回页名时对不上的丢弃；
// 采用存档的新旧判定；包的内容身份与 packFingerprint 一致；容器（zip：book.json + thumbs/ 下的记忆图）的读出与记忆图的引用。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HIB_BOOK,
  HIB_NAME,
  buildHib,
  hibBeside,
  hibWins,
  identityOf,
  isHib,
  keepsOf,
  noteThumb,
  openHib,
  parseHib,
  readHib,
  thumbPath,
  vtKey,
} from '../../src/core/hib.ts';
import { bind } from '../../src/core/virtual.ts';
import { packFingerprint, packIdentity, samePack } from '../../src/pack/fingerprint.ts';
import { openZip } from '../../src/pack/zip.ts';
import { makeZip } from '../packfix.mjs';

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

// ---- 容器与记忆图（§13）----
const IMG = { img: 'thumbs/aa.webp', w: 320, h: 450 };

test('openHib：读 zip 容器里的 book.json，记忆图用到时才取（带 MIME）；不是容器、没有 book.json、不是存档的为 null', async () => {
  const json = JSON.stringify({ app: 'HiBako', kind: 'book', format: 1, id: 'X', book: {}, thumbs: { cover: IMG } });
  const box = await openHib(
    openZip,
    new Blob([
      makeZip([
        { name: HIB_BOOK, data: json },
        { name: 'thumbs/aa.webp', data: Buffer.from([1, 2, 3]) },
        { name: 'thumbs/bb.jpg', data: Buffer.from([4]), method: 'deflate' },
        { name: 'other.webp', data: Buffer.from([5]) },
      ]),
    ]),
  );
  assert.equal(box.hib.id, 'X');
  assert.deepEqual(box.hib.thumbs, { cover: IMG });
  const a = await box.image('thumbs/aa.webp');
  assert.deepEqual([...new Uint8Array(await a.arrayBuffer())], [1, 2, 3]);
  assert.equal(a.type, 'image/webp');
  const b = await box.image('thumbs/bb.jpg');
  assert.deepEqual([b.type, b.size], ['image/jpeg', 1], '压缩存储的条目也能读');
  assert.equal(await box.image('thumbs/none.webp'), null);
  assert.equal(await box.image('other.webp'), null, '只取 thumbs/ 下的');
  for (const bad of [
    new Blob([json]), // 旧的纯 JSON 存档不认
    new Blob([makeZip([{ name: 'thumbs/aa.webp', data: 'x' }])]),
    new Blob([makeZip([{ name: HIB_BOOK, data: '{"app":"Other","kind":"book","format":1}' }])]),
    new Blob([]),
  ])
    assert.equal(await openHib(openZip, bad), null);
});

test('thumbs：book.json 里的引用往返；坏的条目跳过；直接取画面的自定义封面只在带着图时写出与读回', () => {
  const b = book(),
    thumbs = {
      cover: { ...IMG, pic: 'Vol 1/1.jpg' },
      custom: { img: 'thumbs/cc.webp', w: 320, h: 180 },
      bm: { m1: IMG },
      vt: { 'Vol 2/ep.mp4': { img: 'thumbs/dd.webp', w: 320, h: 180 } },
    };
  const hib = buildHib(b, { pathOf, version: 'v', now: 1, thumbs });
  assert.deepEqual(parseHib(JSON.stringify(hib)).thumbs, thumbs);
  assert.equal('thumbs' in buildHib(b, { pathOf, version: 'v', now: 1, thumbs: {} }), false, '空的不写');
  // 坏的条目跳过（路径不在 thumbs/ 下、尺寸不对、键为空）
  const p = parseHib(
    JSON.stringify({
      app: 'HiBako',
      kind: 'book',
      format: 1,
      book: {},
      thumbs: {
        cover: { img: '../x.webp', w: 1, h: 1 },
        custom: { img: 'thumbs/c.webp', w: 0, h: 1 },
        bm: { a: IMG, b: { img: 'thumbs/b.webp' }, '': IMG },
        vt: 'x',
      },
    }),
  );
  assert.deepEqual(p.thumbs, { bm: { a: IMG } });
  assert.equal('thumbs' in parseHib('{"app":"HiBako","kind":"book","format":1,"thumbs":{"bm":{}}}'), false);
  // 直接取画面的自定义封面
  b.customCover = { bm: null, r: 0.5, at: 7 };
  assert.equal('customCover' in buildHib(b, { pathOf, version: 'v', now: 1 }).book, false, '没有图不写');
  const withImg = parseHib(JSON.stringify(buildHib(b, { pathOf, version: 'v', now: 1, thumbs })));
  assert.deepEqual(withImg.book.customCover, { r: 0.5, at: 7 });
  assert.deepEqual(readHib(withImg, { pageOf: (f) => f }).patch.customCover, { bm: null, r: 0.5, at: 7 });
  delete withImg.thumbs.custom;
  assert.equal('customCover' in readHib(withImg, { pageOf: (f) => f }).patch, false, '图不在就不读回');
  // 来自书签、书签没导出时：有图就按直接取画面的写出
  b.customCover = { bm: 'm4', r: 0.5, at: 8 };
  assert.deepEqual(buildHib(b, { pathOf, version: 'v', now: 1, thumbs }).book.customCover, { r: 0.5, at: 8 });
});

test('keepsOf / vtKey / noteThumb / thumbPath：要放的记忆图、键与引用；同样的内容同一个名字', async () => {
  const b = book();
  b.fp = { pic: 'v1/1.jpg', thumb: true };
  assert.deepEqual(keepsOf(b, pathOf), [
    { key: 'B1:cover', kind: 'cover' },
    { key: 'B1:custom', kind: 'custom' },
    { key: 'B1:bm:m1', kind: 'bm', ref: 'm1' },
    { key: 'B1:bm:m2', kind: 'bm', ref: 'm2' },
    { key: 'B1:bm:m3', kind: 'bm', ref: 'm3' },
    { key: 'B1:vt:v2/ep.mp4', kind: 'vt', ref: 'Vol 2/ep.mp4' },
  ]);
  const into = {};
  for (const ref of keepsOf(b, pathOf)) noteThumb(into, ref, IMG, b, pathOf);
  assert.deepEqual(into, {
    cover: { ...IMG, pic: 'Vol 1/1.jpg' },
    custom: IMG,
    bm: { m1: IMG, m2: IMG, m3: IMG },
    vt: { 'Vol 2/ep.mp4': IMG },
  });
  // 虚拟书：整个文件的视频用原页的键，带时间范围的用虚拟书自己的
  const S = { ...book(), id: 'S', pages: [{ name: 'a.mp4' }], sources: [{ key: '' }] };
  bind((id) => (id === 'S' ? S : undefined));
  try {
    const V = {
      ...book(),
      id: 'V',
      virtual: true,
      sources: [],
      pages: [
        { name: 'v1', file: 'a.mp4', ref: { book: 'S', page: 'a.mp4' } },
        { name: 'v2', file: 'a.mp4', ref: { book: 'S', page: 'a.mp4' }, a: 3 },
      ],
    };
    assert.deepEqual(
      V.pages.map((p) => vtKey(V, p)),
      ['S:vt:a.mp4', 'V:vt:v2'],
    );
  } finally {
    bind(() => undefined);
  }
  const x = await thumbPath(new Blob([new Uint8Array([1, 2])], { type: 'image/webp' }));
  assert.match(x, /^thumbs\/[0-9a-f]{32}\.webp$/);
  assert.equal(await thumbPath(new Blob([new Uint8Array([1, 2])], { type: 'image/webp' })), x);
  assert.match(await thumbPath(new Blob([new Uint8Array([1, 2])], { type: 'image/jpeg' })), /\.jpg$/);
  assert.notEqual(await thumbPath(new Blob([new Uint8Array([1, 3])], { type: 'image/webp' })), x);
});

test('virtual ranged pages: bookmarks and play positions only inside the range; cut pages shift the range and times by the cut', () => {
  const V = {
    id: 'V',
    added: 1,
    place: 'shelf',
    title: 'V',
    tags: [],
    sort: null,
    virtual: true,
    sources: [],
    pages: [
      { name: 'v1', file: 'ep.mp4', ref: { book: 'S', page: 'ep.mp4' }, a: 5, b: 60 },
      { name: 'v2', file: 'ep.mp4', ref: { book: 'S', page: 'ep.mp4' }, a: 4 },
      { name: 'v3', file: 'whole.mp4', ref: { book: 'S', page: 'whole.mp4' } },
    ],
    bookmarks: [
      { id: 'early', page: 'v1', t: 3, name: 'early', created: 1 },
      { id: 'in', page: 'v1', t: 10, name: 'in', created: 1 },
      { id: 'late', page: 'v1', t: 61, name: 'late', created: 1 },
      { id: 'two', page: 'v2', t: 4, name: 'two', created: 1 },
      { id: 'w', page: 'v3', t: 99, name: 'w', created: 1 },
    ],
    mediaPos: [
      { page: 'v1', t: 70 },
      { page: 'v2', t: 9 },
      { page: 'v3', t: 1 },
    ],
    subPick: [],
    customCover: { bm: 'late', r: 0.7, at: 5 },
  };
  const pathOf = (p) => ({ v1: '0001 ep.mp4', v2: '0002 ep.mp4', v3: '0003 whole.mp4' })[p];
  const marks = (h) => h.book.bookmarks.map((m) => [m.id, m.t]);
  // 没剪（整文件复制）：时间不变，范围外的书签、播放位置不放；被筛掉的书签不再作自定义封面的依据。
  const whole = buildHib(V, { pathOf, version: 'x', now: 1 });
  assert.deepEqual(marks(whole), [
    ['in', 10],
    ['two', 4],
    ['w', 99],
  ]);
  assert.deepEqual(whole.book.mediaPos, [
    { file: '0002 ep.mp4', t: 9 },
    { file: '0003 whole.mp4', t: 1 },
  ]);
  assert.equal(whole.book.customCover, undefined);
  // 剪了：v1 切在 4 秒，v2 切点正好是 a（从头开始，不再记 a）。
  const cut = buildHib(V, { pathOf, version: 'x', now: 1, cutOf: (p) => ({ v1: 4, v2: 4 })[p] ?? null });
  assert.deepEqual(cut.book.pages, [{ file: '0001 ep.mp4', a: 1, b: 56 }], 'v2 starts at its cut: no range left');
  assert.deepEqual(marks(cut), [
    ['in', 6],
    ['two', 0],
    ['w', 99],
  ]);
  assert.deepEqual(cut.book.mediaPos, [
    { file: '0002 ep.mp4', t: 5 },
    { file: '0003 whole.mp4', t: 1 },
  ]);
});
