// core/autobackup.ts：文件名与种类、轮换、开头摘要、数量骤减，调度（soon / late、flush、骤减另存、每日快照、升级另存），
// 以及记忆图（按摘要写进 images/、只处理新增与改过的、轮换后清理、索引重建）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createAutoBackup,
  fileName,
  kindOf,
  peek,
  prune,
  shrunk,
  LATEST,
  QUIET,
  SOON,
  LATE,
  KEEP_DAYS,
  KEEP_EVENTS,
  INDEX,
  unused,
} from '../../src/core/autobackup.ts';
import { imageName } from '../../src/core/backup.ts';

test('file names sort by time and map back to their kind', () => {
  const at = new Date(2026, 11, 3, 14, 5, 9).getTime();
  assert.equal(fileName('latest', at), 'latest.json');
  assert.equal(fileName('day', at), 'day-2026-12-03.json');
  assert.equal(fileName('restore', at), 'restore-20261203-140509.json');
  for (const k of ['latest', 'day', 'upgrade', 'restore', 'clear', 'shrink']) assert.equal(kindOf(fileName(k, at)), k);
  assert.equal(kindOf('notes.txt'), null);
  assert.equal(kindOf('day-2026-12-03.json.crswap'), null);
});

test('prune keeps the newest days and events per kind and never latest or foreign files', () => {
  const days = Array.from({ length: KEEP_DAYS + 3 }, (_, i) => fileName('day', new Date(2026, 0, 1 + i).getTime()));
  const imports = Array.from({ length: KEEP_EVENTS + 2 }, (_, i) =>
    fileName('restore', new Date(2026, 0, 1, 0, i).getTime()),
  );
  const clears = [fileName('clear', Date.now())];
  const out = prune([...days, ...imports, ...clears, LATEST, 'mine.json']);
  assert.deepEqual(out.sort(), [...days.slice(0, 3), ...imports.slice(0, 2)].sort());
});

test('peek reads the head written by build', () => {
  const head =
    '{"app":"MangaView","format":2,"schemaVersion":1,"exported":"2026-12-03T06:00:00.000Z","version":"2.2.32","count":42,"storage":{';
  assert.deepEqual(peek(head), { exported: Date.parse('2026-12-03T06:00:00.000Z'), count: 42, version: '2.2.32' });
  assert.equal(peek('{"app":"Other"}'), null);
  assert.equal(peek('{"app":"MangaView","format":2,"exported":"x","storage":{}}').count, null);
});

test('shrunk only when a library of at least 10 books loses more than half', () => {
  assert.equal(shrunk(10, 4), true);
  assert.equal(shrunk(10, 5), false);
  assert.equal(shrunk(9, 0), false);
  assert.equal(shrunk(100, 49), true);
});

