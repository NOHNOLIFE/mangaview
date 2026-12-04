// PlatformHost 的 Web 实现：文件选择、窗口与跨窗口通道 / 锁、系统能力（含当前系统 platform()）、版本更新。接口见 types/platform.ts。
// 导出书籍的写出：pickWriteFolder（读写权限的文件夹选择框）与 WriteFolder / WriteSink 的 FSA 实现（writeFolderOf，可写流 createWritable）。
// 随书存档：writeAccess（已保存的目录句柄的读写权限：查询 / 申请）与 writeFolderAt（句柄 → WriteFolder）。
// 把原来散在各目录的浏览器 API 调用原样收口；行为与旧调用点一致（选择器参数、取消的处理、下载回退、窗口副本的 window.open 参数等）。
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

// ---- 文件选择 ------------------------------------------------------------------------------------------
// File System Access 的入口不在 TypeScript 自带的 DOM 类型里：在这里声明一次。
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
// 目录句柄的读写权限（lib.dom 里没有 queryPermission / requestPermission）。
interface WritePermission {
  queryPermission?(desc: { mode: 'readwrite' }): Promise<RefPermission>;
  requestPermission?(desc: { mode: 'readwrite' }): Promise<RefPermission>;
}
const fsa = () => window as unknown as FsaWindow; // lib.dom 里没有 File System Access 的 show*Picker，FsaWindow 只声明用到的那几个
const aborted = (e: unknown) => (e as { name?: string } | null)?.name === 'AbortError';
// 用户取消选择器：旧调用点的 try / catch 都按 AbortError 判断。
async function cancellable<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (e) {
    if (aborted(e)) return null;
    throw e;
  }
}
// 选择器的 accept（MIME → 扩展名）转成 <input accept>：扩展名在前，MIME 在后（'.json,application/json'）。
const acceptOf = (types?: FileTypeFilter[]) =>
  (types ?? []).flatMap((x) => [...Object.values(x.accept).flat(), ...Object.keys(x.accept)]).join(',');
// 回退的 <input type=file>：取消（cancel 事件）为 null。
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
// 没有 showSaveFilePicker 时：下载（旧 panels/backup.ts exportData）。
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
    // 句柄要在 drop 事件的同步阶段取出（之后 dataTransfer 就不可用了）；没有 getAsFileSystemHandle 时退回 File。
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
    // 导出书籍的目标文件夹：申请读写权限的选择框（要在用户手势里调用）；取消为 null；没有 showDirectoryPicker 抛 NotSupportedError。
    async pickWriteFolder(opts?: { id?: string }): Promise<WriteFolder | null> {
      const pick = fsa().showDirectoryPicker;
      if (!pick) throw new DOMException('pickWriteFolder', 'NotSupportedError');
      const dir = await cancellable(() => pick.call(window, { mode: 'readwrite', ...(opts?.id && { id: opts.id }) }));
      return dir && writeFolderOf(dir);
    },
    async writeAccess(dir, ask) {
      const h = dir as unknown as WritePermission; // DirRef 在 Web 实现里就是目录句柄
      if (!h.queryPermission) return 'granted';
      const now = await h.queryPermission({ mode: 'readwrite' });
      if (now === 'granted' || !ask || !h.requestPermission) return now;
      try {
        return await h.requestPermission({ mode: 'readwrite' });
      } catch {
        return 'prompt'; // 没有用户手势（SecurityError）等：这次申请不了
      }
    },
    writeFolderAt: (dir) => writeFolderOf(dir as unknown as FileSystemDirectoryHandle),
  };
  return host;
}

