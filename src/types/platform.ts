import type { DirRef, FileRef } from './model.ts';
import type { RefPermission } from './provider.ts';
import type { Unsubscribe } from './storage.ts';

/** 有句柄可持久化入库，File 仅本次会话有效。 */
export type Picked = { handles: Array<DirRef | FileRef> } | { files: File[] };
export interface FileTypeFilter {
  description: string;
  accept: Record<string, string[]>;
}
export interface PickOptions {
  /** 选择器记住上次位置用的 id。 */
  id?: string;
  mode?: 'read';
}

export interface SaveTarget {
  write(blob: Blob): Promise<void>;
}

export interface FileHost {
  readonly canPickHandles: boolean;
  /** 与 canPickHandles 独立判定，因为目录与文件选择器可各自缺失。 */
  readonly canPickFiles: boolean;
  pickFolder(opts?: PickOptions): Promise<Picked | null>;
  pickFiles(opts: { multiple?: boolean; types?: FileTypeFilter[] }): Promise<Picked | null>;
  /** 必须在 drop 事件的同步阶段调用（异步后 dataTransfer 即失效），结果异步（getAsFileSystemHandle 返回 Promise）。 */
  entriesOf(data: DataTransfer): Promise<Picked>;
  /** 必须在生成大文件前先弹保存框取得目标，晚弹会失去用户手势；无 showSaveFilePicker 时回退为下载。 */
  beginSave(suggestedName: string, types?: FileTypeFilter[]): Promise<SaveTarget | null>;
  saveFile(blob: Blob, suggestedName: string, types?: FileTypeFilter[]): Promise<boolean>;
  openFile(types?: FileTypeFilter[]): Promise<File | null>;
  /** 需在用户手势内调用；不支持时抛 NotSupportedError。 */
  pickWriteFolder(opts?: { id?: string }): Promise<WriteFolder | null>;
  /** ask 为 true 需用户手势，无手势申请失败时返回 'prompt'；无权限概念的引用恒为 'granted'。 */
  writeAccess(dir: DirRef, ask: boolean): Promise<RefPermission>;
  /** 不申请权限，写入前须先经 writeAccess 确认。 */
  writeFolderAt(dir: DirRef): WriteFolder;
}

/** 名字合法性须由调用方先经 core/filename.ts 处理；系统仍拒绝时按 windows 规则改写后重试。 */
export interface WriteFolder {
  readonly name: string;
  has(name: string): Promise<boolean>;
  folder(name: string): Promise<WriteFolder>;
  /** close() 之前目标文件不出现，中断不留半截文件（不 keepExistingData）。 */
  create(name: string): Promise<WriteSink>;
  /** 递归删除，仅用于清理本次导出自己建的残余。 */
  remove(name: string): Promise<void>;
  ref?(): DirRef;
  fileRef?(name: string): Promise<FileRef>;
}
/** close() 提交，abort() 放弃不留文件；close / abort 后任何调用均无效。 */
export interface WriteSink {
  write(chunk: Uint8Array): Promise<void>;
  /** 改写已写段 [position, ...) 且不越过末尾（pack/zipwrite.ts 用于回填本地头 CRC）；之后 write 仍接在末尾。 */
  writeAt?(position: number, data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export interface FrameRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface LockHost {
  request(name: string, opts?: { mode?: 'exclusive' | 'shared'; signal?: AbortSignal }): Promise<() => void>;
  holders(name: string): Promise<number>;
  /** 仅立即可得时取锁（ifAvailable），取不到返回 null。 */
  tryRequest(name: string, opts?: { mode?: 'exclusive' | 'shared' }): Promise<(() => void) | null>;
  /** 正在排队等此锁的数量（Web Locks query().pending），用于判断是否让出锁。 */
  waiting(name: string): Promise<number>;
}
/** post 不抛错；不支持跨窗口通道时 channel 返回 null。 */
export interface MessageChannelHost {
  post(message: unknown): void;
  onMessage(fn: (message: unknown) => void): Unsubscribe;
}
export interface WindowHost {
  channel(name: string): MessageChannelHost | null;
  readonly locks: LockHost | null;
  reload(): void;
  isHidden(): boolean;
  onVisibility(fn: (hidden: boolean) => void): Unsubscribe;
  onPageHide(fn: () => void): Unsubscribe;
  readonly isAppWindow: boolean;
  /** can() 为假时（如浏览器标签页）apply 无效。 */
  frame: { can(): boolean; rect(): FrameRect; apply(rect: FrameRect): void; resizeBy(dw: number, dh: number): void };
  /** 调用前须由调用方 flush 阅读位置与偏好。 */
  openCopy(opts?: { offset?: number }): void;
  fullscreen: { active(): boolean; toggle(): Promise<void>; onChange(fn: () => void): Unsubscribe };
}

export type HostPlatform = 'windows' | 'mac' | 'linux' | 'chromeos' | 'android' | 'unknown';

export interface QuotaInfo {
  usage?: number;
  quota?: number;
}
export interface SystemHost {
  clipboard: { writeText(text: string): Promise<void> };
  quota(): Promise<QuotaInfo | null>;
  persistStorage(): Promise<boolean>;
  languages(): readonly string[];
  browserVersion(): string | null;
  /** Web 仅取 navigator.userAgentData?.platform，取不到为 'unknown'，不从 userAgent 猜。 */
  platform(): HostPlatform;
}

export interface UpdateHost {
  onUpdateReady(fn: (apply: () => void) => void): Unsubscribe;
  check(): Promise<void>;
  onOfflineReady(fn: () => void): Unsubscribe;
}

/**
 * 'opfs' 默认浏览器存储；'granted' 所选文件夹可用；'prompt' 需用户手势恢复授权；'none' 无 OPFS 且未选文件夹。
 */
export type DataDirState = 'none' | 'granted' | 'prompt' | 'opfs';
export interface DataDirHost {
  /** 不碰磁盘，限时。 */
  state(): Promise<DataDirState>;
  /** 需用户手势；在所选位置下建 HiBako/ 与 hibako.json（若本身即数据文件夹则直接复用）。 */
  choose(): Promise<boolean>;
  /** 需用户手势。 */
  restore(): Promise<boolean>;
  canChoose(): boolean;
  /** 回到 OPFS 时仅删所选位置下的 cache/，备份等用户数据留在原处。 */
  reset(): Promise<void>;
  label(): string | null;
  /** 返回的 DirRef 仅由 platform/ 实现转回目录句柄使用。 */
  dir(path: readonly string[]): Promise<DirRef | null>;
  backups(): Promise<BackupFolder | null>;
  /** 图可能上千张：按文件名 read / write / remove，禁止调用 list（会逐个 stat）。 */
  images(): Promise<BackupFolder | null>;
  onChange(fn: () => void): Unsubscribe;
}
export interface BackupFolder {
  list(): Promise<Array<{ name: string; size: number; modified: number }>>;
  read(name: string): Promise<File | null>;
  /** 写完才替换，中断不留半截。 */
  write(name: string, data: Blob): Promise<void>;
  remove(name: string): Promise<void>;
}

export interface PlatformHost {
  readonly kind: 'web' | 'tauri';
  readonly files: FileHost;
  readonly data: DataDirHost;
  readonly windows: WindowHost;
  readonly system: SystemHost;
  readonly updater: UpdateHost;
}
