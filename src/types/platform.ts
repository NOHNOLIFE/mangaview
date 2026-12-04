// 宿主能力的契约：PlatformHost。把与运行环境强相关的浏览器 API 收口，由启动入口注入（Web：platform/web/webHost.ts；以后 Tauri 另给一份）。只放类型，零运行时代码。
// 业务代码经 ctx.host（core/windows.ts、media/deck.ts、reader/{toolbar,update,shell}.ts、media/fullscreen.ts、shelf/{pick,restore,addlist,drop,shelf}.ts、panels/backup.ts 等）使用，
// 不再直接调用浏览器 API；Web 实现把原来散在各处的代码原样收到 platform/web/webHost.ts（行为等价，不增加读盘）。
// 导出书籍的写出（FileHost.pickWriteFolder → WriteFolder / WriteSink）、随书存档对已保存的文件夹的读写（FileHost.writeAccess / writeFolderAt）
// 与导出名按哪个系统的规则判定（SystemHost.platform）也在这里。
// 本文件范围保守：只收「宿主」能力；文件读写在 provider.ts，持久化在 storage.ts，偏好与事件在 prefs.ts / events.ts。DOM 事件（pointer、键盘、drop 的坐标等）不在这里。
// 低频能力（显示模式探测、reduced-motion）没有列入，需要时再补。
import type { DirRef, FileRef } from './model.ts';
import type { RefPermission } from './provider.ts';
import type { Unsubscribe } from './storage.ts';

/** 选择器的结果：有句柄的（可持久化，存进书目）或只有本次会话的 File（<input> 回退，不入库，见 core/live.ts）。 */
export type Picked = { handles: Array<DirRef | FileRef> } | { files: File[] };
export interface FileTypeFilter {
  description: string;
  /** MIME → 扩展名列表，同 showOpenFilePicker 的 types[].accept。 */
  accept: Record<string, string[]>;
}
export interface PickOptions {
  /** 选择器记住上次位置用的 id（现状 restore 用 'mv-restore'）。 */
  id?: string;
  /** 现状全部为 'read'：不申请写权限。 */
  mode?: 'read';
}

/** beginSave 的结果：写入已选好的目标（句柄或下载）。 */
export interface SaveTarget {
  write(blob: Blob): Promise<void>;
}

export interface FileHost {
  /** 能返回可持久化句柄的选择器是否可用（showDirectoryPicker）；否则回退到 <input webkitdirectory>，只有会话内的 File。 */
  readonly canPickHandles: boolean;
  /** 补全：能返回可持久化文件句柄的选择器是否可用（showOpenFilePicker）；与 canPickHandles 分开，因为两个选择器可以各自缺失（shelf/pick.ts 按种类选回退）。 */
  readonly canPickFiles: boolean;
  /** 选文件夹。用户取消为 null。 */
  pickFolder(opts?: PickOptions): Promise<Picked | null>;
  /** 选零散文件（现状 types: 媒体与旁挂文件）。 */
  pickFiles(opts: { multiple?: boolean; types?: FileTypeFilter[] }): Promise<Picked | null>;
  /** 拖放：取出一次 drop 里的项（句柄或 File[]）；必须在 drop 事件的同步阶段调用（之后 dataTransfer 就不可用了），结果异步（现状 shelf/addlist.ts itemsOfDrop，getAsFileSystemHandle 返回 Promise；已由同步改为 Promise<Picked>）。 */
  entriesOf(data: DataTransfer): Promise<Picked>;
  /**
   * 补全：先弹保存框、取得写入目标（生成文件可能较慢，晚弹会失去用户手势，现状 panels/backup.ts exportData 的顺序）；
   * 没有 showSaveFilePicker 时目标的 write 触发下载。用户取消为 null。
   */
  beginSave(suggestedName: string, types?: FileTypeFilter[]): Promise<SaveTarget | null>;
  /** 保存备份：beginSave + write。返回 false 表示用户取消。 */
  saveFile(blob: Blob, suggestedName: string, types?: FileTypeFilter[]): Promise<boolean>;
  /** 选一个单独的文件（备份导入）。用户取消为 null。 */
  openFile(types?: FileTypeFilter[]): Promise<File | null>;
  /**
   * 导出书籍：选一个目标文件夹并申请读写权限（Web：showDirectoryPicker({ mode: 'readwrite', id })）。要在用户手势里调用；用户取消为 null。
   * id 同 PickOptions.id（选择器记住上次位置）。不支持时抛 NotSupportedError。
   */
  pickWriteFolder(opts?: { id?: string }): Promise<WriteFolder | null>;
  /**
   * 随书存档（shelf/bookhib.ts）：已保存的文件夹引用的读写权限。ask 为 false 只查询（不碰磁盘）；为 true 时申请（要在用户手势里，
   * 没有手势、申请不了时为 'prompt'）。没有权限概念的引用为 'granted'。
   */
  writeAccess(dir: DirRef, ask: boolean): Promise<RefPermission>;
  /** 随书存档：已保存的文件夹引用 → WriteFolder（不申请权限，写之前先经 writeAccess 确认）。 */
  writeFolderAt(dir: DirRef): WriteFolder;
}

