// core/bookhib.ts：随书存档的适用范围（hibRoot）、写到哪里（hibTarget）、页名 → 相对书根的路径（hibPlan，与读回时 core/hibapply.ts pathMap /
// core/scan.ts hibDir 同一套目录规则）、按存档内容定改动的级别（hibSigs / levelOf），以及调度（createHibSync：soon / late、flush、待写与补写、
// 还没写成的书的记录）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canHib, createHibSync, hibPlan, hibRoot, hibSigs, hibTarget, levelOf } from '../../src/core/bookhib.ts';
import { QUIET, SOON, LATE } from '../../src/core/autobackup.ts';
import { buildHib } from '../../src/core/hib.ts';
import { pathMap } from '../../src/core/hibapply.ts';
import { hibDir } from '../../src/core/scan.ts';

const dir = (name) => ({ kind: 'directory', name });
const fileRef = (name) => ({ kind: 'file', name });
const base = (fields) => ({
  id: 'b1',
  added: 1,
  place: 'shelf',
  title: 'T',
  tags: [],
  bookmarks: [],
  mediaPos: [],
  subPick: [],
  sort: null,
  ...fields,
});
const FP = 'aaaaaaaaaaaaaaaaaaaaaaaa:1234:Work.cbz';
const packSrc = (key, uri, extra) => ({
  key,
  title: key || 'Work',
  locator: { provider: 'pack', uri, fingerprint: FP },
  file: [fileRef('Work.cbz')],
  ...extra,
});

test('hibRoot: single folder, single pack (also with several folders inside), merged work under one root', () => {
  const folder = base({ sources: [{ key: '', title: 'T', dir: dir('T') }], pages: [{ name: '1.jpg' }] });
  assert.deepEqual(hibRoot(folder), { at: 'folder', dir: folder.sources[0].dir });
  const pack = base({ sources: [packSrc('', '')], pages: [{ name: '1.jpg' }] });
  assert.deepEqual(hibRoot(pack), {
    at: 'pack',
    files: [fileRef('Work.cbz')],
    name: 'Work.cbz',
    pack: 'aaaaaaaaaaaaaaaaaaaaaaaa:1234',
  });
  const parent = dir('lib');
  const packMerged = base({
    sources: [packSrc('a', 'a/'), packSrc('b', 'b', { parent })],
    pages: [
      { name: 'a/1.jpg', src: 'a' },
      { name: 'b/1.jpg', src: 'b' },
    ],
  });
  assert.equal(hibRoot(packMerged).parent, parent, 'The parent folder of the pack is taken from any source');
  const packRootFiles = base({ sources: [packSrc('a', 'a/'), packSrc('', '')], pages: [] });
  assert.equal(hibRoot(packRootFiles).at, 'pack', 'A merged pack with files right at the pack root too');
  const root = dir('Duo');
  const merged = base({
    title: 'Duo',
    path: 'Duo',
    roots: [root],
    sources: [
      { key: 'Vol 1', title: 'Vol 1', path: 'Duo/Vol 1', dir: dir('Vol 1') },
      { key: 'Vol 2', title: 'Vol 2', path: 'Duo/Vol 2', dir: dir('Vol 2') },
    ],
    pages: [{ name: 'Vol 1/1.jpg', src: 'Vol 1' }],
  });
  assert.deepEqual(hibRoot(merged), { at: 'folder', dir: root }, 'A merged work whose volumes all sit under one root');
  const rootFiles = {
    ...merged,
    sources: [{ key: 'Duo', title: 'Duo', path: 'Duo', dir: root }, ...merged.sources],
  };
  assert.deepEqual(
    hibRoot(rootFiles),
    { at: 'folder', dir: root },
    'Files right in the root folder too (the root is a volume)',
  );
});

test('hibRoot: virtual books, the loose book, scattered merged works and mixed packs have none', () => {
  assert.equal(hibRoot(base({ virtual: true, sources: [], pages: [] })), null);
  assert.equal(hibRoot(base({ title: null, sources: [], pages: [] })), null);
  const scattered = base({
    sources: [
      { key: 'A', title: 'A', path: 'A', dir: dir('A') },
      { key: 'B', title: 'B', path: 'B', dir: dir('B') },
    ],
    roots: [dir('A'), dir('B')],
    pages: [],
  });
  assert.equal(canHib(scattered), false);
  const outside = { ...scattered, roots: [dir('A')], path: 'A' };
  assert.equal(canHib(outside), false, 'A source outside the root');
  const twoPacks = base({
    sources: [
      packSrc('a', 'a'),
      { ...packSrc('b', 'b'), locator: { provider: 'pack', uri: 'b', fingerprint: 'bbbb:99:Other.zip' } },
    ],
    pages: [],
  });
  assert.equal(canHib(twoPacks), false);
  assert.equal(canHib(base({ sources: [{ key: '', title: 'T' }], pages: [] })), false, 'No folder handle');
});

