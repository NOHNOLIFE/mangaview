import type { DirRef, FileRef } from '../../types/model.ts';
import type { RefPermission } from '../../types/provider.ts';
import type {
  FileHost,
  FileTypeFilter,
  FrameRect,
  HostPlatform,
  LockHost,
  MessageChannelHost,
  Picked,
  PickOptions,
  PlatformHost,
  QuotaInfo,
  SaveTarget,
  SystemHost,
  UpdateHost,
  WindowHost,
  WriteFolder,
  WriteSink,
} from '../../types/platform.ts';
import type { Unsubscribe } from '../../types/storage.ts';
import { maximized, screenArea } from '../../core/deck.ts';
import { createDataDir } from './datadir.ts';
import type { MetaStore } from './idbStore.ts';

// lib.dom 缺 File System Access 选择器与权限方法声明
interface FsaPickerOptions {
  mode?: 'read' | 'readwrite';
  id?: string;
  multiple?: boolean;
  suggestedName?: string;
  types?: FileTypeFilter[];
}
interface FsaWindow {
  showDirectoryPicker?(opts?: FsaPickerOptions): Promise<FileSystemDirectoryHandle & DirRef>;
  showOpenFilePicker?(opts?: FsaPickerOptions): Promise<Array<FileSystemFileHandle & FileRef>>;
  showSaveFilePicker?(opts?: FsaPickerOptions): Promise<FileSystemFileHandle>;
}
interface DroppedItem extends DataTransferItem {
  getAsFileSystemHandle?(): Promise<(FileSystemHandle & (DirRef | FileRef)) | null>;
}
interface WritePermission {
  queryPermission?(desc: { mode: 'readwrite' }): Promise<RefPermission>;
  requestPermission?(desc: { mode: 'readwrite' }): Promise<RefPermission>;
}
const fsa = () => window as unknown as FsaWindow; // lib.dom 缺 show*Picker 声明
const aborted = (e: unknown) => (e as { name?: string } | null)?.name === 'AbortError';
async function cancellable<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (e) {
    if (aborted(e)) return null;
    throw e;
  }
}
const acceptOf = (types?: FileTypeFilter[]) =>
  (types ?? []).flatMap((x) => [...Object.values(x.accept).flat(), ...Object.keys(x.accept)]).join(',');
function inputFiles(opts: { directory?: boolean; multiple?: boolean; accept?: string }): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (opts.directory) input.webkitdirectory = true;
    if (opts.multiple) input.multiple = true;
    if (opts.accept) input.accept = opts.accept;
    input.onchange = () => resolve(input.files ? [...input.files] : null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}
