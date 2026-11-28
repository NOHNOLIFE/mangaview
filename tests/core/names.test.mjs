import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nameOf,
  stem,
  fileStem,
  numberOf,
  nextNumber,
  autoName,
  defaultName,
  fillNames,
} from '../../src/marks/names.mjs';

test('书签名称：「书签N」，序号为该文件内已有序号的最大值加一（任一语言的「书签」都算）；<文件名> 不含路径和扩展名', () => {
  assert.equal(stem('a/b/01 Song.final.flac'), '01 Song.final');
  assert.equal(stem('.hidden'), '.hidden');
  assert.equal(stem('noext'), 'noext');
  const book = { pages: [{ name: 'v1/x.mp4', file: 'clip.mp4', src: 'v1' }] };
  assert.equal(fileStem(book, 'v1/x.mp4'), 'clip', 'The file of the page, not its internal name');
  assert.equal(fileStem(book, 'gone/old.webm'), 'old', 'A page that no longer exists: from the name');
  assert.equal(numberOf('Bookmark7'), 7);
  assert.equal(numberOf('书签12'), 12);
  assert.equal(numberOf('しおり3'), 3);
  assert.equal(numberOf('책갈피4'), 4);
  assert.equal(numberOf('Intro'), 0);
  assert.equal(numberOf('clip-书签9'), 0, 'The old format with a file name prefix is not a number');
  assert.equal(numberOf('书签x'), 0);
  assert.equal(numberOf(undefined), 0);
  const marks = [
    { name: 'a.mp4', t: 1, label: '书签2' },
    { name: 'a.mp4', t: 2, label: 'Bookmark5' },
    { name: 'a.mp4', t: 3, label: 'mine' },
    { name: 'b.mp4', t: 1, label: '书签9' },
    { name: 'a.mp4', f: 0.5, label: '书签8' },
  ];
  assert.equal(nextNumber(marks, 'a.mp4'), 6, 'Only media bookmarks of the same file count');
  assert.equal(nextNumber([], 'a.mp4'), 1);
  assert.equal(autoName('书签', 6), '书签6');
  assert.equal(defaultName(marks, { name: 'a.mp4', t: 9, pbfName: 'Hi' }, '书签'), 'Hi', 'The .pbf name as it is');
  assert.equal(defaultName(marks, marks[1], '书签'), '书签3', 'Not counting itself');
  assert.equal(nameOf({ label: 'x' }), 'x');
  assert.equal(nameOf({}), '');
  assert.equal(nameOf(null), '');
});

test('旧的媒体书签：去掉「<文件名>-」前缀（凡以它开头的都去掉），没有名称的按顺序编号，2.3.0 的 .pbf 书签另存原名；都标上 bare，只处理一次', () => {
  const pages = ['1.png', 'Song.flac', 'clip.webm', 'v1/x.mp4'].map((name) => ({ name }));
  pages[3].file = 'Movie.mp4';
  pages[3].src = 'v1';
  const book = {
    pages,
    bookmarks: [
      { id: 'b', name: 'Song.flac', t: 30, at: 1 },
      { id: 'a', name: 'Song.flac', t: 10, at: 2 },
      { id: 'p', name: 'Song.flac', t: 20, at: 3, label: 'Song-Chorus', from: 'pbf' },
      { id: 'q', name: 'Song.flac', t: 25, at: 3, from: 'pbf' },
      { id: 'r', name: 'Song.flac', t: 26, at: 3, label: 'Song-Verse', pbfName: 'Verse', from: 'pbf' },
      { id: 'k', name: 'clip.webm', t: 5, at: 4, label: 'Kept', named: true },
      { id: 'm', name: 'clip.webm', t: 6, at: 4, label: 'clip-Mine', named: true },
      { id: 'e', name: 'clip.webm', t: 8, at: 4, label: 'clip-', named: true },
      { id: 'n', name: 'clip.webm', t: 9, at: 4, label: 'clip-书签4' },
      { id: 'c', name: 'clip.webm', t: 7, at: 4 },
      { id: 'd', name: 'clip.webm', t: 11, at: 4, label: 'clip-clip-Bookmark2' },
      { id: 'x', name: 'v1/x.mp4', t: 1, at: 4, label: 'Movie-Bookmark1' },
      { id: 'i', name: '1.png', f: 0.5, at: 5, label: '1-Pic', named: true },
      { id: 'g', name: 'gone.mp3', t: 1, at: 6, label: 'gone-Bookmark1' },
      { id: 'h', name: 'clip.webm', t: 12, at: 7, label: 'clip-Later', named: true, bare: true },
    ],
  };
  const changed = fillNames(book, 'Bookmark');
  const got = Object.fromEntries(book.bookmarks.map((m) => [m.id, [m.label, m.pbfName, m.named, m.bare]]));
  assert.deepEqual(got, {
    b: ['Bookmark3', undefined, undefined, true],
    a: ['Bookmark1', undefined, undefined, true],
    p: ['Song-Chorus', 'Song-Chorus', undefined, true],
    q: ['Bookmark2', '', undefined, true],
    r: ['Verse', 'Verse', undefined, true],
    k: ['Kept', undefined, true, true],
    m: ['Mine', undefined, true, true],
    e: ['Bookmark6', undefined, undefined, true],
    n: ['书签4', undefined, undefined, true],
    c: ['Bookmark5', undefined, undefined, true],
    d: ['clip-Bookmark2', undefined, undefined, true],
    x: ['Bookmark1', undefined, undefined, true],
    i: ['1-Pic', undefined, true, undefined],
    g: ['Bookmark1', undefined, undefined, true],
    h: ['clip-Later', undefined, true, true],
  });
  assert.deepEqual(
    changed.map((m) => m.id).sort(),
    ['a', 'b', 'c', 'd', 'e', 'g', 'k', 'm', 'n', 'p', 'q', 'r', 'x'],
    'Images and bookmarks already in the new format are untouched',
  );
  assert.deepEqual(fillNames(book, 'Bookmark'), [], 'Nothing left to fill: the prefix is only removed once');
  // 两个窗口各自处理同一份旧记录：结果相同（按 id 合并时不会出现两种名称）。
  const twin = () => ({ pages, bookmarks: [{ id: 'z', name: 'clip.webm', t: 1, at: 1, label: 'clip-Bookmark3' }] });
  const w1 = twin(),
    w2 = twin();
  fillNames(w1, 'Bookmark');
  fillNames(w2, '书签');
  assert.deepEqual(w1.bookmarks, w2.bookmarks);
});