test('hibTarget: hibako.hib at the root, <pack>.hib next to the pack', () => {
  const d = dir('T');
  assert.deepEqual(hibTarget({ at: 'folder', dir: d }), { dir: d, name: 'hibako.hib' });
  assert.deepEqual(hibTarget({ at: 'pack', files: [], name: 'Work.cbz', pack: 'x:1' }), {
    dir: null,
    name: 'Work.cbz.hib',
  });
  const p = dir('lib');
  assert.deepEqual(hibTarget({ at: 'pack', files: [], name: 'Work.cbz', pack: 'x:1', parent: p }), {
    dir: p,
    name: 'Work.cbz.hib',
  });
});

test('hibPlan: paths relative to the root read back to the same pages (pathMap with hibDir)', () => {
  const root = dir('Duo');
  const merged = base({
    title: 'Duo',
    path: 'lib/Duo',
    roots: [root],
    sources: [
      { key: 'Duo', title: 'Duo', path: 'lib/Duo', dir: root },
      { key: 'Vol 1', title: 'Vol 1', path: 'lib/Duo/Vol 1', dir: dir('Vol 1') },
      { key: 'x/Sub', title: 'Sub', path: 'lib/Duo/x/Sub', dir: dir('Sub') },
    ],
    pages: [
      { name: 'Duo/cover.jpg', src: 'Duo' },
      { name: 'Vol 1/1.jpg', src: 'Vol 1' },
    ],
    parked: [{ name: 'x/Sub/2.jpg', src: 'x/Sub' }],
  });
  const plan = hibPlan(merged, { at: 'folder', dir: root }); // 合并作品不再提供随书存档，页名换算仍按书根算
  assert.equal(plan.pathOf('Duo/cover.jpg'), 'cover.jpg');
  assert.equal(plan.pathOf('Vol 1/1.jpg'), 'Vol 1/1.jpg');
  assert.equal(plan.pathOf('x/Sub/2.jpg'), 'x/Sub/2.jpg', 'Pages of a source that is missing for now keep their path');
  assert.equal(plan.pathOf('nope'), null);
  assert.equal(plan.subOf('Vol 1/1.jpg', 'a.srt'), 'a.srt');
  // 读回：扫描时组的 path 去掉书根即目录（hibDir），与写出的一致。
  const back = pathMap(merged, (s) => hibDir({ path: s.path }, { at: 'folder', root: 'lib/Duo' }));
  for (const p of [...merged.pages, ...merged.parked]) assert.equal(back.get(plan.pathOf(p.name)), p.name);

  const pack = base({
    sources: [packSrc('a', '/a/'), packSrc('', '')],
    pages: [{ name: 'a/1.jpg', src: 'a' }, { name: '2.jpg' }],
  });
  const pp = hibPlan(pack, { at: 'pack', files: [], name: 'Work.cbz', pack: 'x:1' }); // 包里多个目录成的合并作品不再提供，页名换算仍按包根算
  assert.equal(pp.pathOf('a/1.jpg'), 'a/1.jpg');
  assert.equal(pp.pathOf('2.jpg'), '2.jpg');
  const one = base({ sources: [{ key: '', title: 'T', dir: dir('T') }], pages: [{ name: '1.jpg' }] });
  assert.equal(hibPlan(one, hibRoot(one)).pathOf('1.jpg'), '1.jpg');
});

