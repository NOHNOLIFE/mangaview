// core/autobackup.ts：文件名与种类、轮换、开头摘要、数量骤减，以及调度（soon / late、flush、骤减另存、每日快照、升级另存）。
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
} from '../../src/core/autobackup.ts';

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
