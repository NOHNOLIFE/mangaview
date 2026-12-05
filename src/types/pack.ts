// 包内单条目可超 10GB：禁止整条读入内存或先全量解压再播放，以切片为单位缓存。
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
  /** 已按 UTF-8 / GBK / Shift_JIS 探测解码；不含目录条目。 */
  readonly path: string;
  readonly size: number;
  readonly packed: number;
  readonly lastModified?: EpochMs;
  readonly encrypted: boolean;
  readonly access: PackAccess;
  /** 不支持的压缩或加密方式照样列出，取数据时抛 NotReadableError。 */
  readonly unsupported?: true;
}

export interface PackIndex {
  readonly format: PackFormat;
  readonly entries: readonly PackEntry[];
  readonly encrypted: boolean;
  /** 文件名也加密了（RAR / 7z）：未给密码时列不出条目。 */
  readonly encryptedNames: boolean;
}

/** 不提供整份读入内存的方法，防止大条目 OOM；小文件由调用方用 read(0, size) 自行控制。 */
export interface ByteSource {
  readonly size: number;
  readonly access: PackAccess;
  /** 仅 'direct' 时有：磁盘支撑的文件切片，可直接建对象 URL。 */
  readonly blob?: Blob;
  /** 'stream' 型向前跳顺序跳过，向后跳从头重解。 */
  read(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array>;
  stream(start?: number, signal?: AbortSignal): ReadableStream<Uint8Array>;
  /** 前沿解码器已解到的位置（往回重开时会变小），供 packstream 按进展限时。 */
  reached?(): number;
}

/** 调用方按固定 name === 'PasswordError' 分支。 */
export interface PasswordError extends Error {
  name: 'PasswordError';
}

export interface PackReader {
  readonly index: PackIndex;
  /** 加密条目缺密码或密码错误抛 PasswordError（只校验，不解整个条目）。 */
  open(entry: PackEntry, password?: string): Promise<ByteSource>;
  checkPassword(password: string): Promise<boolean>;
  close(): void;
}

export type OpenPack = (
  parts: readonly Blob[],
  opts?: { password?: string; signal?: AbortSignal },
) => Promise<PackReader>;

/**
 * 键中的 pack 为不含文件名的包身份（头部 64KB 摘要 + 大小），包改名后缓存仍可复用。
 * 单条目不设上限，总占用超限 90% 时按最近访问淘汰到 70%；guard 与跨窗口 hold 的包不淘汰。
 */
export interface PackCache {
  /** 返回磁盘支撑的完整切片并刷新访问时间；未命中为 null。 */
  get(pack: string, entry: string, offset: number): Promise<File | null>;
  /** 写完才可见（中断不留半截）；已有同大小切片直接返回 true；腾不出空间或取消返回 false。 */
  put(pack: string, entry: string, offset: number, data: Blob, signal?: AbortSignal): Promise<boolean>;
  /** 保护当前播放位置 [start, end) 附近的切片不被淘汰。 */
  guard(pack: string, entry: string, near: () => readonly [number, number]): () => void;
  /** 通过共享 Web Lock 阻止其他窗口淘汰该包的切片。 */
  hold(pack: string): () => void;
  drop(pack: string): Promise<void>;
  packs(): Promise<string[]>;
  usage(): Promise<number>;
  clear(): Promise<void>;
}

/**
 * 注册由 Service Worker 按 Range 转发的流式地址；数据未解到时按 ByteSource.reached 进展限时等待。
 * 无 Service Worker 接管时返回 null（如开发服或首次打开）。
 */
export interface StreamHost {
  url(src: ByteSource, info: { name: string; mime?: string }): StreamUrl | null;
}
export interface StreamUrl {
  readonly url: string;
  release(): void;
}
