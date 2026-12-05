import type { DirRef } from '../../types/model.ts';
import type { BackupFolder, DataDirHost, DataDirState, MessageChannelHost } from '../../types/platform.ts';
import type { Unsubscribe } from '../../types/storage.ts';
import { withTimeout } from '../../core/async.ts';
import { createIdbStore } from './idbStore.ts';
import type { MetaStore } from './idbStore.ts';

export const LAYOUT = 1;
const KEY = 'dataDir',
  ROOT = 'HiBako',
  MANIFEST = 'hibako.json',
  WAIT = 3000;

// lib.dom 未声明 File System Access 权限与选择器类型
type Mode = { mode: 'readwrite' };
interface PermHandle {
  queryPermission?(desc: Mode): Promise<PermissionState>;
  requestPermission?(desc: Mode): Promise<PermissionState>;
}
type Picker = (opts: { id?: string; mode?: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
type Saved = { kind: 'dir'; handle: FileSystemDirectoryHandle; label: string } | { kind: 'opfs' };
interface Manifest {
  app: 'HiBako';
  layout: number;
  created: number;
}

// DirRef 在 Web 实现里即 FileSystemDirectoryHandle，此处集中转换
export const dirHandle = (ref: DirRef): FileSystemDirectoryHandle => ref as unknown as FileSystemDirectoryHandle;
const refOf = (h: FileSystemDirectoryHandle): DirRef => h as unknown as DirRef;
const perm = (h: FileSystemDirectoryHandle): PermHandle => h as unknown as PermHandle;
const named = (name: string, message = name) => Object.assign(new Error(message), { name });

async function readManifest(dir: FileSystemDirectoryHandle): Promise<Manifest | null> {
  try {
    const m = JSON.parse(await (await (await dir.getFileHandle(MANIFEST)).getFile()).text()) as Manifest;
    return m && m.app === 'HiBako' && typeof m.layout === 'number' ? m : null;
  } catch {
    return null;
  }
}
async function writeManifest(dir: FileSystemDirectoryHandle): Promise<void> {
  const w = await (await dir.getFileHandle(MANIFEST, { create: true })).createWritable();
  await w.write(JSON.stringify({ app: 'HiBako', layout: LAYOUT, created: Date.now() } satisfies Manifest, null, 2));
  await w.close();
}
async function adopt(dir: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle> {
  let root = dir,
    m = await readManifest(dir);
  if (!m) {
    root = await dir.getDirectoryHandle(ROOT, { create: true });
    m = await readManifest(root);
    if (!m) await writeManifest(root);
  }
  if (m && m.layout > LAYOUT) throw named('DataDirNewerError', 'data folder layout ' + m.layout);
  return root;
}
const OPFS: Saved = { kind: 'opfs' };
// 须支持流式写（createWritable）：旧版 Safari 的 OPFS 不支持，此时退回不可用
const hasOpfs = () =>
  typeof navigator.storage?.getDirectory === 'function' &&
  typeof FileSystemFileHandle !== 'undefined' &&
  'createWritable' in FileSystemFileHandle.prototype;
const picker = () => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker; // lib.dom 缺 showDirectoryPicker
const opfsRoot = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(ROOT, { create: true });
async function granted(h: FileSystemDirectoryHandle): Promise<boolean> {
  const q = perm(h).queryPermission;
  if (!q) return true; // OPFS 等无权限概念
  return (await withTimeout(q.call(h, { mode: 'readwrite' }), WAIT).catch(() => 'prompt')) === 'granted';
}

function folder(dir: FileSystemDirectoryHandle): BackupFolder {
  const notFound = (e: unknown) => (e as { name?: string } | null)?.name === 'NotFoundError';
  return {
    async list() {
      const out: Array<{ name: string; size: number; modified: number }> = [];
      // lib.dom 未启用 DOM.AsyncIterable，values() 需断言
      for await (const h of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        if (h.kind !== 'file') continue;
        try {
          const f = await (h as FileSystemFileHandle).getFile();
          out.push({ name: h.name, size: f.size, modified: f.lastModified });
        } catch {}
      }
      return out;
    },
    async read(name) {
      try {
        return await (await dir.getFileHandle(name)).getFile();
      } catch (e) {
        if (notFound(e)) return null;
        throw e;
      }
    },
    async write(name, data) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      try {
        await w.write(data);
        await w.close();
      } catch (e) {
        await w.abort().catch(() => {});
        throw e;
      }
    },
    async remove(name) {
      await dir.removeEntry(name).catch((e) => {
        if (!notFound(e)) throw e;
      });
    },
  };
}

export interface DataDirDeps {
  meta?: MetaStore;
  /** 惰性建立跨窗口通道，避免模块加载与装配时开通道。 */
  channel: () => MessageChannelHost | null;
}

export function createDataDir({ meta, channel: open }: DataDirDeps): DataDirHost {
  let store = meta,
    channel: MessageChannelHost | null | undefined;
  const db = () => (store ??= createIdbStore().meta);
  let saved: Saved | null | undefined,
    loading: Promise<Saved | null> | null = null,
    root: Promise<FileSystemDirectoryHandle | null> | null = null;
  const fns = new Set<() => void>();
  const fire = () => {
    for (const fn of [...fns]) fn();
  };
  const forget = () => {
    saved = undefined;
    loading = root = null;
  };
  const listen = () => {
    if (channel !== undefined) return;
    channel = open();
    channel?.onMessage((m) => {
      if (m === 'changed') {
        forget();
        fire();
      }
    });
  };
  function load(): Promise<Saved | null> {
    listen();
    if (saved !== undefined) return Promise.resolve(saved);
    return (loading ??= withTimeout(db().get(KEY), WAIT)
      .then((v) => (saved = (v as Saved | undefined) ?? null))
      .catch(() => {
        loading = null; // 读不出时不缓存失败态，下次重试
        return null;
      }));
  }
  const effective = async (): Promise<Saved | null> => (await load()) ?? (hasOpfs() ? OPFS : null);
  async function located(s: Saved | null): Promise<FileSystemDirectoryHandle | null> {
    if (!s) return null;
    return s.kind === 'opfs' ? opfsRoot() : s.handle;
  }
  async function same(a: Saved | null, b: Saved): Promise<boolean> {
    if (!a || a.kind !== b.kind) return false;
    if (a.kind === 'opfs' || b.kind === 'opfs') return true;
    return a.handle.isSameEntry(b.handle).catch(() => false);
  }
  async function switchTo(next: Saved | null): Promise<void> {
    const prev = await effective(),
      to = next ?? (hasOpfs() ? OPFS : null);
    if (prev && !(to && (await same(prev, to))))
      try {
        const old = await located(prev);
        if (old && (await granted(old))) await old.removeEntry('cache', { recursive: true });
      } catch {
        // 清理旧位置缓存失败不影响切换
      }
    await (next ? db().put(KEY, next) : db().delete(KEY));
    saved = next;
    loading = root = null;
    channel?.post('changed');
    fire();
  }
  async function rootDir(): Promise<FileSystemDirectoryHandle | null> {
    const s = await effective();
    const h = await located(s).catch(() => null);
    if (!h || !(await granted(h))) return null;
    // 每会话核对一次清单，防止写入更高布局版本的数据文件夹
    root ??= (s?.kind === 'opfs' ? navigator.storage.getDirectory().then(adopt) : adopt(h)).catch(() => null);
    const r = await root;
    if (!r) root = null;
    return r;
  }

  async function sub(name: string): Promise<BackupFolder | null> {
    let h = await rootDir();
    try {
      for (const n of ['backups', name]) h = h && (await h.getDirectoryHandle(n, { create: true }));
    } catch {
      return null;
    }
    return h && folder(h);
  }

  const host: DataDirHost = {
    async state(): Promise<DataDirState> {
      const s = await effective();
      if (!s) return 'none';
      if (s.kind === 'opfs') return 'opfs';
      return (await granted(s.handle)) ? 'granted' : 'prompt';
    },
    async choose() {
      const pick = picker();
      if (!pick) return false;
      let dir: FileSystemDirectoryHandle;
      try {
        dir = await pick.call(window, { id: 'mv-datadir', mode: 'readwrite' });
      } catch (e) {
        if ((e as { name?: string } | null)?.name === 'AbortError') return false;
        throw e;
      }
      const handle = await adopt(dir);
      await switchTo({ kind: 'dir', handle, label: dir.name });
      return true;
    },
    async restore() {
      const s = await load();
      if (s?.kind !== 'dir') return !!(await effective());
      const req = perm(s.handle).requestPermission;
      const ok = !req || (await req.call(s.handle, { mode: 'readwrite' }).catch(() => 'denied')) === 'granted';
      if (ok) {
        root = null;
        channel?.post('changed');
        fire();
      }
      return ok;
    },
    canChoose: () => typeof picker() === 'function',
    async reset() {
      if ((await load())?.kind === 'dir') await switchTo(null);
    },
    label: () => (saved?.kind === 'dir' ? saved.label : null),
    async dir(path) {
      let h = await rootDir();
      try {
        for (const name of path) h = h && (await h.getDirectoryHandle(name, { create: true }));
      } catch {
        return null;
      }
      return h && refOf(h);
    },
    backups: () => sub('auto'),
    images: () => sub('images'),
    onChange(fn): Unsubscribe {
      fns.add(fn);
      return () => void fns.delete(fn);
    },
  };
  return host;
}
