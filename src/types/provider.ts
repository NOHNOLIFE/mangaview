// 数据源与资源读取的契约：SourceProvider（扫描、列目录、探测、读取）与 ResourceResolver（页 → 媒体 / 图片 / 文本资源）。只放类型，零运行时代码。
// 上层一律经 ctx.resolver 取文件（装配见 core/provider.ts）；core 的扫描（core/scan.ts）、句柄限时与失效探测（core/handles.ts）、字幕与 .pbf（core/sidecars.ts）、
// 会话内的 File（core/live.ts）只通过 FsDriver（platform/web/fsaProvider.ts 的 FSA 句柄实现）碰到真实存储，所以 core 与上层只依赖本文件的接口。
//
// ===== 必须保住的现有行为（实现与评审的检查清单）=====
// 1. 读盘一次、正文与缩略图共享（reader/imagequeue.ts）：
//    - openImage 只做「定位 + 取元数据」：Web 下 getFile() 得到磁盘支撑的 File，不读内容、不复制、不生成缩略图；同一页多次 openImage 得到的 blob 指向同一个文件。
//    - 需要同时显示与生成小图的消费者（正文图，文件 ≤ SHARE_MAX = 48MiB 且小图不在缓存时）自己对 blob 做一次 arrayBuffer() 读进内存，
//      把得到的同一个内存 Blob 同时交给 <img> 的对象 URL 和 ThumbWorker（shrinkOff）；不得由 provider 替它读，也不得各读一次。
//    - 小图（缩略图栏、全屏缩略图）直接把 blob（File）交给 ThumbWorker，由 Worker 自己读取并解码。
//    - 远端 / 压缩包等 provider 可以对 variant: 'thumb' 返回 kind: 'url'（服务端或原生生成的小图），消费者见到 url 就跳过本地缩小与「顺手生成小图」，直接显示。
// 2. 视频 / 音频不整份读入内存：MediaResource 只暴露 url()，没有任何读字节的方法，类型上就读不出整份内容。Web 实现 url() = URL.createObjectURL(File)
//    （Chromium 按字节范围从文件描述符读）；远端 provider 返回带鉴权的 Range URL。取帧（reader/grab.ts、frames.ts、marks/snap.ts、media/peek.ts）、
//    读时长（media/durations.ts）也经 url() 挂到隐藏的 <video> / <audio>，同样不读字节。
// 3. 刷新、扫描不额外打开文件：scan 与 listDir 只列目录；stat 只取元数据（getFile() 不读内容）。读盘类后台任务仍由调用方在每一项前 await ctx.disk.turn()。
// 4. 卡住的句柄不重复等待：限时（core/handles.ts timed）、失效探测（probe）与「卡住一段时间按找不到处理」的策略是 provider 的内部行为，调用方只看到错误。
// 5. 文件夹里的页按文件夹记卡住：同一文件夹的其他页不逐张等待（现状 source() 里 timed(dir ?? handle)）。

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

// ---- 错误 -------------------------------------------------------------------------------------------------
/** 调用方按 error.name 分支（现状是 DOMException 的名字），provider 一律抛出这些名字之一。 */
export type SourceErrorName =
  | 'NotFoundError' // 文件或文件夹找不到 / 引用失效
  | 'NotAllowedError' // 没有权限（需要用户重新授权）
  | 'SecurityError'
  | 'NotReadableError' // 被占用 / 读不出
  | 'TimeoutError' // 限时到了（句柄卡住也按此处理）
  | 'EncodingError' // 媒体 / 图片无法解码（由消费者抛）
  | 'AbortError'
  | 'NotSupportedError'; // 这个数据源（还）不支持这项能力（如尚未实现 openRaw）
export interface SourceError extends Error {
  name: SourceErrorName;
}

// ---- 资源 -------------------------------------------------------------------------------------------------
/** 读取一个资源时的公共信息（不读内容即可得到）。 */
export interface ResourceInfo {
  readonly name: string;
  /** `${lastModified}:${size}`（原 reader/thumbs.ts fileStamp，已并入 core/resource.ts stampOf）：文件变了即不同，缩略图、播放失败记号（page.bad / vfail）据此作废。 */
  readonly stamp: string;
  readonly size?: number;
  readonly lastModified?: EpochMs;
  readonly mime?: string;
}
/**
 * 可播放的媒体资源。只有 url：不提供读字节的方法（见文件头第 2 条）。
 * url() 幂等，第一次调用才创建（Web：对象 URL，不读盘）；release() 幂等，撤销 url（没创建过也安全）。
 * 调用方的顺序：先看 stamp（如 page.bad === stamp 则不必创建 url），再 url()，卸载时 release()。
 */
