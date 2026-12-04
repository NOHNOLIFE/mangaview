// ZIP 写入（导出书籍为压缩包用）：只存储（method 0，不压缩）、UTF-8 文件名（标志位 11）、按需 ZIP64；边读边算 CRC32 边写，不把整个文件读进内存。
// 写到 FileHost.pickWriteFolder 得到的 WriteSink（types/platform.ts）。两种写法：
// - sink 有 writeAt（Web 的可写流都有）：本地头直接写已知的大小（size 参数），CRC 先写 0，数据写完后用 writeAt 回填本地头的 CRC；
//   不置标志位 3、不写数据描述符，按本地头顺序读的工具（如 Java 的 ZipInputStream）也能读。
// - 没有 writeAt：只能顺序写，每个条目用数据描述符（标志位 3：本地头的 CRC 与大小为 0，数据之后再写 CRC 与大小）。
// 两种写法中央目录里都是完整的值。另带扩展时间戳（0x5455，UTC 秒），读回（zip.ts）时修改时间精确到秒。
// ZIP64（ZIP_LIMITS 可在测试里改小）：条目大小达到上限时本地头的大小字段为全 1、带 0x0001 扩展字段（回填写法里是真实大小，描述符写法里为 0，
// 描述符的大小用 8 字节）；中央目录里只把放不下的字段（大小 / 偏移）移进 0x0001；
// 条目数、中央目录的大小或偏移放不下时写 ZIP64 结束记录与定位记录。
// 失败与中止：add 读出错、写出错、数据长短与 size 不符（NotReadableError）或 signal 中止（AbortError）后这个 writer 作废（之后的 add / finish 抛 InvalidStateError），
// 不再写任何东西；由调用方 abort 这个 sink（不留半截文件）。finish 成功即已 close sink。
// 规格见 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §2。
import type { WriteSink } from '../types/platform.ts';
import { HEAD_BYTES } from '../core/match.ts';
import { crc32 } from './crypto.ts';
import { aborted, notReadable } from './errors.ts';

