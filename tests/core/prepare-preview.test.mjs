import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isProjectPreviewCommand, preparePreview, sameRoot } from '../../scripts/prepare-preview.ts';

function makeLockDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mv-lock-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeLock(dir, name, data) {
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

function baseDeps(overrides = {}) {
  const logs = [];
  const errors = [];
  const killed = [];
  return {
    logs,
    errors,
    killed,
    deps: {
      platform: 'win32',
      selfPid: 99999,
      isAlive: () => false,
      getStartTime: async () => undefined,
      getProcessInfo: async () => undefined,
      getPortOwner: async () => undefined,
      isPortFree: async () => true,
      killProcess: (pid) => {
        killed.push(pid);
        return 'killed';
      },
      sleep: async () => {},
      log: (m) => logs.push(m),
      error: (m) => errors.push(m),
      ...overrides,
    },
  };
}

test('sameRoot normalizes slashes, trailing slash and Windows case', () => {
  assert.equal(sameRoot('D:/Dev/Project/mangaview', 'd:\\dev\\project\\mangaview\\', 'win32'), true);
  assert.equal(sameRoot('D:/Dev/Project/mangaview', 'D:/Dev/Project/mangaview2', 'win32'), false);
  assert.equal(sameRoot('/srv/App', '/srv/app', 'linux'), false);
});

test('isProjectPreviewCommand only matches this project vite preview', () => {
  const root = 'D:\\Dev\\Project\\mangaview';
  assert.equal(
    isProjectPreviewCommand(
      { pid: 1, name: 'node.exe', cmd: 'node "D:\\Dev\\Project\\mangaview\\node_modules\\vite\\bin\\vite.js" preview' },
      root,
      'win32',
    ),
    true,
  );
  assert.equal(
    isProjectPreviewCommand(
      {
        pid: 1,
        name: 'node.exe',
        cmd: 'node "D:\\Dev\\Project\\mangaview2\\node_modules\\vite\\bin\\vite.js" preview',
      },
      root,
      'win32',
    ),
    false,
  );
  assert.equal(
    isProjectPreviewCommand(
      { pid: 1, name: 'node.exe', cmd: 'node "D:\\Dev\\Project\\mangaview\\node_modules\\vite\\bin\\vite.js" dev' },
      root,
      'win32',
    ),
    false,
  );
  assert.equal(
    isProjectPreviewCommand(
      { pid: 1, name: 'python.exe', cmd: 'python -m http.server 4173' },
      root,
      'win32',
    ),
    false,
  );
});

test('stops previous preview process matching root and startTime and removes lock', async (t) => {
  const lockDir = makeLockDir(t);
  const root = 'D:\\Dev\\Project\\mangaview';
  const lockFile = writeLock(lockDir, 'preview.json', {
    command: 'preview',
    root: 'D:/Dev/Project/mangaview',
    pid: 35980,
    startTime: 'win32:639319040478902247',
  });
  let alive = true;
  let portFree = false;
  const ctx = baseDeps({
    isAlive: (pid) => pid === 35980 && alive,
    getStartTime: async (pid) => (pid === 35980 ? 'win32:639319040478902247' : undefined),
    killProcess: (pid) => {
      ctx.killed.push(pid);
      alive = false;
      portFree = true;
      return 'killed';
    },
    isPortFree: async () => portFree,
  });

  const ok = await preparePreview({ root, lockDir, waitMs: 50, pollMs: 5, deps: ctx.deps });
  assert.equal(ok, true);
  assert.deepEqual(ctx.killed, [35980]);
  assert.equal(existsSync(lockFile), false);
  assert.equal(ctx.errors.length, 0);
});

test('removes stale lock for dead process without killing anything', async (t) => {
  const lockDir = makeLockDir(t);
  const root = 'D:\\Dev\\Project\\mangaview';
  const lockFile = writeLock(lockDir, 'stale.json', {
    command: 'preview',
    root: 'D:/Dev/Project/mangaview',
    pid: 12345,
    startTime: 'win32:100',
  });
  const ctx = baseDeps({ isAlive: () => false });

  const ok = await preparePreview({ root, lockDir, waitMs: 50, pollMs: 5, deps: ctx.deps });
  assert.equal(ok, true);
  assert.deepEqual(ctx.killed, []);
  assert.equal(existsSync(lockFile), false);
});

test('does not kill recycled PID with different startTime and removes stale lock', async (t) => {
  const lockDir = makeLockDir(t);
  const root = 'D:\\Dev\\Project\\mangaview';
  const lockFile = writeLock(lockDir, 'recycled.json', {
    command: 'preview',
    root: 'D:/Dev/Project/mangaview',
    pid: 22222,
    startTime: 'win32:100',
  });
  const ctx = baseDeps({
    isAlive: (pid) => pid === 22222,
    getStartTime: async () => 'win32:999',
  });

  const ok = await preparePreview({ root, lockDir, waitMs: 50, pollMs: 5, deps: ctx.deps });
  assert.equal(ok, true);
  assert.deepEqual(ctx.killed, []);
  assert.equal(existsSync(lockFile), false);
});

test('removes unreadable stale lock when port is free without killing PID', async (t) => {
  const lockDir = makeLockDir(t);
  const root = 'D:\\Dev\\Project\\mangaview';
  const lockFile = writeLock(lockDir, 'priv.json', {
    command: 'preview',
    root: 'D:/Dev/Project/mangaview',
    pid: 4,
    startTime: 'win32:100',
  });
  const ctx = baseDeps({
    isAlive: (pid) => pid === 4,
    getStartTime: async () => undefined,
    isPortFree: async () => true,
  });

  const ok = await preparePreview({ root, lockDir, waitMs: 50, pollMs: 5, deps: ctx.deps });
  assert.equal(ok, true);
  assert.deepEqual(ctx.killed, []);
  assert.equal(existsSync(lockFile), false);
});

test('leaves dev/build and other-project locks untouched', async (t) => {
  const lockDir = makeLockDir(t);
  const root = 'D:\\Dev\\Project\\mangaview';
  const devLock = writeLock(lockDir, 'dev.json', {
    command: 'dev',
    root: 'D:/Dev/Project/mangaview',
    pid: 5555,
    startTime: 'win32:100',
  });
  const otherLock = writeLock(lockDir, 'other.json', {
    command: 'preview',
    root: 'D:/Dev/Project/other',
    pid: 6666,
    startTime: 'win32:200',
  });
  const ctx = baseDeps({
    isAlive: () => true,
    getStartTime: async () => 'win32:100',
  });

  const ok = await preparePreview({ root, lockDir, waitMs: 50, pollMs: 5, deps: ctx.deps });
  assert.equal(ok, true);
  assert.deepEqual(ctx.killed, []);
  assert.equal(existsSync(devLock), true);
  assert.equal(existsSync(otherLock), true);
});

test('stops lockless project preview occupying port 4173', async (t) => {
  const lockDir = makeLockDir(t);
  const root = 'D:\\Dev\\Project\\mangaview';
  let alive = true;
  let portFree = false;
  const ctx = baseDeps({
    isAlive: (pid) => pid === 7777 && alive,
    isPortFree: async () => portFree,
    getPortOwner: async () => ({
      pid: 7777,
      name: 'node.exe',
      cmd: 'node "D:\\Dev\\Project\\mangaview\\node_modules\\vite\\bin\\vite.js" preview',
    }),
    killProcess: (pid) => {
      ctx.killed.push(pid);
      alive = false;
      portFree = true;
      return 'killed';
    },
  });

  const ok = await preparePreview({ root, lockDir, waitMs: 50, pollMs: 5, deps: ctx.deps });
  assert.equal(ok, true);
  assert.deepEqual(ctx.killed, [7777]);
  assert.equal(ctx.errors.length, 0);
});

test('refuses to kill unrelated process occupying port 4173', async (t) => {
  const lockDir = makeLockDir(t);
  const root = 'D:\\Dev\\Project\\mangaview';
  const ctx = baseDeps({
    isPortFree: async () => false,
    getPortOwner: async () => ({ pid: 8888, name: 'python.exe', cmd: 'python -m http.server 4173' }),
  });

  const ok = await preparePreview({ root, lockDir, waitMs: 50, pollMs: 5, deps: ctx.deps });
  assert.equal(ok, false);
  assert.deepEqual(ctx.killed, []);
  assert.match(ctx.errors[0] ?? '', /Port 4173 is already in use.*8888.*python\.exe/);
});
