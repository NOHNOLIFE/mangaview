import test from 'node:test';
import assert from 'node:assert/strict';
import { keepKind, isKeepsake, keepBook } from '../../src/core/thumbkeys.ts';

test('keepKind: covers, bookmark thumbnails and video images are keepsakes; page thumbnails and play-position frames are not', () => {
  const id = '0b8f6a2e-1c3d-4e5f-8a9b-0c1d2e3f4a5b';
  assert.equal(keepKind(id + ':cover'), 'cover');
  assert.equal(keepKind(id + ':custom'), 'custom');
  assert.equal(keepKind(id + ':bm:abc'), 'bm');
  assert.equal(keepKind(id + ':vt:a/b:c.mp4'), 'vt');
  assert.equal(keepKind(id + ':vp:a.mp4'), null);
  assert.equal(keepKind(id + ':bm:'), null);
  assert.equal(keepKind('cover'), null);
  assert.equal(isKeepsake(id + ':custom'), true);
  assert.equal(keepBook(id + ':vt:x'), id);
  assert.equal(keepBook('nokey'), null);
});
