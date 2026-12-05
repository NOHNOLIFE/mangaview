import type {
  Book,
  DirRef,
  EpochMs,
  FileRef,
  FolderPage,
  LoosePage,
  Page,
  ProviderKind,
  Source,
  SourceLocator,
} from './model.ts';

/** provider 统一抛出的 DOMException 错误名之一，供调用方按 name 分支。 */
export type SourceErrorName =
  | 'NotFoundError'
  | 'NotAllowedError'
  | 'SecurityError'
  | 'NotReadableError'
  | 'TimeoutError'
  | 'EncodingError'
  | 'AbortError'
  | 'NotSupportedError';
export interface SourceError extends Error {
  name: SourceErrorName;
}

export interface ResourceInfo {
  readonly name: string;
  /** `${lastModified}:${size}`，文件变化时使缩略图与 bad / vfail 标记失效。 */
  readonly stamp: string;
  readonly size?: number;
  readonly lastModified?: EpochMs;
  readonly mime?: string;
}
/**
 * 故意只暴露 url() 而不提供读字节方法，防止大音视频被整份读入内存；
 * url() 与 release() 均幂等，首次调用 url() 才创建对象 URL。
 */
export interface MediaResource extends ResourceInfo {
  url(): string;
  release(): void;
  /** 仅压缩包非 'direct' 音视频条目存在，用于展示解压进度与区分包内损坏。 */
  readonly pack?: PackMediaInfo;
}
/**
 * 压缩包边解压边播放条目元信息；openMedia 读不出此类条目时抛出的错误也附带此字段，
 * 以便调用方不将其当作文件丢失或写入 page.bad。
 */
export interface PackMediaInfo {
  readonly size: number;
  /** false 时无法持久化已解切片，往回拖将从头重解。 */
  readonly cache: boolean;
  readonly unsupported?: true;
  /** 前沿解码器已解位置（往回重开时变小）；无需解码时为 0。 */
  unpacked(): number;
  broken(): boolean;
}
export type ImageResource = ImageBlobResource | ImageUrlResource;
/**
 * blob 为未读入内存的磁盘支撑 File；provider 不替消费者读内容或缩图，
 * 需同时显示与制缩图的消费者自行 arrayBuffer() 一次共享同一内存 Blob。
 */
export interface ImageBlobResource extends ResourceInfo {
  readonly kind: 'blob';
  readonly blob: Blob;
}
/** 远端或原生直出地址；消费者见此形态应跳过本地读取与缩图。 */
export interface ImageUrlResource extends ResourceInfo {
  readonly kind: 'url';
  readonly url: string;
  readonly variant: ImageVariant;
  readonly w?: number;
  readonly h?: number;
  revoke?(): void;
}
export type ImageVariant = 'full' | 'thumb';
/** 不直接给 string，由调用方读取原始字节后探测编码（UTF-8 / GBK / Shift_JIS 等）。 */
export interface TextResource extends ResourceInfo {
  bytes(): Promise<ArrayBuffer>;
}
/** 只读开头至多 openHead 的 bytes 字节，不读整份文件。 */
export interface HeadResource extends ResourceInfo {
  readonly size: number;
  bytes(): Promise<ArrayBuffer>;
}
/** stream() 每次调用新开流边读边给，压缩/加密包条目不写解压缓存。 */
export interface RawResource {
  readonly name: string;
  readonly size: number;
  stream(): ReadableStream<Uint8Array>;
  /** 可随机读的磁盘支撑 Blob（本地文件或包内直存切片），供无损剪切只读所需区间。 */
  readonly blob?: Blob;
}
export type SidecarRef = { kind: 'pbf' } | { kind: 'sub'; file: string };
export interface FileStat {
  readonly size: number;
  readonly lastModified: EpochMs;
}
export interface OpenOptions {
  /** Web FSA 读取不支持中止，忽略；供远端等 provider 使用。 */
  signal?: AbortSignal;
  /**
   * 仅在为播放而打开压缩包音视频时写解压缓存；截帧/读时长等预览打开只读已有切片，
   * 大条目未命中直接报错，避免为单帧整条解压。
   */
  play?: boolean;
}
export interface ImageOpenOptions extends OpenOptions {
  variant?: ImageVariant;
}

