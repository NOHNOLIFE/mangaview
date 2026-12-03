// 条目的字节来源（契约 types/pack.ts ByteSource）的三种实现，对应 PackAccess：
// - direct：包文件（或分卷拼成的 Blob）的切片，零复制、随意定位；
// - seekable：仅存储的 WinZip AES 条目，按块号算 CTR 密钥流，随机读只读需要的那一段；
// - stream：只能从头顺序解（deflate、ZipCrypto）。read 在同一个来源上连续向前读时复用解码状态（游标），往回读才从头重解；
//   stream(start) 另开一条独立的顺序流，有背压、可中止。
// 任何路径都不把整个条目读进内存：read 只分配 [start, end) 那么大，顺序流逐块交出。
import type { ByteSource } from '../types/pack.ts';
import type { AesKey } from './aes.ts';
import { ctrXor } from './aes.ts';
import { aborted, notReadable, readError } from './errors.ts';

/** seekable 型顺序流每块的大小。 */
export const CHUNK = 1 << 20;

const range = (size: number, start: number, end: number): [number, number] => {
  const a = Math.max(0, Math.min(size, Math.floor(start))),
    b = Math.max(a, Math.min(size, Math.floor(end)));
  return [a, b];
};
// 中止时让流报 AbortError、取消上游。
const guard = (s: ReadableStream<Uint8Array>, signal?: AbortSignal): ReadableStream<Uint8Array> =>
  signal ? s.pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), { signal }) : s;
const raced = <T>(p: Promise<T>, signal?: AbortSignal): Promise<T> =>
  !signal
    ? p
    : new Promise<T>((ok, no) => {
        if (signal.aborted) return no(aborted());
        const stop = (): void => no(aborted());
        signal.addEventListener('abort', stop, { once: true });
        p.then(ok, no).finally(() => signal.removeEventListener('abort', stop));
      });

export function directSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    access: 'direct',
    blob,
    async read(start, end, signal) {
      if (signal?.aborted) throw aborted();
      const [a, b] = range(blob.size, start, end);
      return new Uint8Array(await raced(blob.slice(a, b).arrayBuffer(), signal));
    },
    stream: (start = 0, signal) => guard(blob.slice(range(blob.size, start, blob.size)[0]).stream(), signal),
  };
}

// 按块拉取的顺序流（背压：消费者要下一块才读）。
function pulled(
  size: number,
  start: number,
  read: (a: number, b: number, signal?: AbortSignal) => Promise<Uint8Array>,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  let pos = range(size, start, size)[0];
  return guard(
    new ReadableStream<Uint8Array>(
      {
        async pull(ctl) {
          if (pos >= size) return ctl.close();
          const n = Math.min(CHUNK, size - pos);
          ctl.enqueue(await read(pos, pos + n));
          pos += n;
        },
      },
      { highWaterMark: 0 },
    ),
    signal,
  );
}

/** 仅存储的 WinZip AES 条目：cipher 为密文（不含盐、校验值与尾部 HMAC），key 为派生出的 AES 密钥。 */
export function seekableSource(cipher: Blob, key: AesKey): ByteSource {
  const size = cipher.size;
  async function read(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (signal?.aborted) throw aborted();
    const [a, b] = range(size, start, end);
    const buf = new Uint8Array(await raced(cipher.slice(a, b).arrayBuffer(), signal));
    ctrXor(key, a, buf);
    return buf;
  }
  return { size, access: 'seekable', read, stream: (start = 0, signal) => pulled(size, start, read, signal) };
}

/** 只能顺序解的来源；close() 丢掉游标（包关闭时调用）。 */
export interface StreamSource extends ByteSource {
  close(): void;
}
interface Cursor {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  /** 下一个要交出的字节在条目里的位置（left 不空时就是 left 的开头）。 */
  pos: number;
  left: Uint8Array | null;
}
/**
 * open() 每次返回一条从条目开头解起的明文流（解压、解密都接在里面）。size 为解压后的大小：流提前结束按读不出处理，多出的忽略。
 * read 串行执行：游标在 start 之前（或正好）就接着往下解，否则从头重开。
 */
