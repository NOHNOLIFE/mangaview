// ZIP 写入（导出书籍为压缩包用）：只存储（method 0，不压缩）、UTF-8 文件名、按需 ZIP64；边读边算 CRC32 边写，不把整个文件读进内存。
// 写到 FileHost.pickWriteFolder 得到的 WriteSink（types/platform.ts）；中止时不再写，由调用方 abort 这个 sink（不留半截文件）。
// 规格见 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §2。目前只有签名：方法一律抛 NotSupportedError。
import type { WriteSink } from '../types/platform.ts';

export interface ZipWriter {
  /**
   * 写一个条目：path 为包内路径（'/' 分隔），size 为字节数（与 data 的总长一致），mtime 为修改时间（毫秒）。
   * 条目逐个写（前一个的 Promise 结束后再调用下一个）；signal 中止时抛 AbortError、不再写。
   */
  add(path: string, size: number, mtime: number, data: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<void>;
  /** 写中央目录与结束记录（需要时含 ZIP64 记录与定位）并 close sink：返回包的总大小与写出的前 64KB（core/hib.ts identityOf 用）。 */
  finish(): Promise<{ size: number; head: Uint8Array }>;
}

const notSupported = (): DOMException => new DOMException('zipWriter', 'NotSupportedError');

export function zipWriter(sink: WriteSink): ZipWriter {
  void sink;
  return {
    add: async () => {
      throw notSupported();
    },
    finish: async () => {
      throw notSupported();
    },
  };
}