export interface ZipWriter {
  /**
   * 写一个条目：path 为包内路径（'/' 分隔），size 为字节数（与 data 的总长一致），mtime 为修改时间（毫秒）。
   * 条目逐个写（前一个的 Promise 结束后再调用下一个）；signal 中止时抛 AbortError、不再写。
   */
  add(path: string, size: number, mtime: number, data: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<void>;
  /** 写中央目录与结束记录（需要时含 ZIP64 记录与定位）并 close sink：返回包的总大小与写出的前 64KB（core/hib.ts identityOf 用）。 */
  finish(): Promise<{ size: number; head: Uint8Array }>;
}

/** 达到即改用 ZIP64 的界限：zip64 管大小与偏移（4 字节字段），entries 管条目数（2 字节字段）。只为测试可改小（不造 4GB 的文件）。 */
export const ZIP_LIMITS = { zip64: 0xffffffff, entries: 0xffff };

const SIG_LOCAL = 0x04034b50,
  SIG_DESC = 0x08074b50,
  SIG_CENTRAL = 0x02014b50,
  SIG_EOCD = 0x06054b50,
  SIG_EOCD64 = 0x06064b50,
  SIG_LOC64 = 0x07064b50;
const UTF8 = 0x0800, // 标志位 11：UTF-8 文件名
  DESC = 0x0008, // 标志位 3：数据描述符
  V20 = 20,
  V45 = 45; // ZIP64 需要的版本

/** 小端字节的拼装。 */
class Bytes {
  private parts: number[] = [];
  u16(n: number): this {
    this.parts.push(n & 255, (n >>> 8) & 255);
    return this;
  }
  u32(n: number): this {
    this.parts.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255);
    return this;
  }
  u64(n: number): this {
    return this.u32(n % 0x100000000).u32(Math.floor(n / 0x100000000));
  }
  raw(b: Uint8Array): this {
    for (const x of b) this.parts.push(x);
    return this;
  }
  get length(): number {
    return this.parts.length;
  }
  done(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}

// MS-DOS 日期与时间（本地时间，2 秒精度；年份夹到 1980–2107）。
function dos(ms: number): { time: number; date: number } {
  const d = new Date(Number.isFinite(ms) ? ms : 0),
    y = d.getFullYear();
  if (!Number.isFinite(y) || y < 1980) return { time: 0, date: (1 << 5) | 1 };
  if (y > 2107) return { time: (23 << 11) | (59 << 5) | 29, date: (127 << 9) | (12 << 5) | 31 };
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}
// 扩展时间戳（0x5455，只有修改时间）：本地头与中央目录同一种写法；超出 32 位无符号秒数的不写。
function stampExtra(ms: number): Uint8Array {
  const s = Math.floor(ms / 1000);
  return Number.isFinite(s) && s >= 0 && s <= 0xffffffff
    ? new Bytes().u16(0x5455).u16(5).raw(Uint8Array.of(1)).u32(s).done()
    : new Uint8Array(0);
}
const invalid = (what: string): DOMException => new DOMException(what, 'InvalidStateError');

interface Written {
  name: Uint8Array;
  flags: number;
  stamp: Uint8Array;
  time: number;
  date: number;
  crc: number;
  size: number;
  offset: number;
}

export function zipWriter(sink: WriteSink): ZipWriter {
  const done: Written[] = [],
    head = new Uint8Array(HEAD_BYTES),
    utf8 = new TextEncoder();
  let pos = 0,
    state: 'idle' | 'busy' | 'broken' | 'finished' = 'idle';

  async function put(b: Uint8Array): Promise<void> {
    if (pos < HEAD_BYTES) head.set(b.subarray(0, HEAD_BYTES - pos), pos);
    await sink.write(b);
    pos += b.length;
  }
  // 回填已写过的位置（只在 sink 有 writeAt 时调用），head 里的副本一并改。
  async function patch(at: number, b: Uint8Array, writeAt: NonNullable<WriteSink['writeAt']>): Promise<void> {
    if (at < HEAD_BYTES) head.set(b.subarray(0, HEAD_BYTES - at), at);
    await writeAt.call(sink, at, b);
  }
  // 一段写操作：同一时刻只有一个；出错即作废。
  async function step<T>(run: () => Promise<T>, next: 'idle' | 'finished'): Promise<T> {
    if (state !== 'idle') throw invalid('zip writer is ' + state);
    state = 'busy';
    try {
      const r = await run();
      state = next;
      return r;
    } catch (e) {
      state = 'broken';
      throw e;
    }
  }
  // 读下一块：中止时立即抛 AbortError（不等慢的读取）。
  function nextChunk(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    signal?: AbortSignal,
  ): Promise<ReadableStreamReadResult<Uint8Array>> {
    if (!signal) return reader.read();
    if (signal.aborted) return Promise.reject(aborted());
    return new Promise((ok, no) => {
      const stop = (): void => no(aborted());
      signal.addEventListener('abort', stop, { once: true });
      reader
        .read()
        .then(ok, no)
        .finally(() => signal.removeEventListener('abort', stop));
    });
  }

  async function addNow(
    path: string,
    size: number,
    mtime: number,
    data: ReadableStream<Uint8Array>,
    signal?: AbortSignal,
  ): Promise<void> {
    const name = utf8.encode(path);
    if (!name.length || name.length > 0xffff) throw new TypeError('bad zip entry path');
    if (!(Number.isSafeInteger(size) && size >= 0)) throw new TypeError('bad zip entry size');
    const writeAt = sink.writeAt, // 有它就回填本地头的 CRC，否则用数据描述符
      known = writeAt ? size : 0, // 本地头里的大小
      flags = writeAt ? UTF8 : UTF8 | DESC,
      big = size >= ZIP_LIMITS.zip64,
      { time, date } = dos(mtime),
      stamp = stampExtra(mtime),
      offset = pos,
      z64 = big ? new Bytes().u16(0x0001).u16(16).u64(known).u64(known).done() : new Uint8Array(0);
    const local = new Bytes()
      .u32(SIG_LOCAL)
      .u16(big ? V45 : V20)
      .u16(flags)
      .u16(0) // 只存储
      .u16(time)
      .u16(date)
      .u32(0) // CRC：回填，或在数据描述符里
      .u32(big ? 0xffffffff : known)
      .u32(big ? 0xffffffff : known)
      .u16(name.length)
      .u16(z64.length + stamp.length)
      .raw(name)
      .raw(z64)
      .raw(stamp)
      .done();
    await put(local);
    let crc = 0,
      n = 0;
    const reader = data.getReader();
    try {
      for (;;) {
        const r = await nextChunk(reader, signal);
        if (r.done) break;
        const chunk = r.value;
        n += chunk.length;
        if (n > size) throw notReadable('zip entry data is longer than its size');
        crc = crc32(chunk, crc);
        await put(chunk);
        if (signal?.aborted) throw aborted();
      }
    } catch (e) {
      reader.cancel(e).catch(() => {});
      throw e;
    }
    if (n !== size) throw notReadable('zip entry data is shorter than its size');
    if (writeAt) await patch(offset + 14, new Bytes().u32(crc).done(), writeAt);
    else {
      const desc = new Bytes().u32(SIG_DESC).u32(crc);
      if (big) desc.u64(size).u64(size);
      else desc.u32(size).u32(size);
      await put(desc.done());
    }
    done.push({ name, flags, stamp, time, date, crc, size, offset });
  }

  async function finishNow(): Promise<{ size: number; head: Uint8Array }> {
    const lim = ZIP_LIMITS.zip64,
      cdAt = pos,
      cd = new Bytes();
    for (const w of done) {
      const bigSize = w.size >= lim,
        bigOff = w.offset >= lim,
        ext = new Bytes();
      if (bigSize) ext.u64(w.size).u64(w.size);
      if (bigOff) ext.u64(w.offset);
      const z64 = ext.length ? new Bytes().u16(0x0001).u16(ext.length).raw(ext.done()).done() : new Uint8Array(0),
        v = z64.length || w.size >= lim ? V45 : V20;
      cd.u32(SIG_CENTRAL)
        .u16(V45) // 生成者版本（高字节 0：MS-DOS 属性）
        .u16(v)
        .u16(w.flags)
        .u16(0)
        .u16(w.time)
        .u16(w.date)
        .u32(w.crc)
        .u32(bigSize ? 0xffffffff : w.size)
        .u32(bigSize ? 0xffffffff : w.size)
        .u16(w.name.length)
        .u16(z64.length + w.stamp.length)
        .u16(0) // 注释
        .u16(0) // 起始卷
        .u16(0) // 内部属性
        .u32(0) // 外部属性
        .u32(bigOff ? 0xffffffff : w.offset)
        .raw(w.name)
        .raw(z64)
        .raw(w.stamp);
    }
    const cdSize = cd.length,
      count = done.length,
      need64 = count >= ZIP_LIMITS.entries || cdSize >= lim || cdAt >= lim;
    await put(cd.done());
    const end = new Bytes();
    if (need64) {
      const at = pos;
      end
        .u32(SIG_EOCD64)
        .u64(44) // 这条记录余下的长度
        .u16(V45)
        .u16(V45)
        .u32(0)
        .u32(0)
        .u64(count)
        .u64(count)
        .u64(cdSize)
        .u64(cdAt)
        .u32(SIG_LOC64)
        .u32(0)
        .u64(at)
        .u32(1); // 总卷数
    }
    const n16 = count >= ZIP_LIMITS.entries ? 0xffff : count;
    end
      .u32(SIG_EOCD)
      .u16(0)
      .u16(0)
      .u16(n16)
      .u16(n16)
      .u32(cdSize >= lim ? 0xffffffff : cdSize)
      .u32(cdAt >= lim ? 0xffffffff : cdAt)
      .u16(0);
    await put(end.done());
    await sink.close();
    return { size: pos, head: head.slice(0, Math.min(pos, HEAD_BYTES)) };
  }

  return {
    add(path, size, mtime, data, signal) {
      if (state !== 'idle' || signal?.aborted) data.cancel().catch(() => {});
      return step(
        () => (signal?.aborted ? Promise.reject(aborted()) : addNow(path, size, mtime, data, signal)),
        'idle',
      );
    },
    finish: () => step(finishNow, 'finished'),
  };
}
