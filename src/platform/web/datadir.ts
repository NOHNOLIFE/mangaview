// 存储位置（DataDirHost 的 Web 实现）：用户在「存储与备份」面板里指定的位置，放自动备份、解压缓存等。规则见 {HiBako_H}/pwa/docs/guide/engineering/data.md「存储位置」。
// - choose：showDirectoryPicker（读写），在所选位置下建 HiBako/ 与 hibako.json（{ app, layout: 1, created }）；所选的本身含 hibako.json 就直接用，
//   所选位置下已有 HiBako/hibako.json 也直接用。layout 高于 LAYOUT（来自更新版本的 HiBako）时不采用、不写入，以 name 为 'DataDirNewerError' 的错误拒绝，界面提示先更新。
//   测试把 window.showDirectoryPicker 换成返回 OPFS 目录句柄的函数充当「用户所选文件夹」（tests/datadir.browser.mjs）。
// - 默认（meta 里没有记录，或旧版本留下的 { kind: 'opfs' }）用浏览器存储：OPFS 根下的 HiBako/，同一布局；浏览器没有 OPFS 时为 'none'（不可用）。
// - 所选文件夹的句柄存在 IndexedDB 的 meta 库（@device，不进备份），键 'dataDir'：{ kind: 'dir', handle: HiBako 目录, label: 所选文件夹名 }。
// - state 只 queryPermission（限时，不碰磁盘内容）；restore 要用户手势（requestPermission）；canChoose 看有没有 showDirectoryPicker（手机与部分浏览器没有）。
// - 更换位置（含从浏览器存储换走）与 reset（改回浏览器存储）时删掉旧位置的 cache/（派生数据），backups/ 等用户数据留在原处；界面负责提示。
// - dir(路径) 按需创建子目录，返回的 DirRef 就是 FileSystemDirectoryHandle（dirHandle 转回）；没有读写权限、未选或布局更新时为 null。
// - backups() 是 backups/auto/ 的文件读写（BackupFolder，自动备份用，core/autobackup.ts）；images() 是 backups/images/（自动备份按摘要存的记忆图与 index.json）。
// - 变化经 BroadcastChannel（'mv-datadir'）通知别的窗口：它们丢掉内存里的记录、重读 meta，再调用 onChange 的监听。
import type { DirRef } from '../../types/model.ts';
import type { BackupFolder, DataDirHost, DataDirState, MessageChannelHost } from '../../types/platform.ts';
import type { Unsubscribe } from '../../types/storage.ts';
import { withTimeout } from '../../core/async.ts';
import { createIdbStore } from './idbStore.ts';
import type { MetaStore } from './idbStore.ts';

/** 本程序支持的数据文件夹布局版本（hibako.json 的 layout）。 */
export const LAYOUT = 1;
const KEY = 'dataDir',
  ROOT = 'HiBako',
  MANIFEST = 'hibako.json',
  WAIT = 3000; // 读 meta、查权限的限时

// File System Access 里 TypeScript 自带 DOM 类型没有的方法（权限、选择器）：在这里声明一次。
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

// DirRef 是契约里不透明的目录引用（types/model.ts）；在 Web 实现里它就是 FileSystemDirectoryHandle：这两个函数是唯一的互转入口。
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
// 取得（没有则建好）一个 HiBako 数据文件夹：dir 本身有清单就是它，否则用 dir 下的 HiBako/。布局更新时拒绝。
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
// 浏览器存储要能流式写文件（createWritable：旧版 Safari 的 OPFS 没有），否则当作不可用，压缩包里的压缩条目只走流式读取、不缓存。
const hasOpfs = () =>
  typeof navigator.storage?.getDirectory === 'function' &&
  typeof FileSystemFileHandle !== 'undefined' &&
  'createWritable' in FileSystemFileHandle.prototype;
const picker = () => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker; // lib.dom 里没有 showDirectoryPicker
const opfsRoot = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(ROOT, { create: true });
async function granted(h: FileSystemDirectoryHandle): Promise<boolean> {
  const q = perm(h).queryPermission;
  if (!q) return true; // 没有权限概念（OPFS 等）
  return (await withTimeout(q.call(h, { mode: 'readwrite' }), WAIT).catch(() => 'prompt')) === 'granted';
}

// 备份文件夹（BackupFolder）：只有一层文件。写用 createWritable（写完才替换）。
function folder(dir: FileSystemDirectoryHandle): BackupFolder {
  const notFound = (e: unknown) => (e as { name?: string } | null)?.name === 'NotFoundError';
  return {
    async list() {
      const out: Array<{ name: string; size: number; modified: number }> = [];
      // lib.dom 的 FileSystemDirectoryHandle 没有声明异步迭代（values）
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
  /** 句柄所在的 IndexedDB meta 库；不给时第一次用到才自己打开一个连接。 */
  meta?: MetaStore;
  /** 跨窗口通知（第一次用到时才建：模块加载与装配时不开通道）；没有为 null。 */
  channel: () => MessageChannelHost | null;
}

export function createDataDir({ meta, channel: open }: DataDirDeps): DataDirHost {
  let store = meta,
    channel: MessageChannelHost | null | undefined;
  const db = () => (store ??= createIdbStore().meta);
  let saved: Saved | null | undefined, // undefined：还没读 meta
    loading: Promise<Saved | null> | null = null,
    root: Promise<FileSystemDirectoryHandle | null> | null = null; // 本会话已核对过布局的根目录（失败的不留）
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
        loading = null; // 读不出（超时、库被升级关闭）：本次当作未选，下次再读
        return null;
      }));
  }
  // 实际用的位置：所选文件夹，否则默认的浏览器存储（没有 OPFS 时 null）。
  const effective = async (): Promise<Saved | null> => (await load()) ?? (hasOpfs() ? OPFS : null);
  // 当前记录指向的 HiBako 目录（不查权限）。
  async function located(s: Saved | null): Promise<FileSystemDirectoryHandle | null> {
    if (!s) return null;
    return s.kind === 'opfs' ? opfsRoot() : s.handle;
  }
  async function same(a: Saved | null, b: Saved): Promise<boolean> {
    if (!a || a.kind !== b.kind) return false;
    if (a.kind === 'opfs' || b.kind === 'opfs') return true;
    return a.handle.isSameEntry(b.handle).catch(() => false);
  }
  // 换到新位置（null 为回到默认的浏览器存储）：旧位置的 cache/ 删掉（尽力而为：没有权限就留着），记下新位置并通知。
  async function switchTo(next: Saved | null): Promise<void> {
    const prev = await effective(),
      to = next ?? (hasOpfs() ? OPFS : null);
    if (prev && !(to && (await same(prev, to))))
      try {
        const old = await located(prev);
        if (old && (await granted(old))) await old.removeEntry('cache', { recursive: true });
      } catch {
        // 没有 cache/ 或删不掉：不影响换位置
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
    // 每个会话核对一次清单：别的（更新的）版本改了布局之后不再写入。浏览器存储从 OPFS 根取（第一次用时在其下建 HiBako/ 与清单）。
    root ??= (s?.kind === 'opfs' ? navigator.storage.getDirectory().then(adopt) : adopt(h)).catch(() => null);
    const r = await root;
    if (!r) root = null;
    return r;
  }

  // backups/ 下的一个文件夹（auto/、images/），没有则创建。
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
