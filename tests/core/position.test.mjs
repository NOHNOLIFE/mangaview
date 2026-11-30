import test from 'node:test';
import assert from 'node:assert/strict';
import { upsertById } from '../../src/media/position.mjs';

const names = new Set(['a', 'b', 'c']);

test('upsertById: adds a new entry', () => {
  assert.deepEqual(upsertById([], names, 'a', { t: 5 }), [{ id: 'a', t: 5 }]);
});

test('upsertById: replaces an existing entry and keeps the others', () => {
  const list = [
    { id: 'a', t: 5 },
    { id: 'b', t: 9 },
  ];
  assert.deepEqual(upsertById(list, names, 'a', { t: 7 }), [
    { id: 'b', t: 9 },
    { id: 'a', t: 7 },
  ]);
});

test('upsertById: nothing to change returns null', () => {
  const list = [{ id: 'a', t: 5 }];
  assert.equal(upsertById(list, names, 'a', { t: 5 }), null);
  assert.equal(upsertById(list, names, 'b', null), null);
});

test('upsertById: removes an entry when the patch is null', () => {
  const list = [
    { id: 'a', t: 5 },
    { id: 'b', t: 9 },
  ];
  assert.deepEqual(upsertById(list, names, 'a', null), [{ id: 'b', t: 9 }]);
});

test('upsertById: entries of pages that no longer exist are dropped even when the value is unchanged', () => {
  const list = [
    { id: 'a', t: 5 },
    { id: 'gone', t: 1 },
  ];
  assert.deepEqual(upsertById(list, names, 'a', { t: 5 }), [{ id: 'a', t: 5 }]);
  assert.deepEqual(upsertById([null, { id: 'a', t: 5 }], names, 'a', { t: 5 }), [{ id: 'a', t: 5 }]);
});

test('upsertById: a second field is compared too', () => {
  const list = [{ id: 'a', f: 'x.srt' }];
  assert.equal(upsertById(list, names, 'a', { f: 'x.srt' }), null);
  assert.deepEqual(upsertById(list, names, 'a', { f: 'y.srt' }), [{ id: 'a', f: 'y.srt' }]);
});