/**
 * 可写的文件夹（导出书籍用，pickWriteFolder 的结果与它的子文件夹）。名字按原样使用：合法性由调用方先经 core/filename.ts 处理；
 * 系统仍拒绝的名字抛错（name 多为 TypeError / NotAllowedError，调用方按 windows 规则改写后重试一次）。
 */
export interface WriteFolder {
  readonly name: string;
  /** 这一层里是否已有这个名字（文件或文件夹）：导出前判断重名。 */
  has(name: string): Promise<boolean>;
  /** 新建子文件夹并返回（已存在时打开同一个；调用方先用 has + uniqueName 避开重名）。 */
  folder(name: string): Promise<WriteFolder>;
  /** 新建文件，返回写入口：close() 之前目标文件不出现或不完整也不留（Web：createWritable，不 keepExistingData）。 */
  create(name: string): Promise<WriteSink>;
  /** 删掉这一层里的一项（文件夹递归）：只用于清理本次导出自己建的东西。 */
  remove(name: string): Promise<void>;
  /** （可选）这个文件夹的持久句柄（Web：FileSystemDirectoryHandle）：启用新文件包时作为书的源目录句柄。 */
  ref?(): DirRef;
  /** （可选）这一层里一个已写好的文件的持久句柄：启用新文件包时作为压缩包书的包句柄。 */
  fileRef?(name: string): Promise<FileRef>;
}
/** 一个正在写的文件：顺序写入，close() 提交，abort() 放弃（不留文件）。close / abort 之后再调用任何方法都无效。 */
export interface WriteSink {
  write(chunk: Uint8Array): Promise<void>;
  /**
   * （可选）改写已写过的一段：position 为文件内的字节位置，data 不越过已写的末尾；之后的 write 仍接在末尾。
   * pack/zipwrite.ts 用它回填本地头的 CRC（没有时退回数据描述符写法）。Web：可写流的 write({ type: 'write', position, data }) 后 seek 回末尾。
   */
  writeAt?(position: number, data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/** 应用窗口的外框（屏幕坐标，CSS 像素）。 */
export interface FrameRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface LockHost {
  /** 排队取得一个独占 / 共享锁，返回释放函数；signal 中止排队（现状 windows.ts 的磁盘锁、deck.ts 的窗口锁）。 */
  request(name: string, opts?: { mode?: 'exclusive' | 'shared'; signal?: AbortSignal }): Promise<() => void>;
  /** 当前持有这个锁的数量（deck.ts 判断本窗口是不是应用里第一个窗口）。 */
  holders(name: string): Promise<number>;
  /** 补全：只在立即可得时取锁（Web Locks 的 ifAvailable），取不到为 null（windows.ts 启动时先试一次）。 */
  tryRequest(name: string, opts?: { mode?: 'exclusive' | 'shared' }): Promise<(() => void) | null>;
  /** 补全：正在排队等这个锁的数量（Web Locks 的 query().pending；windows.ts 判断是否有可见窗口在等，要不要交出锁）。 */
  waiting(name: string): Promise<number>;
}
/** 窗口之间的消息通道（Web：BroadcastChannel）。post 不抛错；没有该能力时 channel 为 null。 */
export interface MessageChannelHost {
  post(message: unknown): void;
  onMessage(fn: (message: unknown) => void): Unsubscribe;
}
export interface WindowHost {
  /** 跨窗口通道，按名字取（现状只有 'mangaview'）；不支持时为 null（当作只有本窗口）。 */
  channel(name: string): MessageChannelHost | null;
  /** 跨窗口锁（Web Locks）；不支持时为 null。 */
  readonly locks: LockHost | null;
  /** 重新载入本窗口（调用前由 windows.ts 经 StorageAdapter.session 记下原因）。 */
  reload(): void;
  /** 当前窗口是否在后台（document.hidden）与变化通知。 */
  isHidden(): boolean;
  onVisibility(fn: (hidden: boolean) => void): Unsubscribe;
  /** 页面即将卸载 / 隐藏（pagehide）：保存阅读位置、播放位置等。 */
  onPageHide(fn: () => void): Unsubscribe;
  /** 是作为独立应用窗口运行，还是浏览器标签页（决定能否改外框、窗口副本的开法）。 */
  readonly isAppWindow: boolean;
  /** 应用窗口的外框（播放器模式据此切换窗口大小，现状 media/deck.ts realFrame）：can() 为假时 apply 无效。 */
  frame: { can(): boolean; rect(): FrameRect; apply(rect: FrameRect): void; resizeBy(dw: number, dh: number): void };
  /** 窗口副本：新开一个同样的应用窗口（应用窗口里为 popup，大小同当前窗口、位置偏移；标签页里开新标签页）。调用前由调用方 flush 阅读位置与偏好。 */
  openCopy(opts?: { offset?: number }): void;
  /** 整个文档的全屏。 */
  fullscreen: { active(): boolean; toggle(): Promise<void>; onChange(fn: () => void): Unsubscribe };
}

/** 当前系统（导出名的合法性规则按它选，core/filename.ts rulesFor）：判定不了为 'unknown'。 */
export type HostPlatform = 'windows' | 'mac' | 'linux' | 'chromeos' | 'android' | 'unknown';

export interface QuotaInfo {
  usage?: number;
  quota?: number;
}
export interface SystemHost {
  clipboard: { writeText(text: string): Promise<void> };
  /** 存储用量（navigator.storage.estimate）；不支持为 null。 */
  quota(): Promise<QuotaInfo | null>;
  /** 申请持久化存储；返回是否已持久。 */
  persistStorage(): Promise<boolean>;
  /** 浏览器语言偏好（navigator.languages），界面语言未固定时据此检测。 */
  languages(): readonly string[];
  /** 浏览器主版本号（现状 reader/shell.ts 解析 userAgent，说明句柄失效是哪次更新之后的事）。 */
  browserVersion(): string | null;
  /** 当前系统（Web：navigator.userAgentData?.platform，取不到为 'unknown'，不从 userAgent 猜）。 */
  platform(): HostPlatform;
}

/** 应用更新（Web：Service Worker 的等待 / 接管；Tauri：Updater）。 */
export interface UpdateHost {
  /** 新版本已就绪：apply() 让它接管（Web：对等待中的 worker postMessage('skipWaiting')）。 */
  onUpdateReady(fn: (apply: () => void) => void): Unsubscribe;
  /** 检查更新（回到前台时按最短间隔调用）。 */
  check(): Promise<void>;
  /** 已可离线使用。 */
  onOfflineReady(fn: () => void): Unsubscribe;
}

/**
 * 存储位置（代码里叫数据文件夹 data dir）：放自动备份、解压缓存等的位置（布局见 {HiBako_H}/pwa/docs/guide/engineering/data.md「存储位置」）。默认是浏览器存储（OPFS），用户可另选文件夹。
 * 状态：'opfs' 浏览器存储（默认）；'granted' 所选文件夹可用；'prompt' 已选文件夹、本次会话要用户点一下恢复授权；'none' 没选文件夹且浏览器没有 OPFS（不可用）。
 */
export type DataDirState = 'none' | 'granted' | 'prompt' | 'opfs';
export interface DataDirHost {
  /** 当前状态（不碰磁盘，限时）。 */
  state(): Promise<DataDirState>;
  /** 弹出文件夹选择框（要用户手势），在所选位置下建 HiBako/ 与 hibako.json（所选的本身就是 HiBako 数据文件夹则直接用）；取消为 false。 */
  choose(): Promise<boolean>;
  /** 恢复授权（要用户手势）。 */
  restore(): Promise<boolean>;
  /** 能否让用户选文件夹（有 showDirectoryPicker）；不能时只用浏览器存储，界面不显示「选择 / 更换」。 */
  canChoose(): boolean;
  /** 不再使用所选文件夹，回到默认的浏览器存储：删掉它的 cache/，备份等用户数据留在原处。 */
  reset(): Promise<void>;
  /** 显示用的位置名（所选文件夹名；浏览器存储与不可用为 null）。 */
  label(): string | null;
  /** 某个功能独占的子目录（如 ['cache', 'pack']），没有则创建；不可用时为 null。返回的引用只由 platform/ 的实现转回目录句柄使用。 */
  dir(path: readonly string[]): Promise<DirRef | null>;
  /** 自动备份所在的 backups/auto/（没有则创建）；不可用时为 null。 */
  backups(): Promise<BackupFolder | null>;
  /**
   * 自动备份的图所在的 backups/images/（没有则创建）：按内容摘要命名的记忆图与索引 index.json（core/autobackup.ts）；不可用时为 null。
   * 图可能上千张：按名字 read / write / remove，不调用 list（它逐个取文件信息）。
   */
  images(): Promise<BackupFolder | null>;
  /** 状态或位置变化（本窗口或别的窗口改了）。 */
  onChange(fn: () => void): Unsubscribe;
}
/** 存储位置里的一个备份文件夹（只有一层文件，按文件名读写）。 */
export interface BackupFolder {
  /** 文件名、大小与修改时间（毫秒）。 */
  list(): Promise<Array<{ name: string; size: number; modified: number }>>;
  /** 没有这个文件为 null。 */
  read(name: string): Promise<File | null>;
  /** 写完才替换（中断不留半截）。 */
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