export function streamSource(size: number, open: () => ReadableStream<Uint8Array>): StreamSource {
  let cur: Cursor | null = null,
    chain: Promise<unknown> = Promise.resolve();
  const drop = (): void => {
    cur?.reader.cancel().catch(() => {});
    cur = null;
  };
  async function next(c: Cursor, signal?: AbortSignal): Promise<Uint8Array> {
    if (c.left) {
      const x = c.left;
      c.left = null;
      return x;
    }
    const r = await raced(c.reader.read(), signal);
    if (r.done) throw notReadable('pack entry is shorter than recorded');
    return r.value;
  }
  async function readNow(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (signal?.aborted) throw aborted();
    const [a, b] = range(size, start, end),
      out = new Uint8Array(b - a);
    if (a === b) return out;
    if (!cur || cur.pos > a) {
      drop();
      cur = { reader: open().getReader(), pos: 0, left: null };
    }
    const c = cur;
    try {
      while (c.pos < b) {
        const chunk = await next(c, signal),
          cs = c.pos,
          ce = cs + chunk.length;
        if (ce > a) out.set(chunk.subarray(Math.max(a, cs) - cs, Math.min(b, ce) - cs), Math.max(a, cs) - a);
        if (ce > b) {
          c.left = chunk.subarray(b - cs);
          c.pos = b;
        } else c.pos = ce;
      }
    } catch (e) {
      if (cur === c) drop(); // 中途中止或出错：游标状态不可信，下次从头来
      throw readError(e);
    }
    if (c.pos >= size && cur === c) drop(); // 解到头了：再读只能从头来，先放掉解码状态
    return out;
  }
  return {
    size,
    access: 'stream',
    read(start, end, signal) {
      const p = chain.then(() => readNow(start, end, signal));
      chain = p.catch(() => {});
      return p;
    },
    stream(start = 0, signal) {
      const from = range(size, start, size)[0];
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null,
        pos = 0;
      return guard(
        new ReadableStream<Uint8Array>(
          {
            async pull(ctl) {
              try {
                reader ??= open().getReader();
                for (;;) {
                  if (pos >= size) {
                    reader.cancel().catch(() => {});
                    return ctl.close();
                  }
                  const r = await reader.read();
                  if (r.done) throw notReadable('pack entry is shorter than recorded');
                  let chunk = r.value;
                  const cs = pos;
                  pos += chunk.length;
                  if (pos <= from) continue;
                  if (cs < from) chunk = chunk.subarray(from - cs);
                  if (pos > size) chunk = chunk.subarray(0, chunk.length - (pos - size));
                  return ctl.enqueue(chunk);
                }
              } catch (e) {
                ctl.error(readError(e));
              }
            },
            cancel: (reason) => reader?.cancel(reason),
          },
          { highWaterMark: 0 },
        ),
        signal,
      );
    },
    close: drop,
  };
}

/** 解压（ZIP 的 deflate 为不带头的 raw deflate）。 */
export function inflate(s: ReadableStream<Uint8Array<ArrayBuffer>>): ReadableStream<Uint8Array> {
  const input: ReadableStream<BufferSource> = s; // DecompressionStream 的写入端收 BufferSource
  return input.pipeThrough(new DecompressionStream('deflate-raw'));
}
/** 顺序解 WinZip AES（CTR）：密文流 → 明文流。 */
export function ctrStream(key: AesKey): TransformStream<Uint8Array, Uint8Array<ArrayBuffer>> {
  let pos = 0;
  return new TransformStream({
    transform(chunk, ctl) {
      const buf = new Uint8Array(chunk);
      ctrXor(key, pos, buf);
      pos += buf.length;
      ctl.enqueue(buf);
    },
  });
}
/** 顺序解 ZipCrypto：state 为跳过 12 字节加密头之后的状态（调用方每条流传一份副本）。 */
export function zipCryptoStream(state: {
  decrypt(buf: Uint8Array): void;
}): TransformStream<Uint8Array, Uint8Array<ArrayBuffer>> {
  return new TransformStream({
    transform(chunk, ctl) {
      const buf = new Uint8Array(chunk);
      state.decrypt(buf);
      ctl.enqueue(buf);
    },
  });
}
