import test from 'node:test';
import assert from 'node:assert/strict';
import { nameOf, pathStem, fileStem, numberOf, nextNumber, autoName, defaultName } from '../../src/marks/names.mjs';

test('书签名称：「书签N」，序号为该文件内已有序号的最大值加一（任一语言的「书签」都算）；<文件名> 不含路径和扩展名', () => {
  assert.equal(pathStem('a/b/01 Song.final.flac'), '01 Song.final');
  assert.equal(pathStem('.hidden'), '.hidden');
  assert.equal(pathStem('noext'), 'noext');
  const page = { name: 'v1/x.mp4', file: 'clip.mp4', src: 'v1' };
  assert.equal(fileStem(page, 'v1/x.mp4'), 'clip', 'The file of the page, not its internal name');
  assert.equal(fileStem(undefined, 'gone/old.webm'), 'old', 'A page that no longer exists: from the name');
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