/** .pbf 未配对时 openText 返回 null，已配对但读不到则抛错；其余抛错见 SourceErrorName。 */
export interface ResourceReader {
  openMedia(book: Book, page: Page, opts?: OpenOptions): Promise<MediaResource>;
  openImage(book: Book, page: Page, opts?: ImageOpenOptions): Promise<ImageResource>;
  openText(book: Book, page: Page, sidecar: SidecarRef, opts?: OpenOptions): Promise<TextResource | null>;
  stat(book: Book, page: Page, opts?: OpenOptions): Promise<FileStat>;
  openHead(book: Book, page: Page, bytes: number, opts?: OpenOptions): Promise<HeadResource>;
  openRaw(book: Book, page: Page, opts?: OpenOptions): Promise<RawResource>;
}

/** 上层统一经此入口读取，不直接解析 virtual page.ref 或会话内 File。 */
export type ResourceResolver = ResourceReader;

export interface SkippedCounter {
  n: number;
  exts: Set<string>;
}
export interface ScanOptions {
  odd?: SkippedCounter | null;
  packIssues?: PackIssue[] | null;
}
export interface PackIssue {
  name: string;
  missing?: string[];
  error?: string;
  big?: number;
  unsupported?: number;
}
export interface ScanSub {
  file: string;
  handle?: FileRef;
  path?: string;
}
/** 文件夹扫描不读盘取文件元数据；file-input 回退页带 lastModified，File 暂存 core/live.ts。 */
export interface ScanGroup {
  title: string | null;
  dir?: DirRef;
  path?: string;
  pages: Array<FolderPage | LoosePage>;
  subs?: ScanSub[];
  locator?: SourceLocator;
  file?: FileRef[];
  encrypted?: true;
}
export type DirListing = DirContent | 'gone' | 'denied';
export interface DirContent {
  names: string[];
  pbf: string[];
  subs: string[];
}

/** scan / listDir 只列目录不打开文件；同一文件夹按文件夹维度记卡住，避免同目录页逐张超时等待。 */
export interface SourceProvider extends ResourceReader {
  readonly kind: ProviderKind;
  scanDir(dir: DirRef, opts?: ScanOptions): AsyncGenerator<ScanGroup>;
  scanEntries(entries: ReadonlyArray<DirRef | FileRef>, opts?: ScanOptions): AsyncGenerator<ScanGroup>;
  scanLoose(entries: ReadonlyArray<DirRef | FileRef>, opts?: ScanOptions): Promise<ScanGroup[]>;
  listDir(dir: DirRef, ask: boolean): Promise<DirListing>;
  /** 并行探测已保存句柄是否卡住或失效（只查权限不读盘）。 */
  probe(dirs: ReadonlyArray<DirRef>, files?: ReadonlyArray<FileRef>): Promise<void>;
  isDead(ref: DirRef | FileRef | undefined): boolean;
  isStuck(ref: DirRef | FileRef | undefined): boolean;
  sameEntry(a: DirRef | FileRef, b: DirRef | FileRef): Promise<boolean>;
  /** 不碰磁盘且限时，卡住返回 null。 */
  queryAccess(ref: DirRef | FileRef): Promise<RefPermission | null>;
  /** 需用户手势，失败按 'denied'。 */
  requestAccess(ref: DirRef | FileRef): Promise<RefPermission>;
  /** 不限时取盘支撑 File 元数据，找不到抛 NotFoundError。 */
  fileIn(dir: DirRef, name: string): Promise<File>;
  fileNames(dir: DirRef): Promise<string[]>;
}

export type RefPermission = 'granted' | 'denied' | 'prompt';
/**
 * 对持久目录 / 文件引用的最小底层驱动；不重试、不缓存、不额外打开文件，限时与错误处理由 core 负责。
 */
export interface FsDriver {
  /** 惰性迭代直接子项，每次 next() 访问一次磁盘。 */
  values(dir: DirRef): AsyncIterableIterator<DirRef | FileRef>;
  child(dir: DirRef, name: string): Promise<FileRef>;
  /** 仅取元数据，内容由消费者按需读取。 */
  getFile(ref: FileRef): Promise<File>;
  /** 无权限概念的引用恒为 'granted'。 */
  queryPermission(ref: DirRef | FileRef): Promise<RefPermission>;
  requestPermission(ref: DirRef | FileRef): Promise<RefPermission>;
  isSameEntry(a: DirRef | FileRef, b: DirRef | FileRef): Promise<boolean>;
  /** 备份导入或结构化克隆丢失方法时为 false。 */
  readable(ref: DirRef | FileRef): boolean;
}

export interface PageLocation {
  book: Book;
  page: Page;
  source?: Source;
}
export type ProviderRegistry = Partial<Record<ProviderKind, SourceProvider>>;