function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function createFileHost(): FileHost {
  const host: FileHost = {
    get canPickHandles() {
      return !!fsa().showDirectoryPicker;
    },
    get canPickFiles() {
      return !!fsa().showOpenFilePicker;
    },
    async pickFolder(opts?: PickOptions): Promise<Picked | null> {
      const pick = fsa().showDirectoryPicker;
      if (pick) {
        const dir = await cancellable(() => pick.call(window, { mode: 'read', ...(opts?.id && { id: opts.id }) }));
        return dir && { handles: [dir] };
      }
      const files = await inputFiles({ directory: true });
      return files && { files };
    },
    async pickFiles(opts) {
      const pick = fsa().showOpenFilePicker;
      if (pick) {
        const list = await cancellable(() => pick.call(window, { multiple: opts.multiple, types: opts.types }));
        return list && { handles: list };
      }
      const files = await inputFiles({ multiple: opts.multiple, accept: acceptOf(opts.types) });
      return files && { files };
    },
    // 须在 drop 事件同步阶段取出，异步后 dataTransfer 失效
    entriesOf(data) {
      const entries = [...data.items].filter((x) => x.kind === 'file') as DroppedItem[];
      if (entries.length && entries[0].getAsFileSystemHandle)
        return Promise.all(entries.map((x) => x.getAsFileSystemHandle?.() ?? null)).then((list) => ({
          handles: list.filter((h): h is FileSystemHandle & (DirRef | FileRef) => !!h),
        }));
      return Promise.resolve({ files: [...data.files] });
    },
    async beginSave(suggestedName, types) {
      const pick = fsa().showSaveFilePicker;
      if (!pick) return { write: async (blob) => download(blob, suggestedName) } satisfies SaveTarget;
      const handle = await cancellable(() => pick.call(window, { suggestedName, types }));
      if (!handle) return null;
      return {
        async write(blob) {
          const w = await handle.createWritable();
          await w.write(blob);
          await w.close();
        },
      };
    },
    async saveFile(blob, suggestedName, types) {
      const target = await host.beginSave(suggestedName, types);
      if (!target) return false;
      await target.write(blob);
      return true;
    },
    async openFile(types) {
      const pick = fsa().showOpenFilePicker;
      if (pick) {
        const list = await cancellable(() => pick.call(window, { types }));
        return list?.[0] ? list[0].getFile() : null;
      }
      return (await inputFiles({ accept: acceptOf(types) }))?.[0] ?? null;
    },
    async pickWriteFolder(opts?: { id?: string }): Promise<WriteFolder | null> {
      const pick = fsa().showDirectoryPicker;
      if (!pick) throw new DOMException('pickWriteFolder', 'NotSupportedError');
      const dir = await cancellable(() => pick.call(window, { mode: 'readwrite', ...(opts?.id && { id: opts.id }) }));
      return dir && writeFolderOf(dir);
    },
    async writeAccess(dir, ask) {
      const h = dir as unknown as WritePermission; // DirRef 在 Web 实现里即目录句柄
      if (!h.queryPermission) return 'granted';
      const now = await h.queryPermission({ mode: 'readwrite' });
      if (now === 'granted' || !ask || !h.requestPermission) return now;
      try {
        return await h.requestPermission({ mode: 'readwrite' });
      } catch {
        return 'prompt'; // 无用户手势时 SecurityError，暂无法弹窗申请
      }
    },
    writeFolderAt: (dir) => writeFolderOf(dir as unknown as FileSystemDirectoryHandle),
  };
  return host;
}

const errName = (e: unknown): string | undefined => (e as { name?: string } | null)?.name;
const gone = (e: unknown): boolean => errName(e) === 'NotFoundError';
// 可写流写入期间处于锁状态，须串行队列化操作；abort 丢弃临时文件，仅本次新建的空目标才删目录项
function writeSink(
  dir: FileSystemDirectoryHandle,
  name: string,
  w: FileSystemWritableFileStream,
  made: boolean,
): WriteSink {
  let chain: Promise<unknown> = Promise.resolve(),
    ended = false,
    end = 0,
    queued = 0;
  const queue = <T>(run: () => Promise<T>): Promise<T> => {
    const p = chain.then(run);
    chain = p.catch(() => {});
    return p;
  };
  return {
    write(chunk) {
      if (ended) return Promise.reject(new DOMException('write after close', 'InvalidStateError'));
      // lib.dom 只收非 SharedArrayBuffer 的 BufferSource，此处均来自文件流或 zipWriter
      queued += chunk.length;
      return queue(async () => {
        await w.write(chunk as Uint8Array<ArrayBuffer>);
        end += chunk.length;
      });
    },
    writeAt(position, data) {
      if (ended) return Promise.reject(new DOMException('write after close', 'InvalidStateError'));
      if (position < 0 || position + data.length > queued)
        return Promise.reject(new RangeError('writeAt past the end'));
      return queue(async () => {
        await w.write({ type: 'write', position, data: data as Uint8Array<ArrayBuffer> });
        await w.seek(end);
      });
    },
    close() {
      if (ended) return Promise.resolve();
      ended = true;
      return queue(() => w.close());
    },
    abort() {
      if (ended) return Promise.resolve();
      ended = true;
      return queue(async () => {
        await w.abort().catch(() => {});
        if (made) await dir.removeEntry(name).catch(() => {});
      });
    },
  };
}
export function writeFolderOf(dir: FileSystemDirectoryHandle): WriteFolder {
  return {
    name: dir.name,
    async has(name) {
      try {
        await dir.getFileHandle(name);
        return true;
      } catch (e) {
        if (errName(e) === 'TypeMismatchError') return true; // 同名的是文件夹
        if (gone(e)) return false;
        throw e;
      }
    },
    async folder(name) {
      return writeFolderOf(await dir.getDirectoryHandle(name, { create: true }));
    },
    async create(name) {
      const made = !(await dir.getFileHandle(name).then(
          () => true,
          (e) => {
            if (gone(e)) return false;
            throw e;
          },
        )),
        file = await dir.getFileHandle(name, { create: true });
      let w: FileSystemWritableFileStream;
      try {
        w = await file.createWritable(); // 不 keepExistingData：从空文件写起，close 时才替换
      } catch (e) {
        if (made) await dir.removeEntry(name).catch(() => {});
        throw e;
      }
      return writeSink(dir, name, w, made);
    },
    async remove(name) {
      try {
        await dir.removeEntry(name, { recursive: true });
      } catch (e) {
        if (!gone(e)) throw e;
      }
    },
    ref: () => dir,
    fileRef: (name) => dir.getFileHandle(name),
  };
}