test('levelOf: user data is soon, positions only are late, derived data is nothing', () => {
  const book = base({
    sources: [{ key: '', title: 'T', dir: dir('T') }],
    pages: [{ name: '1.jpg' }, { name: 'a.mp4' }],
    bookmarks: [{ id: 'm', page: '1.jpg', f: 0.5, created: 1 }],
  });
  const sigs = (b, pos = null) => hibSigs(buildHib(b, { pathOf: (n) => n, pos, version: '', now: 0 }));
  const s0 = sigs(book);
  assert.equal(levelOf(null, s0), 'soon', 'Never written');
  assert.equal(
    levelOf(
      s0,
      sigs({
        ...book,
        pages: [
          { name: '1.jpg', w: 10, h: 20 },
          { name: 'a.mp4', d: 3 },
        ],
      }),
    ),
    null,
  );
  assert.equal(levelOf(s0, sigs({ ...book, updatedAt: 5, mediaPos: [{ page: 'a.mp4', t: 2 }] })), 'late');
  assert.equal(levelOf(s0, sigs(book, { name: '1.jpg', f: 0.2 })), 'late');
  assert.equal(levelOf(s0, sigs({ ...book, tags: ['x'] })), 'soon');
  assert.equal(levelOf(s0, sigs({ ...book, bookmarks: [] })), 'soon');
});

// 可控的时钟与写入。
function fixture(result = () => 'done') {
  const clock = { t: 1_000_000 },
    writes = [],
    unsaved = [];
  const sync = createHibSync({
    write: async (id) => {
      writes.push(id);
      return result(id);
    },
    unsaved: (ids, failed) => unsaved.push([ids, failed]),
    now: () => clock.t,
  });
  return { clock, writes, unsaved, sync };
}

test('soon waits for a quiet minute, at most SOON; late at most LATE; flush writes all', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { clock, writes, sync } = fixture();
  const advance = async (ms) => {
    clock.t += ms;
    t.mock.timers.tick(ms);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  sync.touch('a', 'soon');
  await advance(QUIET - 1);
  assert.deepEqual(writes, []);
  await advance(1);
  assert.deepEqual(writes, ['a']);
  for (let i = 0; i < SOON / 30_000; i++) {
    sync.touch('a', 'soon');
    await advance(30_000);
  }
  assert.deepEqual(writes, ['a', 'a'], 'Written once SOON after the first of the changes');
  writes.length = 0;
  sync.touch('b', 'late');
  await advance(LATE - 1);
  assert.deepEqual(writes, []);
  sync.touch('b', 'soon'); // 升级为 soon：停一分钟写
  await advance(1);
  assert.deepEqual(writes, ['b'], 'Late is still due from its first change');
  sync.touch('c', 'late');
  sync.touch('d', 'soon');
  assert.equal(sync.pending(), true);
  await sync.flush();
  assert.deepEqual(writes.slice(1).sort(), ['c', 'd']);
  assert.equal(sync.pending(), false);
});

test('books that cannot be written wait for a retry; unsaved books are reported and restored', async () => {
  let ok = false;
  const { writes, unsaved, sync } = fixture(() => (ok ? 'done' : 'wait'));
  sync.touch('a', 'soon');
  assert.deepEqual(unsaved.at(-1), [['a'], []], 'A scheduled book is unsaved');
  await sync.flush();
  assert.deepEqual(sync.waiting(), ['a']);
  assert.deepEqual(unsaved.at(-1), [['a'], ['a']]);
  await sync.retry();
  assert.deepEqual(writes, ['a', 'a']);
  ok = true;
  await sync.retry();
  assert.deepEqual(sync.waiting(), []);
  assert.deepEqual(unsaved.at(-1), [[], []]);
  // 写的时候出错按写不了处理
  const f = fixture(() => {
    throw new Error('x');
  });
  assert.equal(await f.sync.now('z'), 'wait');
  assert.deepEqual(f.sync.waiting(), ['z']);
  f.sync.drop('z');
  assert.deepEqual(f.sync.waiting(), []);
  assert.deepEqual(f.unsaved.at(-1), [[], []]);
  // 启动时恢复：上次没写成的补写
  const g = fixture();
  g.sync.restore(['p', 'q'], ['q']);
  assert.deepEqual(g.sync.waiting(), ['q']);
  await g.sync.retry();
  assert.deepEqual(g.writes.sort(), ['p', 'q']);
  assert.deepEqual(g.unsaved.at(-1), [[], []]);
});

test('now writes at once and takes the book off the schedule; skip leaves nothing pending', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { writes, sync } = fixture(() => 'skip');
  sync.touch('a', 'late');
  assert.equal(await sync.now('a'), 'skip');
  assert.equal(sync.pending(), false);
  assert.deepEqual(writes, ['a']);
  assert.deepEqual(sync.waiting(), []);
});
