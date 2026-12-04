// 压缩包（pack）的契约：索引、条目的字节来源（ByteSource）、解压缓存（PackCache）、流式播放地址（StreamHost）。只放类型，零运行时代码。
// 代码里「压缩包」一律叫 pack，避免与「存档」（archive.test、存档冻结）混淆。规则见 {HiBako_H}/pwa/docs/guide/engineering/performance.md「压缩包」。
// 分工：src/pack/ 解析格式、给出 ByteSource、在索引树上实现 FsDriver 并组装 'pack' 数据源（边解压边播放的前沿解码器与切片在 pack/slices.ts）；
// PackCache 由 platform/web/packcache.ts 实现（落在数据文件夹的 cache/pack/，按切片存）；StreamHost 由 platform/web/packstream.ts 实现（Service Worker 按 Range 回应 <video> / <audio>，sw.ts 只做转发）。
// 设计前提：包里的单个音视频可能超过 10GB，任何路径都不得把整个条目读进内存，也不得要求先整个解压完才能播放；单个文件不设缓存上限，只受解压缓存的总上限约束。
import type { EpochMs } from './model.ts';

export type PackFormat = 'zip' | 'rar' | '7z';

/**
 * 条目数据怎么取：
 * - 'direct'：数据在包里连续存放、未压缩、未加密 → 包文件（或分卷拼成的 Blob）直接 slice，零复制，任意大小都可随机读；
 * - 'seekable'：要变换但能按偏移随机读（如 AES-CTR 加密的仅存储条目）；
 * - 'stream'：只能从头顺序解（deflate、ZipCrypto、RAR / 7z 的压缩条目、固实块里的条目）。
 */
export type PackAccess = 'direct' | 'seekable' | 'stream';

export interface PackEntry {
  /** 包内路径，'/' 分隔，已按编码（UTF-8 标志 / GBK / Shift_JIS 探测）解成字符串；目录条目不列出。 */
  readonly path: string;
  /** 解压后的大小（字节）。 */
  readonly size: number;
  /** 包内占用（字节）。 */
  readonly packed: number;
  readonly lastModified?: EpochMs;
  readonly encrypted: boolean;
  readonly access: PackAccess;
  /** 用了不支持的压缩方法或加密方式（如 ZIP 的 deflate64、bzip2、LZMA、强加密）：照样列出，取它时抛 NotReadableError。 */
  readonly unsupported?: true;
}

export interface PackIndex {
  readonly format: PackFormat;
  /** 全部文件条目（不论类型：图片、音视频、字幕、.pbf，以及以后的 txt / pdf 都在这里，扫描时再按类型筛）。 */
  readonly entries: readonly PackEntry[];
  /** 有加密条目（文件名未加密，列得出来）。 */
  readonly encrypted: boolean;
  /** 文件名也加密了（RAR / 7z 才有）：不给密码列不出条目。 */
  readonly encryptedNames: boolean;
}

/**
 * 一个条目的字节来源。图片、旁挂文本、音视频，以及以后的 txt / pdf（pdf.js 的按范围读取）都经它取数据。
 * 不提供「整份读入内存」的方法：小文件由调用方用 read(0, size) 自己决定。
 */
export interface ByteSource {
  readonly size: number;
  readonly access: PackAccess;
  /** 仅 access 为 'direct' 时有：磁盘支撑的 Blob（包文件的切片），可直接建对象 URL 或交给 Worker。 */
  readonly blob?: Blob;
  /** 读 [start, end)。'stream' 型：向前跳顺序解码跳过，向后跳从头重解（实现可留检查点加速）；调用方限时。 */
  read(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array>;
  /** 从 start（默认 0）起顺序读到结尾（前沿解码器、顺序播放用）。 */
  stream(start?: number, signal?: AbortSignal): ReadableStream<Uint8Array>;
  /**
   * 读取要等解码时才有（pack/slices.ts 的切片来源）：前沿解码器已解到的位置（字节）。往回从头重开时会变小。
   * 调用方（packstream）据此按进展限时：它一直在变就一直等。
   */
  reached?(): number;
}

/** 密码不对或缺密码。name 固定为 'PasswordError'，调用方按 name 分支。 */
export interface PasswordError extends Error {
  name: 'PasswordError';
}

/** 打开的压缩包。 */
export interface PackReader {
  readonly index: PackIndex;
  /** 取条目的字节来源；加密条目缺密码或密码不对抛 PasswordError（只校验，不解整个条目）。 */
  open(entry: PackEntry, password?: string): Promise<ByteSource>;
  /** 校验密码（取一个加密条目试解开头）。 */
  checkPassword(password: string): Promise<boolean>;
  close(): void;
}

/** 打开压缩包：parts 为按卷序排列的文件（单卷一项；按字节切的分卷与 ZIP 跨卷包都传全部卷）。 */
export type OpenPack = (
  parts: readonly Blob[],
  opts?: { password?: string; signal?: AbortSignal },
) => Promise<PackReader>;

/**
 * 解压缓存（数据文件夹的 cache/pack/，没选数据文件夹时退回 OPFS；总上限默认 10GB）：边解压边播放时解出的内容按固定大小的切片存（pack/slices.ts 决定切片大小与偏移）。
 * 键：pack 为包的身份（头部 64KB 摘要 + 大小，不含文件名：pack/provider.ts 经 fingerprint.ts packIdentity 传入，包改名后缓存照用），entry 为包内路径，offset 为切片在条目里的起点。单个条目不设上限，只受总上限约束：
 * 超过上限的 90% 按最近访问（切片为单位）淘汰到 70%；guard 守护的切片与别的窗口打开中（hold）的包不淘汰。
 */
export interface PackCache {
  /** 一个切片的磁盘支撑 File（完整写完的才算）；没有为 null。顺带记一次访问时间。 */
  get(pack: string, entry: string, offset: number): Promise<File | null>;
  /**
   * 写一个切片；写完才可见（写到一半中断不留半截），已有同样大小的直接返回 true。
   * 放不下时先按最近访问淘汰别的切片，腾不出、缓存不可用或被取消时返回 false。
   */
  put(pack: string, entry: string, offset: number, data: Blob, signal?: AbortSignal): Promise<boolean>;
  /** 播放中：这个条目落在 near() 给出的 [start, end) 字节范围里的切片不淘汰（当前位置附近）；返回解除函数。 */
  guard(pack: string, entry: string, near: () => readonly [number, number]): () => void;
  /** 打开期间别的窗口不淘汰这个包的切片（跨窗口：共享 Web Lock）；返回释放函数。 */
  hold(pack: string): () => void;
  /** 删除一个包的全部切片（包变了、启动时清掉不记密码的加密包）。 */
  drop(pack: string): Promise<void>;
  /** 列出有缓存的包（键，启动清理用）。 */
  packs(): Promise<string[]>;
  usage(): Promise<number>;
  clear(): Promise<void>;
}

/**
 * 流式播放地址：Service Worker 拦截这个地址，按 <video> / <audio> 发来的 Range 请求，回到本窗口向 ByteSource 要字节（206 响应）。
 * 用于压缩包里不是 'direct' 的音视频（'stream' 型交来的是 pack/slices.ts 的切片来源）：数据还没解到时响应先等着，按 ByteSource.reached 的进展限时。
 * 没有 Service Worker 控制本页时（开发服务器、首次打开还没接管）返回 null，调用方按读不出处理（NotReadableError）。
 */
export interface StreamHost {
  url(src: ByteSource, info: { name: string; mime?: string }): StreamUrl | null;
}
/** 一个登记了的流式地址。 */
export interface StreamUrl {
  readonly url: string;
  release(): void;
}
