// 导出书籍的计划（core/exportplan.ts）：四种书的相对路径、合并作品的子文件夹名、虚拟书的序号前缀与字幕改名、散图重名、跳过与计数、提醒依据。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BIG_MEDIA,
  FAT32_MAX,
  GUESS_SIZE,
  notesOf,
  originBooks,
  planBook,
  planSize,
  renameSub,
  seqName,
  sizeText,
} from '../../src/core/exportplan.ts';
import { bind } from '../../src/core/virtual.ts';

const base = (over) => ({
  id: 'B',
  added: 1,
  place: 'shelf',
  title: 'Book',
  tags: [],
  bookmarks: [],
  mediaPos: [],
  subPick: [],
  sort: null,
  sources: [{ key: '', title: 'Book' }],
  pages: [],
  ...over,
});
const paths = (plan) => plan.entries.map((e) => e.path);

test('a single folder book keeps its file names; subtitles sit beside their media; .pbf is not exported', () => {
  const b = base({
    pages: [
      { name: '1.jpg', size: 10 },
      { name: 'ep.mp4', size: 100, subs: [{ file: 'ep.srt' }, { file: 'ep.zh.ass' }], pbf: { file: 'ep.pbf' } },
    ],
  });
  const plan = planBook(b, { rules: 'windows' });
  assert.deepEqual(paths(plan), ['1.jpg', 'ep.mp4', 'ep.srt', 'ep.zh.ass']);
  assert.equal(plan.entries[2].sub, 'ep.srt');
  assert.equal(plan.entries[2].page.name, 'ep.mp4');
  assert.equal(plan.pathOf('ep.mp4'), 'ep.mp4');
  assert.equal(plan.pathOf('nope.jpg'), null);
  assert.equal(plan.subOf('ep.mp4', 'ep.zh.ass'), 'ep.zh.ass');
  assert.equal(plan.subOf('nope.mp4', 'x.srt'), null);
  assert.equal(plan.skipped, 0);
});

test('a merged book puts each source in a sub folder named after its title (rewritten, deduplicated); key "" stays at the root', () => {
  const b = base({
    sources: [
      { key: '', title: 'Root' },
      { key: 'a', title: 'Vol: 1' },
      { key: 'b', title: 'vol： 1' },
      { key: 'c/d', title: null },
    ],
    pages: [
      { name: 'cover.jpg' },
      { name: 'a/1.jpg', src: 'a' },
      { name: 'b/1.jpg', src: 'b' },
      { name: 'c/d/2.jpg', src: 'c/d' },
    ],
  });
  const win = planBook(b, { rules: 'windows' });
  assert.deepEqual(paths(win), ['cover.jpg', 'Vol： 1/1.jpg', 'vol： 1 (2)/1.jpg', 'd/2.jpg']);
  const linux = planBook(b, { rules: 'linux' });
  assert.deepEqual(paths(linux), ['cover.jpg', 'Vol: 1/1.jpg', 'vol： 1/1.jpg', 'd/2.jpg']);
});

test('parked pages are skipped and counted', () => {
  const b = base({
    sources: [
      { key: 'a', title: 'A' },
      { key: 'b', title: 'B', missing: true },
    ],
    pages: [{ name: 'a/1.jpg', src: 'a' }],
    parked: [
      { name: 'b/1.jpg', src: 'b' },
      { name: 'b/2.jpg', src: 'b' },
    ],
  });
  const plan = planBook(b, { rules: 'windows' });
  assert.deepEqual(paths(plan), ['A/1.jpg']);
  assert.equal(plan.skipped, 2);
});

test('a virtual book numbers its pages, renames paired subtitles (keeping the language suffix) and copies a clipped file once per segment', () => {
  const src = base({
    id: 'S',
    pages: [
      { name: 'ep.mp4', size: 7, subs: [{ file: 'ep.srt' }, { file: 'EP.zh.srt' }] },
      { name: 'a.jpg', size: 3 },
    ],
  });
  const books = new Map([['S', src]]);
  bind((id) => books.get(id));
  const v = base({
    id: 'V',
    virtual: true,
    title: 'Mix',
    sources: [],
    ordered: 'manual',
    pages: [
      { name: 'v1', file: 'ep.mp4', ref: { book: 'S', page: 'ep.mp4' }, a: 5, b: 9 },
      { name: 'v2', file: 'a.jpg', ref: { book: 'S', page: 'a.jpg' } },
      { name: 'v3', file: 'ep.mp4', ref: { book: 'S', page: 'ep.mp4' }, a: 20 },
      { name: 'v4', file: 'gone.jpg', ref: { book: 'S', page: 'gone.jpg' } },
    ],
  });
  books.set('V', v);
  const plan = planBook(v, { rules: 'windows' });
  assert.deepEqual(paths(plan), [
    '0001 ep.mp4',
    '0002 a.jpg',
    '0003 ep.mp4',
    '0001 ep.srt',
    '0001 ep.zh.srt',
    '0003 ep.srt',
    '0003 ep.zh.srt',
  ]);
  assert.equal(plan.skipped, 1, 'the broken reference is skipped');
  assert.equal(plan.pathOf('v3'), '0003 ep.mp4');
  assert.equal(plan.pathOf('v4'), null);
  assert.equal(plan.subOf('v3', 'EP.zh.srt'), '0003 ep.zh.srt', 'the stem follows the new page name');
  assert.deepEqual(
    originBooks(v).map((b) => b.id),
    ['S'],
  );
  const notes = notesOf(v, plan);
  assert.equal(notes.ranged, true);
  assert.equal(notes.skipped, 1);
  assert.equal(notesOf(src, planBook(src, { rules: 'windows' })).ranged, false);
  bind(() => undefined);
});