export interface MediaResource extends ResourceInfo {
  url(): string;
  release(): void;
  /** 压缩包里要解压才能读、经流式地址播放的音视频才有（direct 的没有）：见 PackMediaInfo。 */
  readonly pack?: PackMediaInfo;
}
/**
 * 压缩包里要解压才能读的音视频（压缩过或加密，PackAccess 不是 'direct'；边解压边播放）：播放器据此在画面上显示解压进度、按进展（而不是固定时限）判断失败、
 * 失败时说明原因与办法（先解压再添加；解压缓存不可用时说明并给「存储与备份」）。openMedia 对压缩包里的条目读不出时（不支持的压缩方法、解压出错、
 * 没有流式地址等，包文件本身读得到），抛出的错误上也带着 pack 字段（同形状）：这类失败不当作文件找不到（不弹 #access）、不记 page.bad。
 */
export interface PackMediaInfo {
  /** 条目解压后的大小（字节）。 */
  readonly size: number;
  /** 解压缓存现在可用（不可用时解出的切片存不下来，往回拖要从头重新解压）。 */
  readonly cache: boolean;
  /** 用了不支持的压缩方法：播放不了，只能先解压再添加。 */
  readonly unsupported?: true;
  /** 前沿解码器已解到的位置（字节，往回从头重开时变小）；用不着解码（已缓存的切片、seekable）时为 0。 */
  unpacked(): number;
  /** 解码器报错了（数据坏了等）：再等也不会有进展。 */
  broken(): boolean;
}
/** 图片资源（见文件头第 1 条）。 */
export type ImageResource = ImageBlobResource | ImageUrlResource;
/** 本地文件：blob 是尚未读入内存的、磁盘支撑的 Blob（Web 下就是 File），size、type 可直接用。 */
export interface ImageBlobResource extends ResourceInfo {
  readonly kind: 'blob';
  readonly blob: Blob;
}
/** 可直接显示的地址（远端或原生生成的小图 / 原图）：消费者不再读字节、不再本地缩小。revoke 只在 blob: URL 时有。w / h 为已知的像素尺寸。 */
export interface ImageUrlResource extends ResourceInfo {
  readonly kind: 'url';
  readonly url: string;
  readonly variant: ImageVariant;
  readonly w?: number;
  readonly h?: number;
  revoke?(): void;
}
/** 'full'：正文显示用的原图；'thumb'：缩略图栏 / 全屏缩略图用的小图（Web 下仍返回原文件的 blob，由 ThumbWorker 缩小）。 */
export type ImageVariant = 'full' | 'thumb';
/**
 * 旁挂文本（字幕、.pbf）：需要原始字节，因为编码要探测（core/subtitles.ts decodeSubs 与 marks/pbf.ts decodePbf 用 TextDecoder 试 UTF-8 / GBK / Shift_JIS …）。
 * 所以这里不直接给 string：bytes() 读一次内容（调用方自己限时，现状 withTimeout(arrayBuffer(), 20000)），stamp / size / lastModified 不读内容即可比较（有变化才读）。
 */
export interface TextResource extends ResourceInfo {
  bytes(): Promise<ArrayBuffer>;
}
/**
 * （补全）文件头部（封面指纹 core/match.ts digest 用，首个文件不论类型）：size 不读内容即可得到；bytes() 只读开头至多 openHead 的 bytes 字节
 * （Web：file.slice(0, n).arrayBuffer()，不读整份；远端 provider 用 Range 请求）。
 */
export interface HeadResource extends ResourceInfo {
  readonly size: number;
  bytes(): Promise<ArrayBuffer>;
}
/**
 * 页文件的原始字节（导出书籍用，ResourceReader.openRaw）：name 为原文件名，size 为字节数（压缩包条目为解压后的大小）。
 * stream() 每次调用新开一条流、边读边给，不把整份读进内存；压缩包里压缩或加密的条目边解压边给（不经解压缓存、不写切片）。
 */