// ---- 导出书籍的写出 --------------------------------------------------------------------------------------
// FSA 的写入句柄方法（getFileHandle / getDirectoryHandle 的 create、createWritable、removeEntry）只在这里调用。
const errName = (e: unknown): string | undefined => (e as { name?: string } | null)?.name;
const gone = (e: unknown): boolean => errName(e) === 'NotFoundError';
// 可写文件流：写、回填（writeAt：按位置写后 seek 回末尾）、提交、放弃依次进行（可写流在写入期间是锁住的，abort 要等进行中的写结束）；提交或放弃之后再调用都无效。
// 放弃时可写流的临时文件随之丢弃；目标文件是这次新建的（之前没有）就一并删掉，原有的文件保持原样。
function writeSink(
  dir: FileSystemDirectoryHandle,
  name: string,
  w: FileSystemWritableFileStream,
  made: boolean,
): WriteSink {
  let chain: Promise<unknown> = Promise.resolve(),
    ended = false,
    end = 0, // 已顺序写到的位置：writeAt 之后 seek 回这里
    queued = 0; // 连同排队中的写入算到的末尾：writeAt 的范围按它查
  const queue = <T>(run: () => Promise<T>): Promise<T> => {
    const p = chain.then(run);
    chain = p.catch(() => {});
    return p;
  };
  return {
    write(chunk) {
      if (ended) return Promise.reject(new DOMException('write after close', 'InvalidStateError'));
      // lib.dom 的写入只收 ArrayBuffer 支撑的视图（BufferSource）；导出的块都来自文件流与 zipWriter，不会是 SharedArrayBuffer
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
/** 句柄 → WriteFolder（pickWriteFolder 与子文件夹；测试用 OPFS 的目录句柄直接调用）。名字不合法或被系统拒绝时原样抛出（多为 TypeError / NotAllowedError）。 */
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

// ---- 窗口 ----------------------------------------------------------------------------------------------
// 一个 Web Locks 的授予：callback 返回的 Promise 在释放函数被调用时才结束，所以锁一直持有到那时（或页面关闭）。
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
    // 真正动窗口的几行（旧 media/deck.ts realFrame）：应用窗口里 resizeTo / moveTo 不需要用户手势；浏览器标签页里无效，can() 为假。
    frame: {
      can: () => isApp() && !document.fullscreenElement && !maximized(frameRect(), screenArea(globalThis.screen)),
      rect: frameRect,
      apply(r) {
        try {
          window.resizeTo(r.width, r.height);
          window.moveTo(r.x, r.y);
        } catch {
          // 窗口不允许改（标签页）：保持原样
        }
      },
      resizeBy: (dw, dh) => window.resizeBy(dw, dh),
    },
    // 窗口副本（旧 reader/toolbar.ts cloneWindow）：应用窗口里为 popup，宽高与当前窗口相同、位置向右下偏移；浏览器标签页里开新标签页；都带 noopener。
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

// ---- 系统 ----------------------------------------------------------------------------------------------
// navigator.userAgentData（User-Agent Client Hints）不在 lib.dom 里，只声明用到的 platform。
interface UaNavigator {
  userAgentData?: { platform?: string };
}
// userAgentData.platform → HostPlatform（Chromium 的取值：Windows、macOS、Linux、Chrome OS、Android 等）；取不到或认不出为 'unknown'，不从 userAgent 猜。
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
    // 申请持久存储，避免磁盘紧张时浏览器自动清除书目（不弹窗，由浏览器自行决定；旧 shelf/shelf.ts）。
    async persistStorage() {
      const s = navigator.storage;
      if (!s?.persisted) return false;
      if (await s.persisted()) return true;
      return s.persist().catch(() => false);
    },
    languages: () => navigator.languages || [navigator.language],
    // 句柄失效是哪次浏览器更新之后的事（旧 reader/shell.ts browserVer）。
    browserVersion: () => /(?:Chrome|Firefox|Version)\/(\d+)/.exec(navigator.userAgent)?.[1] || null,
    platform: () => platformOf((navigator as Navigator & UaNavigator).userAgentData?.platform),
  };
}

// ---- 更新（Service Worker，旧 reader/update.ts）---------------------------------------------------------------
// 第一次有人订阅或检查时才注册 sw.js；开发服务器下不注册（vite.config.ts 的插件还会注销旧的注册）。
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
    location.reload(); // 阅读位置在 pagehide 里保存（reader/session.ts）
  };
  // 让等待中的新版本接管（它接管时每个窗口都经 controllerchange 重新载入）；等待中的版本已经接管（其他窗口都关了）：直接重新载入。
  const apply = () => {
    const w = reg?.waiting;
    if (w) w.postMessage('skipWaiting');
    else reload();
  };
  const show = () => {
    if (!sw?.controller) return; // 首次安装（页面还没有被接管）不提示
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
    controlled = !!sw.controller; // 载入时已被旧版本接管：之后换了接管者就是换了版本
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

// meta：数据文件夹句柄所在的 IndexedDB 库（createWebPlatform 传入同一个连接的）；不给时数据文件夹第一次用到才自己打开一个连接。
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
