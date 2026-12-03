// 压缩包密码（src/core/keyring.ts 的纯逻辑 + src/pack/provider.ts 的 unlock）：锁与「要先解锁」的判断、候选密码的顺序与去重、
// 「记住密码」写到同一个包的全部源、启动清理该删哪些包的缓存，以及 provider.unlock 只校验、试对的记入会话。样本由 tests/packfix.mjs 现场生成。
import test from 'node:test';
import assert from 'node:assert/strict';
import { candidates, encSources, isEnc, locked, pending, remember, stale, booksOf } from '../../src/core/keyring.ts';
import { createPackProvider } from '../../src/pack/provider.ts';
import { makeZip } from '../packfix.mjs';

const src = (fp, extra = {}) => ({
  key: '',
  title: 'T',
  locator: { provider: 'pack', uri: '', fingerprint: fp },
  file: [],
  ...extra,
});
const book = (id, sources) => ({ id, title: id, sources, pages: [] });

test('isEnc / encSources：只认压缩包源上的 enc', () => {
  assert.equal(isEnc(src('a', { enc: true })), true);
  assert.equal(isEnc(src('a')), false);
  assert.equal(isEnc({ key: '', title: 'F', enc: true }), false, 'Not a pack source');
  const b = book('b', [src('a', { enc: true }), src('b')]);
  assert.deepEqual(
    encSources(b).map((s) => s.locator.fingerprint),
    ['a'],
  );
  assert.deepEqual(encSources({ ...b, virtual: true, sources: [] }), []);
});

test('locked / pending：没有记住的密码且本次没解开才显示锁；打开前要解锁的是本次还没校验过的', () => {
  const plain = book('p', [src('x')]),
    enc = book('e', [src('a', { enc: true })]),
    kept = book('k', [src('b', { enc: true, pass: 'pw' })]);
  const none = new Map();
  assert.deepEqual([locked(plain, none), locked(enc, none), locked(kept, none)], [false, true, false]);
  assert.deepEqual([pending(plain, none), pending(enc, none), pending(kept, none)], [false, true, true]);
  const known = new Map([
    ['a', 'one'],
    ['b', 'pw'],
  ]);
  assert.deepEqual([locked(enc, known), pending(enc, known), pending(kept, known)], [false, false, false]);
  // 合并作品：一个源解开了、另一个还没有 → 仍有锁。
  const two = book('m', [src('a', { enc: true }), src('c', { enc: true })]);
  assert.equal(locked(two, known), true);
});

test('candidates：解开过的 → 本源记住的 → 同一个包的 → 本次输入过的（新的在前）→ 所有书记住的（多的在前），去重、不含空串', () => {
  const s = src('A', { enc: true, pass: 'own' });
  const books = [
    book('b1', [s]),
    book('b2', [src('A', { enc: true, pass: 'sibling' })]),
    book('b3', [src('B', { pass: 'rare' })]),
    book('b4', [src('C', { pass: 'common' }), src('D', { pass: 'common' })]),
    book('b5', [src('E', { pass: '' }), { key: 'x', title: 'F', pass: 'folder?' }]),
  ];
  const known = new Map([
    ['Z', 'typed-old'],
    ['A', 'unlocked'],
    ['Y', 'typed-new'],
  ]);
  assert.deepEqual(candidates(s, books, known), [
    'unlocked',
    'own',
    'sibling',
    'typed-new',
    'typed-old',
    'common',
    'rare',
  ]);
  // 包变了（实际指纹与源上记的不同）：实际指纹上解开过的也在前面；没有任何密码时为空。
  assert.deepEqual(candidates(src('Q'), [], new Map([['Q2', 'new-fp']]), 'Q2'), ['new-fp']);
  assert.deepEqual(candidates(src('Q'), [], new Map()), []);
});

test('remember：写同一个包的全部源（含别的书），返回改动了的书', () => {
  const a1 = src('A', { enc: true }),
    a2 = src('A', { enc: true, pass: 'same' }),
    b = src('B', { enc: true });
  const books = [book('x', [a1, b]), book('y', [a2]), book('z', [src('C')])];
  const changed = remember(books, 'A', 'same');
  assert.deepEqual(
    changed.map((x) => x.id),
    ['x'],
  );
  assert.deepEqual([a1.pass, a2.pass, b.pass], ['same', 'same', undefined]);
  assert.deepEqual(
    booksOf(books, 'A').map((x) => x.id),
    ['x', 'y'],
  );
});

test('stale：缓存里有加密条目且没记住密码的包；本次已解开、有任一源记住、对不上书的保留', () => {
  const books = [
    book('1', [src('enc', { enc: true })]),
    book('2', [src('kept', { enc: true }), src('plain')]),
    book('3', [src('kept', { enc: true, pass: 'p' })]),
    book('4', [src('open', { enc: true })]),
  ];
  assert.deepEqual(stale(['enc', 'kept', 'plain', 'open', 'orphan'], books, new Map([['open', 'x']])), ['enc']);
});

test('provider.unlock：只校验开头；不对为 null，对的记入会话；没有加密条目为空串；读条目时用会话里的密码', async () => {
  const buf = makeZip([
    { name: '001.jpg', data: 'JPEG-ONE', enc: 'aes', password: 'secret' },
    { name: '002.jpg', data: 'JPEG-TWO', enc: 'zipcrypto', password: 'secret', method: 'deflate' },
  ]);
  const plainBuf = makeZip([{ name: '001.jpg', data: 'plain' }]);
  let asked = 0;
  const p = createPackProvider({
    getFile: async (r) => new File([r.buf], r.name, { lastModified: 1 }),
    cache: async () => null,
    stream: { url: () => null },
    password: async () => (asked++, []),
  });
  const scan = async (name, b) => {
    const out = [];
    for await (const g of p.scanEntries([{ kind: 'file', name, buf: b }])) out.push(g);
    return out[0];
  };
  const g = await scan('Lock.cbz', buf),
    s = { key: '', title: 'Lock', locator: g.locator, file: g.file, enc: true };
  assert.equal(g.encrypted, true);
  const b = { id: 'L', title: 'Lock', sources: [s], pages: g.pages };
  await assert.rejects(p.openImage(b, b.pages[0]), (e) => e.name === 'PasswordError', 'Locked before unlocking');
  assert.equal(await p.unlock(s, ['', 'nope', 'wrong']), null);
  assert.equal(await p.unlock(s, ['nope', 'secret']), 'secret');
  assert.equal(await p.unlock(s, []), 'secret', 'Remembered for the session');
  asked = 0;
  const img = await p.openImage(b, b.pages[1]);
  assert.equal(await img.blob.text(), 'JPEG-TWO');
  assert.equal(asked, 0, 'No more candidates asked once unlocked');
  const pg = await scan('Open.cbz', plainBuf);
  assert.equal(await p.unlock({ key: '', title: 'Open', locator: pg.locator, file: pg.file }, ['x']), '');
  await assert.rejects(p.unlock({ key: '', title: 'x', locator: { provider: 'fsa', uri: '' } }, []));
  p.close();
});