export interface RawResource {
  readonly name: string;
  readonly size: number;
  stream(): ReadableStream<Uint8Array>;
  /** （可选）能按位置随机读时的原文件（尚未读入内存的磁盘支撑 Blob：本地 File、压缩包里只存储的条目的切片）：无损剪切（media/slice.ts）只读要的部分。 */
  readonly blob?: Blob;
}
/** 页上配对的旁挂文件：.pbf（PotPlayer 书签）或某个字幕文件名（page.subs[].file / subsOf(page)）。 */
export type SidecarRef = { kind: 'pbf' } | { kind: 'sub'; file: string };
export interface FileStat {
  readonly size: number;
  readonly lastModified: EpochMs;
}
export interface OpenOptions {
  /** 中止（Web 的 FSA 读取不支持中止，忽略；远端 provider 用）。 */
  signal?: AbortSignal;
  /**
   * openMedia 用：为播放而打开（media/player.ts 挂源）。压缩包里要解压的音视频只在播放时才把解出的切片写进解压缓存；
   * 不为播放而打开的（截帧、读时长、进度条预览、书签截图）只读已有的切片，条目大于 'pack' 数据源的 PACK_LIMITS.peek 时直接按读不出处理，不新开解码器、不为一张画面整条解压。
   */
  play?: boolean;
}
export interface ImageOpenOptions extends OpenOptions {
  /** 默认 'full'。 */
  variant?: ImageVariant;
}

/**
 * 读取的四个入口（ResourceResolver 与每个 SourceProvider 共用同一组签名）。
 * - openMedia：视频 / 音频页 → MediaResource（对象 URL 流式播放）。
 * - openImage：图片页 → ImageResource。
 * - openText：旁挂文件 → TextResource；.pbf 没有配对时为 null（现状 pbfFile 返回 null），配上了却读不到则抛错；字幕读不到抛 NotFoundError。
 * - stat：只取 size / lastModified（读取缺失的修改时间、恢复时核对大小）；不读内容。
 * - openHead：只读文件开头的至多 bytes 字节（封面指纹，不论文件类型：图片、视频、音频都可以），不读整份。
 * - openRaw：页文件的原始字节（见 RawResource），只给导出书籍用；加密的压缩包条目要先解锁，未解锁抛 PasswordError。
 * 抛错见 SourceErrorName。
 */
export interface ResourceReader {
  openMedia(book: Book, page: Page, opts?: OpenOptions): Promise<MediaResource>;
  openImage(book: Book, page: Page, opts?: ImageOpenOptions): Promise<ImageResource>;
  openText(book: Book, page: Page, sidecar: SidecarRef, opts?: OpenOptions): Promise<TextResource | null>;
  stat(book: Book, page: Page, opts?: OpenOptions): Promise<FileStat>;
  /** （补全）文件头部：见 HeadResource。 */
  openHead(book: Book, page: Page, bytes: number, opts?: OpenOptions): Promise<HeadResource>;
  /** （导出）页文件的原始字节：见 RawResource。 */
  openRaw(book: Book, page: Page, opts?: OpenOptions): Promise<RawResource>;
}

/**
 * 上层唯一的读取入口（core/sources.ts 的 source 只是它在 core 内部的底层）：
 * 1. 虚拟页（page.ref）转到原书的原页（core/virtual.ts origin；原页找不到抛 NotFoundError），上层不自己解析 ref；
 * 2. 本次会话持有的 File（core/live.ts：文件选择器回退、没有句柄）优先；
 * 3. 其余按 source.locator?.provider ?? 'fsa' 交给对应的 SourceProvider。
 */
export type ResourceResolver = ResourceReader;