// Web Locks 回调返回的 Promise 在 release() 调用后才结束，借此手动控制持锁时长
function hold(resolve: (release: () => void) => void): Promise<void> {
  return new Promise<void>((release) => resolve(() => release()));
}
function createLockHost(): LockHost | null {
  const locks = navigator.locks;
  if (!locks) return null;
  return {
    request: (name, opts = {}) =>
      new Promise((resolve, reject) => {
        locks.request(name, { mode: opts.mode, signal: opts.signal }, () => hold(resolve)).catch(reject);
      }),
    tryRequest: (name, opts = {}) =>
      new Promise((resolve, reject) => {
        locks
          .request(name, { mode: opts.mode, ifAvailable: true }, (lock) => {
            if (!lock) {
              resolve(null);
              return;
            }
            return hold(resolve);
          })
          .catch(reject);
      }),
    holders: async (name) => (await locks.query()).held?.filter((l) => l.name === name).length ?? 0,
    waiting: async (name) => (await locks.query()).pending?.filter((l) => l.name === name).length ?? 0,
  };
}
function createChannel(name: string): MessageChannelHost | null {
  if (typeof BroadcastChannel !== 'function') return null;
  const channel = new BroadcastChannel(name);
  return {
    post(message) {
      try {
        channel.postMessage(message);
      } catch (e) {
        console.warn(e);
      }
    },
    onMessage(fn) {
      const on = (e: MessageEvent) => fn(e.data);
      channel.addEventListener('message', on);
      return () => channel.removeEventListener('message', on);
    },
  };
}
const listen = <K extends 'visibilitychange' | 'fullscreenchange'>(type: K, fn: () => void): Unsubscribe => {
  document.addEventListener(type, fn);
  return () => document.removeEventListener(type, fn);
};
const isApp = () => !matchMedia('(display-mode: browser)').matches;
const frameRect = (): FrameRect => ({
  x: window.screenX,
  y: window.screenY,
  width: window.outerWidth,
  height: window.outerHeight,
});
const COPY_OFFSET = 32;

function createWindowHost(): WindowHost {
  return {
    channel: createChannel,
    locks: createLockHost(),
    reload: () => location.reload(),
    isHidden: () => document.hidden,
    onVisibility: (fn) => listen('visibilitychange', () => fn(document.hidden)),
    onPageHide(fn) {
      window.addEventListener('pagehide', fn);
      return () => window.removeEventListener('pagehide', fn);
    },
    get isAppWindow() {
      return isApp();
    },
    frame: {
      can: () => isApp() && !document.fullscreenElement && !maximized(frameRect(), screenArea(globalThis.screen)),
      rect: frameRect,
      apply(r) {
        try {
          window.resizeTo(r.width, r.height);
          window.moveTo(r.x, r.y);
        } catch {
          // 标签页下浏览器禁止调整外框，忽略
        }
      },
      resizeBy: (dw, dh) => window.resizeBy(dw, dh),
    },
    openCopy(opts) {
      const offset = opts?.offset ?? COPY_OFFSET;
      window.open(
        location.href,
        '_blank',
        isApp()
          ? `noopener,popup,width=${innerWidth},height=${innerHeight},left=${window.screenX + offset},top=${window.screenY + offset}`
          : 'noopener',
      );
    },
    fullscreen: {
      active: () => !!document.fullscreenElement,
      toggle: () =>
        document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(),
      onChange: (fn) => listen('fullscreenchange', fn),
    },
  };
}

