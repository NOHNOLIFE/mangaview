import test from 'node:test';
import assert from 'node:assert/strict';
import { upsertByPage } from '../../src/media/position.mjs';

const names = new Set(['a', 'b', 'c']);

test('upsertByPage: adds a new entry', () => {
  assert.deepEqual(upsertByPage([], names, 'a', { t: 5 }), [{ page: 'a', t: 5 }]);
});

test('upsertByPage: replaces an existing entry and keeps the others', () => {
  const list = [
    { page: 'a', t: 5 },
    { page: 'b', t: 9 },
  ];
  assert.deepEqual(upsertByPage(list, names, 'a', { t: 7 }), [
    { page: 'b', t: 9 },
    { page: 'a', t: 7 },
  ]);
});

test('upsertByPage: nothing to change returns null', () => {
  const list = [{ page: 'a', t: 5 }];
  assert.equal(upsertByPage(list, names, 'a', { t: 5 }), null);
  assert.equal(upsertByPage(list, names, 'b', null), null);
});

test('upsertByPage: removes an entry when the patch is null', () => {
  const list = [
    { page: 'a', t: 5 },
    { page: 'b', t: 9 },
  ];
  assert.deepEqual(upsertByPage(list, names, 'a', null), [{ page: 'b', t: 9 }]);
});

test('upsertByPage: entries of pages that no longer exist are dropped even when the value is unchanged', () => {
  const list = [
    { page: 'a', t: 5 },
    { page: 'gone', t: 1 },
  ];
  assert.deepEqual(upsertByPage(list, names, 'a', { t: 5 }), [{ page: 'a', t: 5 }]);
  assert.deepEqual(upsertByPage([null, { page: 'a', t: 5 }], names, 'a', { t: 5 }), [{ page: 'a', t: 5 }]);
});

test('upsertByPage: a second field is compared too', () => {
  const list = [{ page: 'a', f: 'x.srt' }];
  assert.equal(upsertByPage(list, names, 'a', { f: 'x.srt' }), null);
  assert.deepEqual(upsertByPage(list, names, 'a', { f: 'y.srt' }), [{ page: 'a', f: 'y.srt' }]);
});