// ---- 扫描与列目录 -------------------------------------------------------------------------------------------
/** 导入时不能播放的媒体（按扩展名）的计数器；省略则不计（core/scan.ts skipped()）。 */
export interface SkippedCounter {
  n: number;
  exts: Set<string>;
}
export interface ScanOptions {
  odd?: SkippedCounter | null;
  /** 压缩包（provider 'pack'）读不了的：缺卷、格式坏了等；省略则不记。导入结果里提示。 */
  packIssues?: PackIssue[] | null;
}
/**
 * 导入压缩包时要告诉用户的情况：name 为包名（分卷为 X.zip）。
 * 跳过的包：missing 为缺的卷（文件名），error 为其余错误的 name（如 NotReadableError、NotFoundError）；
 * 导入了但要提醒的：big 为压缩存储（不是 direct）又大于 5GB（'pack' 数据源的 PACK_LIMITS.bigMedia）的视频个数（播放会很卡）；
 * unsupported 为用了不支持的压缩方法的音视频个数（播放不了，要先解压再添加）。
 */
export interface PackIssue {
  name: string;
  missing?: string[];
  error?: string;
  big?: number;
  unsupported?: number;
}
/** 导入时没配上同一批媒体的字幕（并入散图图集时再与图集里已有的媒体配对）。 */
export interface ScanSub {
  file: string;
  handle?: FileRef;
  /** 来自文件夹时的相对目录。 */
  path?: string;
}
/**
 * 扫描 / 拖入产出的一组文件（还不是书）：title 为 null 的是散图（归入散图图集）。
 * 文件夹组的页只有 { name, pbf?, subs? }（不读盘取元数据）；文件选择器回退的页另带 lastModified，File 记在 core/live.ts。
 */
export interface ScanGroup {
  title: string | null;
  /** 文件夹句柄（回退时没有）。 */
  dir?: DirRef;
  /** 相对所选根目录的路径。 */
  path?: string;
  pages: Array<FolderPage | LoosePage>;
  subs?: ScanSub[];
  /** 压缩包里的源（provider 'pack'，此时没有 dir）：建源时写入 Source.locator（{ provider: 'pack', uri: 包内目录前缀, fingerprint: 包指纹 }）。 */
  locator?: SourceLocator;
  /** 压缩包里的源：包文件的句柄（按卷序），建源时写入 Source.file。 */
  file?: FileRef[];
  /** 压缩包里有加密条目：导入时不问密码，书显示锁，打开时才问。 */
  encrypted?: true;
}
/**
 * 刷新时列目录的结果：names 为内容文件名；pbf、subs 为同目录的 .pbf 与字幕文件名；'gone'：找不到 / 句柄卡住 / 没有内容；'denied'：没有权限。
 * pbf、subs 是显式字段（core/rebind.ts applyNames 接收它）。
 */
export type DirListing = DirContent | 'gone' | 'denied';
/** （补全）列目录得到的内容：names 为内容文件名，pbf、subs 为同目录的 .pbf 与字幕文件名（已是显式字段，不再挂在数组上）。 */
export interface DirContent {
  names: string[];
  pbf: string[];
  subs: string[];
}

/** 数据源：把「物理位置」变成书目逻辑要用的东西。Web 的实现是 platform/web/fsaProvider（FSA 句柄），回退的 file-input 由会话内 File 承担读取。 */
export interface SourceProvider extends ResourceReader {
  readonly kind: ProviderKind;
  /** 递归扫描一个文件夹（现状 scan）：每个含内容的文件夹产出一组。 */
  scanDir(dir: DirRef, opts?: ScanOptions): AsyncGenerator<ScanGroup>;
  /** 拖入 / 选择的一批句柄（现状 handleGroups）：文件夹递归，零散文件合成一组散图。 */
  scanEntries(entries: ReadonlyArray<DirRef | FileRef>, opts?: ScanOptions): AsyncGenerator<ScanGroup>;
  /** 「添加到散图图集」：全部递归合成一组散图（现状 looseImages）。 */
  scanLoose(entries: ReadonlyArray<DirRef | FileRef>, opts?: ScanOptions): Promise<ScanGroup[]>;
  /** 只列一个文件夹（现状 listDir）；ask 为真时没有权限就请求授权。 */
  listDir(dir: DirRef, ask: boolean): Promise<DirListing>;
  /** 并行探测一批已保存的句柄是否失效（queryPermission，不读盘），把卡住的标出（现状 handles.probe）。files 是散图的文件句柄，先抽查。 */
  probe(dirs: ReadonlyArray<DirRef>, files?: ReadonlyArray<FileRef>): Promise<void>;
  /** 句柄已失效 / 暂时卡住（本次会话内按找不到处理）。 */
  isDead(ref: DirRef | FileRef | undefined): boolean;
  isStuck(ref: DirRef | FileRef | undefined): boolean;
  /** 是否同一个文件夹 / 文件（只用句柄身份或元数据，不读内容；卡住按不同处理）。 */
  sameEntry(a: DirRef | FileRef, b: DirRef | FileRef): Promise<boolean>;
  /** （补全）查权限（不碰磁盘；限时，查不出来或卡住为 null）：刷新时判断要不要先请求授权（shelf/refresh.ts）。 */
  queryAccess(ref: DirRef | FileRef): Promise<RefPermission | null>;
  /** （补全）请求授权（需要用户手势）；失败按 'denied'（shelf/restore.ts「重新授权」）。 */
  requestAccess(ref: DirRef | FileRef): Promise<RefPermission>;
  /** （补全）文件夹里按名称取一个文件（磁盘支撑的 File，只有元数据，不读内容；不限时：恢复时比对封面、读媒体大小，shelf/pairing.ts）；找不到抛 NotFoundError。 */
  fileIn(dir: DirRef, name: string): Promise<File>;
  /** （补全）文件夹里直接的文件名（所有文件，不分类型；重新指定文件夹时用，shelf/pick.ts）。 */
  fileNames(dir: DirRef): Promise<string[]>;
  // 文件选择器回退（<input webkitdirectory>、拖入的 File[]）没有句柄，页对象与 File 的对应记在 core/live.ts：
  // 它不属于 provider，由 core/scan.ts 的纯函数 fileGroups / looseFiles 处理。
}