// 内存里的备份文件夹与可控的时钟、定时器。
function fixture({ count = 3, version = '1' } = {}) {
  const files = new Map(),
    clock = { t: new Date(2026, 11, 3, 10, 0, 0).getTime() };
  const folder = {
    async list() {
      return [...files].map(([name, f]) => ({ name, size: f.blob.size, modified: f.at }));
    },
    async read(name) {
      const f = files.get(name);
      return f ? new File([f.blob], name) : null;
    },
    async write(name, data) {
      files.set(name, { blob: data, at: clock.t });
    },
    async remove(name) {
      files.delete(name);
    },
  };
  const state = { count, version, on: true, builds: 0, available: true };
  const head = () =>
    JSON.stringify({
      app: 'MangaView',
      format: 2,
      exported: new Date(clock.t).toISOString(),
      version: state.version,
      count: state.count,
    }).slice(0, -1) + ',"storage":{},"books":[]}';
  const engine = createAutoBackup({
    folder: async () => (state.available ? folder : null),
    build: async () => {
      state.builds++;
      return { blob: new Blob([head()]), count: state.count };
    },
    enabled: () => state.on,
    idle: async () => {},
    now: () => clock.t,
  });
  return { files, clock, state, engine };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('soon writes after a quiet minute, at most SOON after the first change', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { files, clock, state, engine } = fixture();
  const advance = async (ms) => {
    clock.t += ms;
    t.mock.timers.tick(ms);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  engine.touch('soon');
  await advance(QUIET - 1);
  assert.equal(state.builds, 0);
  await advance(1);
  assert.equal(state.builds, 1);
  assert.ok(files.has(LATEST) && files.has(fileName('day', clock.t)));
  // 持续改动：每 30 秒一次，最迟 SOON 写
  for (let i = 0; i < SOON / 30_000; i++) {
    engine.touch('soon');
    await advance(30_000);
  }
  assert.equal(state.builds, 2, 'Written once SOON after the first of the changes');
  assert.equal(engine.pending(), false);
  t.mock.timers.reset();
});

test('late waits LATE; soon upgrades a pending late; flush writes at once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { clock, state, engine } = fixture();
  const advance = async (ms) => {
    clock.t += ms;
    t.mock.timers.tick(ms);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  engine.touch('late');
  await advance(QUIET * 2);
  assert.equal(state.builds, 0);
  await advance(LATE - QUIET * 2);
  assert.equal(state.builds, 1);
  engine.touch('late');
  engine.touch('soon');
  await advance(QUIET);
  assert.equal(state.builds, 2);
  engine.touch('late');
  await engine.flush();
  assert.equal(state.builds, 3);
  await engine.flush(); // 没有改动：不写
  assert.equal(state.builds, 3);
  state.on = false;
  engine.touch('soon');
  assert.equal(engine.pending(), false, 'Off: nothing is scheduled');
  t.mock.timers.reset();
});

test('a shrinking library keeps the old latest; unavailable folders keep the change pending', async () => {
  const { files, state, engine } = fixture({ count: 20 });
  assert.equal(await engine.run(), true);
  state.count = 3;
  await engine.run();
  const shrink = [...files.keys()].filter((n) => n.startsWith('shrink-'));
  assert.equal(shrink.length, 1);
  assert.match(await (await engine.read(shrink[0])).text(), /"count":20/);
  assert.match(await (await engine.read(LATEST)).text(), /"count":3/);
  state.available = false;
  engine.touch('late');
  await engine.flush();
  assert.equal(engine.pending(), true, 'Still pending while the folder is unavailable');
  engine.cancel();
});

test('an empty library writes nothing until there is a backup to replace', async () => {
  const { files, engine } = fixture({ count: 0 });
  await engine.run();
  assert.equal(files.size, 0);
});

test('snapshot and upgrade', async () => {
  const { files, state, engine } = fixture({ count: 5, version: '1' });
  await engine.run();
  await engine.snapshot('restore');
  assert.equal([...files.keys()].filter((n) => n.startsWith('restore-')).length, 1);
  await engine.upgrade('1');
  assert.equal(
    [...files.keys()].some((n) => n.startsWith('upgrade-')),
    false,
    'Same version: nothing',
  );
  state.version = '2';
  await engine.upgrade('2');
  const up = [...files.keys()].filter((n) => n.startsWith('upgrade-'));
  assert.equal(up.length, 1);
  assert.match(await (await engine.read(up[0])).text(), /"version":"1"/);
  assert.match(await (await engine.read(LATEST)).text(), /"version":"2"/);
  await engine.upgrade('2');
  assert.equal([...files.keys()].filter((n) => n.startsWith('upgrade-')).length, 1, 'Only once per update');
  const list = await engine.list();
  assert.equal(list[0].kind, 'latest');
  assert.deepEqual((await engine.peek(LATEST)).count, 5);
  void tick;
});

// ---- 记忆图：按摘要写进 images/、备份里按摘要引用、只处理新增与改过的、轮换后清掉不再被引用的图、索引丢了从备份重建。
let reads = 0;
class Counted extends Blob {
  arrayBuffer() {
    reads++;
    return super.arrayBuffer();
  }
}
const img = (text) => new Counted([text], { type: 'image/webp' });
function imagesFixture() {
  const folderOf = (files, clock) => ({
    async list() {
      return [...files].map(([name, f]) => ({ name, size: f.blob.size, modified: f.at }));
    },
    async read(name) {
      const f = files.get(name);
      return f ? new File([f.blob], name) : null;
    },
    async write(name, data) {
      files.set(name, { blob: data, at: clock.t });
    },
    async remove(name) {
      files.delete(name);
    },
  });
  const clock = { t: new Date(2026, 11, 3, 10, 0, 0).getTime() },
    auto = new Map(),
    pics = new Map(),
    thumbs = new Map(),
    state = { count: 3, writes: 0 };
  const imgDir = folderOf(pics, clock),
    origWrite = imgDir.write;
  imgDir.write = async (name, data) => {
    if (name !== 'index.json') state.writes++;
    return origWrite(name, data);
  };
  const engine = createAutoBackup({
    folder: async () => folderOf(auto, clock),
    images: async () => imgDir,
    thumbs: {
      getAllKeys: async () => [...thumbs.keys()],
      get: async (k) => thumbs.get(k),
    },
    build: async (images) => ({
      blob: new Blob([
        JSON.stringify({
          app: 'MangaView',
          format: 2,
          exported: new Date(clock.t).toISOString(),
          count: state.count,
          storage: {},
          books: [],
          thumbs: [],
          images,
        }),
      ]),
      count: state.count,
    }),
    enabled: () => true,
    idle: async () => {},
    now: () => clock.t,
  });
  const latest = async () => JSON.parse(await auto.get(LATEST).blob.text());
  const index = async () => JSON.parse(await pics.get(INDEX).blob.text());
  const imageFiles = () => [...pics.keys()].filter((n) => n !== INDEX).sort();
  return { clock, auto, pics, thumbs, state, engine, latest, index, imageFiles };
}

test('keepsakes go to images/ once per content and are referenced by digest; :vp: and other keys are left out', async () => {
  const f = imagesFixture();
  f.thumbs.set('a:custom', { blob: img('one'), w: 4, h: 6 });
  f.thumbs.set('a:bm:1', { blob: img('one'), w: 4, h: 6 }); // 同一张图：只写一个文件
  f.thumbs.set('a:vt:v.mp4', { blob: img('two'), w: 8, h: 6 });
  f.thumbs.set('a:vp:v.mp4', { blob: img('old'), w: 8, h: 6 });
  f.thumbs.set('a:other', { blob: img('x'), w: 8, h: 6 });
  await f.engine.run();
  const refs = (await f.latest()).images;
  assert.deepEqual(
    refs.map((r) => r.key),
    ['a:bm:1', 'a:custom', 'a:vt:v.mp4'],
  );
  assert.equal(refs[0].sum, refs[1].sum);
  assert.match(refs[0].sum, /^[0-9a-f]{32}$/);
  assert.deepEqual(f.imageFiles(), [...new Set(refs.map((r) => imageName(r.sum, r.type)))].sort());
  assert.equal(f.imageFiles().length, 2);
  assert.ok(f.imageFiles().every((n) => n.endsWith('.webp')));
  assert.deepEqual([refs[2].w, refs[2].h, refs[2].type], [8, 6, 'image/webp']);
  assert.equal(await (await f.pics.get(imageName(refs[2].sum, 'image/webp')).blob).text(), 'two');
});

test('later backups only read new or changed pictures (fingerprint, or changed() for same-size rewrites)', async () => {
  const f = imagesFixture();
  for (let i = 0; i < 40; i++) f.thumbs.set('a:bm:' + i, { blob: img('pic' + i), w: 4, h: 6 });
  await f.engine.run();
  assert.equal(f.state.writes, 40);
  reads = 0;
  f.clock.t += 60_000;
  await f.engine.run();
  assert.equal(reads, 0, 'Nothing changed: no picture is read again');
  assert.equal(f.state.writes, 40);
  f.thumbs.set('a:bm:3', { blob: img('new3!'), w: 4, h: 6 }); // 大小变了
  f.thumbs.set('a:bm:4', { blob: img('pic5'), w: 4, h: 6 }); // 大小没变、内容变了：靠 changed
  f.engine.changed('a:bm:4');
  f.engine.changed('a:3:page'); // 不是记忆图：不理
  f.clock.t += 60_000;
  await f.engine.run();
  assert.equal(reads, 2);
  assert.equal(f.state.writes, 41, 'The changed one has the content of bm:5, already written');
  const refs = (await f.latest()).images,
    by = Object.fromEntries(refs.map((r) => [r.key, r.sum]));
  assert.equal(by['a:bm:4'], by['a:bm:5']);
  // 新会话（索引从文件读）：照样不重读
  reads = 0;
  const g = imagesFixture();
  for (const [k, v] of f.thumbs) g.thumbs.set(k, v);
  for (const [k, v] of f.pics) g.pics.set(k, v);
  for (const [k, v] of f.auto) g.auto.set(k, v);
  g.clock.t = f.clock.t + 60_000;
  await g.engine.run();
  assert.equal(reads, 0, 'A new session trusts the index');
});

test('rotation drops pictures no kept backup refers to; snapshots, shrink and upgrade copies keep theirs', async () => {
  const f = imagesFixture();
  const day = 24 * 3600_000;
  f.thumbs.set('a:bm:old', { blob: img('old'), w: 4, h: 6 });
  f.thumbs.set('a:cover', { blob: img('cover'), w: 4, h: 6 });
  await f.engine.run();
  const old = imageName((await f.latest()).images[0].sum, 'image/webp');
  await f.engine.snapshot('clear'); // 事件快照也引用 old
  f.thumbs.delete('a:bm:old');
  // 每天写一次：old 只留在前几天的每日快照和 clear-* 里
  for (let i = 1; i <= KEEP_DAYS + 2; i++) {
    f.clock.t += day;
    await f.engine.run();
  }
  assert.ok(f.pics.has(old), 'Still referenced by the clear-* snapshot');
  // clear-* 轮换出去（又来 KEEP_EVENTS 份新的），old 不再被引用 → 删掉
  for (let i = 0; i < KEEP_EVENTS; i++) {
    f.clock.t += 1000;
    await f.engine.snapshot('clear');
  }
  assert.equal(f.pics.has(old), false, 'Nothing refers to it any more');
  assert.equal(f.imageFiles().length, 1, 'The cover stays');
  const idx = await f.index();
  assert.deepEqual(Object.keys(idx.files).sort(), [...f.auto.keys()].sort());

  // 数量骤减：旧 latest 另存为 shrink-*，它引用的图留着
  f.state.count = 20;
  f.thumbs.set('a:bm:x', { blob: img('x'), w: 4, h: 6 });
  f.clock.t += 1000;
  await f.engine.run();
  const x = imageName((await f.latest()).images.find((r) => r.key === 'a:bm:x').sum, 'image/webp');
  f.thumbs.delete('a:bm:x');
  f.state.count = 3;
  f.clock.t += 1000;
  await f.engine.run();
  assert.ok([...f.auto.keys()].some((n) => n.startsWith('shrink-')));
  assert.ok(f.pics.has(x), 'The shrink copy still refers to it');
  // 换版本：旧 latest 另存为 upgrade-*，它的图同样留着
  f.thumbs.set('a:bm:y', { blob: img('y'), w: 4, h: 6 });
  f.clock.t += 1000;
  await f.engine.run();
  const y = imageName((await f.latest()).images.find((r) => r.key === 'a:bm:y').sum, 'image/webp');
  f.thumbs.delete('a:bm:y');
  f.clock.t += 1000;
  await f.engine.upgrade('2');
  assert.ok([...f.auto.keys()].some((n) => n.startsWith('upgrade-')));
  assert.ok(f.pics.has(y), 'The upgrade copy still refers to it');
});

test('a lost index is rebuilt from the backups, so their pictures are not swept', async () => {
  const f = imagesFixture();
  f.thumbs.set('a:bm:1', { blob: img('one'), w: 4, h: 6 });
  await f.engine.run();
  await f.engine.snapshot('restore');
  const one = imageName((await f.latest()).images[0].sum, 'image/webp');
  f.thumbs.delete('a:bm:1');
  f.pics.delete(INDEX);
  f.clock.t += 1000;
  await f.engine.run();
  assert.ok(f.pics.has(one), 'The restore-* snapshot refers to it');
  const idx = await f.index();
  assert.ok(Object.values(idx.sums).some((s) => s.f === one));
  // 索引坏了也一样
  f.pics.set(INDEX, { blob: new Blob(['{bad']), at: f.clock.t });
  f.clock.t += 1000;
  await f.engine.run();
  assert.ok(f.pics.has(one));
});

test('unused: a picture is kept while any kept file falls in its generation range', () => {
  const idx = {
    v: 1,
    gen: 5,
    keys: {},
    sums: { a: { a: 1, b: 2, f: 'a.webp' }, b: { a: 3, b: 5, f: 'b.webp' }, c: { a: 4, b: 4, f: 'c.webp' } },
    files: { 'latest.json': 5, 'day-2026-12-01.json': 1, 'day-2026-12-02.json': 3 },
  };
  assert.deepEqual(unused(idx, ['latest.json', 'day-2026-12-01.json', 'day-2026-12-02.json']), ['c']);
  assert.deepEqual(unused(idx, ['latest.json']), ['a', 'c']);
  assert.deepEqual(unused(idx, ['latest.json', 'day-2026-12-01.json', 'foreign.json']), ['c']);
});
