import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanList, presetStore } from '../../src/shelf/presetstore.mjs';

test('预设列表读入：坏数据跳过，名称修整并截到 60 字，缺 id 的补上，各类预设的字段由 extra 给出', () => {
  assert.deepEqual(cleanList(null), []);
  assert.deepEqual(cleanList({ a: 1 }), []);
  const out = cleanList(
    [null, 7, { name: '  ' }, { id: 5, name: ' Mine ', x: 1 }, { name: 'a'.repeat(80) }, { id: 'k', name: 'N', x: 2 }],
    (p) => ({ x: p.x ?? 0 }),
  );
  assert.deepEqual(
    out.map((p) => [p.id.length > 0, p.name.length, p.x]),
    [
      [true, 4, 1],
      [true, 60, 0],
      [true, 1, 2],
    ],
  );
  assert.equal(out[0].id, '5');
  assert.equal(out[2].id, 'k');
  assert.equal(out[0].name, 'Mine');
});

// 一个只有 get / put / on 的假 ctx：put 写进 map，storage 事件由测试手动派发。
function fakeCtx(init = {}) {
  const data = new Map(Object.entries(init)),
    listeners = [];
  return {
    data,
    get: (k, d) => (data.has(k) ? data.get(k) : d),
    put: (k, v) => data.set(k, structuredClone(v)),
    on: (name, fn) => name === 'storage' && listeners.push(fn),
    fire: (k) => listeners.forEach((fn) => fn(k)),
  };
}
const clean = (v) => cleanList(v, (p) => ({ ids: Array.isArray(p.ids) ? p.ids : [] }));

test('预设存取：当前预设不在列表里时为空；save 先读最新值再改；setCurrent 写进偏好', () => {
  const ctx = fakeCtx({ list: [{ id: 'a', name: 'A', ids: [1] }], cur: 'gone' });
  const s = presetStore(ctx, { key: 'list', currentKey: 'cur', clean });
  assert.equal(s.current(), null, 'A stale current id is dropped');
  assert.deepEqual(
    s.items().map((p) => p.id),
    ['a'],
  );
  // 别的窗口刚加了一个：本窗口保存时基于最新值，不覆盖它。
  ctx.data.set('list', [
    { id: 'a', name: 'A', ids: [1] },
    { id: 'b', name: 'B', ids: [] },
  ]);
  s.save((list) => list.push({ id: 'c', name: 'C', ids: [] }));
  assert.deepEqual(
    ctx.data.get('list').map((p) => p.id),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(
    s.items().map((p) => p.id),
    ['a', 'b', 'c'],
  );
  s.setCurrent('b');
  assert.equal(s.current(), 'b');
  assert.equal(ctx.data.get('cur'), 'b');
});

test('预设存取：别的窗口改了列表（storage 事件）时重新读入，当前预设被删除则置空', () => {
  const ctx = fakeCtx({
    list: [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ],
    cur: 'b',
  });
  const s = presetStore(ctx, { key: 'list', currentKey: 'cur', clean });
  assert.equal(s.current(), 'b');
  let after = 0;
  s.watch(() => after++);
  ctx.fire('other');
  assert.equal(after, 0, 'Other keys are ignored');
  ctx.data.set('list', [{ id: 'a', name: 'A2' }]);
  ctx.fire('list');
  assert.equal(after, 1);
  assert.deepEqual(
    s.items().map((p) => p.name),
    ['A2'],
  );
  assert.equal(s.current(), null, 'The current preset was deleted elsewhere');
});
