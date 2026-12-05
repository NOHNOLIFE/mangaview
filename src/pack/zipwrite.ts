// 仅存储（method 0）、UTF-8 文件名、按需 ZIP64 写出；有 writeAt 时回填本地头，否则用数据描述符。
import type { WriteSink } from '../types/platform.ts';
import { HEAD_BYTES } from '../core/match.ts';
import { crc32 } from './crypto.ts';
import { aborted, notReadable } from './errors.ts';

export interface ZipWriter {
  /** 须等前一个条目结束后再调用下一个。 */
  add(path: string, size: number, mtime: number, data: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<void>;
  /** 写中央目录与结束记录并 close sink，返回总大小与前 64KB 供算包身份。 */
  finish(): Promise<{ size: number; head: Uint8Array }>;
}

/** 测试可改小以触发 ZIP64 而无需构造 4GB 数据。 */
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
    const writeAt = sink.writeAt,
      known = writeAt ? size : 0,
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
      .u16(0)
      .u16(time)
      .u16(date)
      .u32(0)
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
        .u16(0)
        .u16(0)
        .u16(0)
        .u32(0)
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