test('virtual page numbers grow past 4 digits with the page count', () => {
  assert.equal(seqName(0, 12, 'x.jpg'), '0001 x.jpg');
  assert.equal(seqName(41, 12345, 'x.jpg'), '00042 x.jpg');
});

test('the loose collection keeps the relative folder prefix and numbers same-named files', () => {
  const b = base({
    id: 'L',
    title: null,
    sources: [],
    pages: [
      { name: '1.jpg', file: '1.jpg' },
      { name: '1.jpg#2', file: '1.jpg' },
      { name: 'x/1.jpg', file: '1.JPG', path: 'x' },
      { name: 'x/1.jpg#2', file: '1.jpg', path: 'x' },
      { name: 'm.mp4#2', file: 'm.mp4', subs: [{ file: 'm.zh.srt' }] },
      { name: 'm.mp4', file: 'm.mp4' },
    ],
  });
  const plan = planBook(b, { rules: 'windows' });
  assert.deepEqual(paths(plan), ['1.jpg', '1 (2).jpg', 'x/1.JPG', 'x/1 (2).jpg', 'm.mp4', 'm (2).mp4', 'm.zh.srt']);
  assert.equal(plan.subOf('m.mp4#2', 'm.zh.srt'), 'm.zh.srt');
  // 重名改名后的媒体：字幕随之改名，仍能配上。
  const c = base({
    id: 'L2',
    title: null,
    sources: [],
    pages: [
      { name: 'm.mp4', file: 'm.mp4' },
      { name: 'm.mp4#2', file: 'm.mp4', subs: [{ file: 'm.en.srt' }] },
    ],
  });
  const p2 = planBook(c, { rules: 'windows' });
  assert.deepEqual(paths(p2), ['m.mp4', 'm (2).mp4', 'm (2).en.srt']);
  assert.equal(p2.subOf('m.mp4#2', 'm.en.srt'), 'm (2).en.srt');
});

test('subtitles shared by several media are written once', () => {
  const b = base({
    pages: [
      { name: 'ep.mkv', subs: [{ file: 'ep.srt' }] },
      { name: 'ep.mp4', subs: [{ file: 'ep.srt' }] },
    ],
  });
  assert.deepEqual(paths(planBook(b, { rules: 'windows' })), ['ep.mkv', 'ep.mp4', 'ep.srt']);
});

test('renameSub follows the media stem only when the subtitle starts with it', () => {
  assert.equal(renameSub('ep.zh.srt', 'ep.mp4', '0001 ep.mp4'), '0001 ep.zh.srt');
  assert.equal(renameSub('EP.srt', 'ep.mp4', '0002 ep.mp4'), '0002 ep.srt');
  assert.equal(renameSub('other.srt', 'ep.mp4', '0001 ep.mp4'), 'other.srt');
});

test('size estimates and notes: unknown sizes are guessed, over 4 GB and big media are flagged, encryption comes from the sources', () => {
  const b = base({
    sources: [{ key: '', title: 'P', enc: true }],
    pages: [{ name: '1.jpg' }, { name: 'big.mkv', size: BIG_MEDIA }, { name: 'huge.mkv', size: FAT32_MAX }],
  });
  const plan = planBook(b, { rules: 'windows' });
  assert.equal(planSize(plan), GUESS_SIZE + BIG_MEDIA + FAT32_MAX);
  const n = notesOf(b, plan);
  assert.deepEqual([n.encrypted, n.over4g, n.bigMedia, n.ranged], [true, true, true, false]);
  const small = base({ pages: [{ name: 'a.jpg', size: 5 }] });
  const m = notesOf(small, planBook(small, { rules: 'windows' }));
  assert.deepEqual([m.encrypted, m.over4g, m.bigMedia], [false, false, false]);
});

test('sizeText', () => {
  assert.equal(sizeText(0), '0 KB');
  assert.equal(sizeText(10), '1 KB');
  assert.equal(sizeText(5 * 1024 ** 2), '5.0 MB');
  assert.equal(sizeText(1.5 * 1024 ** 3), '1.5 GB');
});