// lib.dom 未声明 navigator.userAgentData
interface UaNavigator {
  userAgentData?: { platform?: string };
}
const PLATFORMS: Record<string, HostPlatform> = {
  windows: 'windows',
  macos: 'mac',
  linux: 'linux',
  chromeos: 'chromeos',
  'chrome os': 'chromeos',
  android: 'android',
};
export function platformOf(name: string | null | undefined): HostPlatform {
  return PLATFORMS[(name ?? '').trim().toLowerCase()] ?? 'unknown';
}
function createSystemHost(): SystemHost {
  return {
    clipboard: { writeText: (text) => navigator.clipboard.writeText(text) },
    async quota(): Promise<QuotaInfo | null> {
      if (!navigator.storage?.estimate) return null;
      const { usage, quota } = await navigator.storage.estimate();
      return { usage, quota };
    },
    async persistStorage() {
      const s = navigator.storage;
      if (!s?.persisted) return false;
      if (await s.persisted()) return true;
      return s.persist().catch(() => false);
    },
    languages: () => navigator.languages || [navigator.language],
    browserVersion: () => /(?:Chrome|Firefox|Version)\/(\d+)/.exec(navigator.userAgent)?.[1] || null,
    // 不从 userAgent 猜平台
    platform: () => platformOf((navigator as Navigator & UaNavigator).userAgentData?.platform),
  };
}

// 首次订阅或检查时才注册 sw.js；开发服不注册（vite.config.ts 会注销旧注册）
function createUpdateHost(): UpdateHost {
  const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  const readyFns = new Set<(apply: () => void) => void>(),
    offlineFns = new Set<() => void>();
  let reg: ServiceWorkerRegistration | undefined,
    started = false,
    ready = false,
    reloading = false,
    controlled = false;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  };
  const apply = () => {
    const w = reg?.waiting;
    if (w) w.postMessage('skipWaiting');
    else reload();
  };
  const show = () => {
    if (!sw?.controller) return; // 首次安装尚未被接管时不提示更新
    ready = true;
    for (const fn of [...readyFns]) fn(apply);
  };
  const track = (w: ServiceWorker | null) =>
    w?.addEventListener('statechange', () => {
      if (w.state === 'installed') show();
    });
  const check = async () => {
    await reg?.update().catch(() => {});
  };
  function start() {
    if (started || !sw || import.meta.env.DEV) return;
    started = true;
    controlled = !!sw.controller; // 仅原本已被接管的页面才在 controllerchange 时重载
    sw.addEventListener('controllerchange', () => {
      if (controlled) reload();
    });
    sw.register('./sw.js', { updateViaCache: 'none' })
      .then((r) => {
        reg = r;
        if (r.waiting) show();
        track(r.installing);
        r.addEventListener('updatefound', () => track(r.installing));
        if (r.active) void check();
      })
      .catch(() => {});
    sw.ready.then(() => {
      for (const fn of [...offlineFns]) fn();
    });
  }
  return {
    onUpdateReady(fn) {
      start();
      readyFns.add(fn);
      if (ready) fn(apply);
      return () => void readyFns.delete(fn);
    },
    check() {
      start();
      return check();
    },
    onOfflineReady(fn) {
      start();
      offlineFns.add(fn);
      return () => void offlineFns.delete(fn);
    },
  };
}

export function createWebHost(meta?: MetaStore): PlatformHost {
  return {
    kind: 'web',
    files: createFileHost(),
    data: createDataDir({ meta, channel: () => createChannel('mv-datadir') }),
    windows: createWindowHost(),
    system: createSystemHost(),
    updater: createUpdateHost(),
  };
}