// ---- 底层目录驱动（补全：P2 C2）----------------------------------------------------------------------------
/** 权限状态（同 File System Access 的 PermissionState）。 */
export type RefPermission = 'granted' | 'denied' | 'prompt';
/**
 * 对已保存的目录 / 文件引用（DirRef / FileRef）做底层读写的驱动：core 的扫描、读取与限时逻辑（scan / sources / sidecars / loose / handles）
 * 只通过它碰到真实的存储，所以换一个驱动（Web 的 FSA 句柄，或测试里的内存目录树）就能脱离 File System Access 运行。
 * 每个方法对应现状一次具体的句柄调用，调用方负责限时（core/handles.ts timed）与错误分支；驱动不重试、不缓存、不额外打开文件。
 * 现状实现：platform/web/fsaProvider.ts（createFsaDriver）。
 */
export interface FsDriver {
  /** 列文件夹的直接子项（现状 dir.values()）：惰性，每次 next() 才访问一次磁盘；子项本身就是以后可再用的引用。 */
  values(dir: DirRef): AsyncIterableIterator<DirRef | FileRef>;
  /** 按文件名取文件夹里的文件引用（现状 dir.getFileHandle(name)）；不读内容，找不到抛 NotFoundError。 */
  child(dir: DirRef, name: string): Promise<FileRef>;
  /** 取磁盘支撑的 File（现状 handle.getFile()）：只有元数据，内容由消费者按需读取。 */
  getFile(ref: FileRef): Promise<File>;
  /** 查权限（现状 queryPermission({mode:'read'})）：不碰磁盘，正常时立即返回；没有这个概念的引用恒为 'granted'。 */
  queryPermission(ref: DirRef | FileRef): Promise<RefPermission>;
  /** 请求权限（现状 requestPermission）：需要用户手势。 */
  requestPermission(ref: DirRef | FileRef): Promise<RefPermission>;
  /** 是否同一个文件夹 / 文件（现状 isSameEntry）；不支持时为 false。 */
  isSameEntry(a: DirRef | FileRef, b: DirRef | FileRef): Promise<boolean>;
  /** 引用是否还能读取（现状 handle.getFile 是函数）：备份导入、结构化克隆丢了方法的引用为 false。 */
  readable(ref: DirRef | FileRef): boolean;
}

/** 页的来源信息（provider 内部定位用；上层不需要）：文件夹里的页经所属的源，散图靠页上的句柄 / locator。 */
export interface PageLocation {
  book: Book;
  page: Page;
  source?: Source;
}
/** 数据源种类 → provider 的注册表（装配时由 app.ts 注入）。 */
export type ProviderRegistry = Partial<Record<ProviderKind, SourceProvider>>;
