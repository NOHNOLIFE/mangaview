// 无损剪切（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §5 方案 B、§5.1）：导出虚拟书时把带时间范围的音视频不转码地重新封装成只含范围的新文件。
// 由 shelf/export.ts 作为 core/exportrun.ts ExportDeps.slice 传入；Mediabunny 按需加载（同 media/audioprobe.ts）。
// - 切点：有视频轨时取范围起点 a 之前最近的关键帧（多条视频轨取最早的），纯音频取 a 所在的包；终点取 b 之后（Mediabunny 的 'expand'：
//   至少含 [切点, b] 内的全部媒体）。剪出的文件从切点重新从 0 开始，返回的 start 为切点在原文件里的时刻（存档、字幕据此换算）。
//   不带时间戳的格式（MP3、ADTS、WAV）要往前多带几个包供解码器预热，切点随之前移（Mediabunny 记在转换的 _timestampOffset 上，读不到时按包内容对出来）。
// - 支持：MP4 / M4A / M4V / MOV、MKV / MKA / WebM、MP3、Ogg（Opus / Vorbis）、WAV、ADTS（.aac）；容器与原文件相同（文件名不变）。
//   FLAC 不剪（帧头里的样本序号不会重写，剪出的文件时间轴不从 0 开始）；MPEG-TS 等其余格式不剪。
// - 轨道：只剪得了 Mediabunny 读得出、能原样复制的视频、音频轨（多音轨全部带上）；MKV 的附件（字体等）经元数据原样带上。
//   Mediabunny 不读字幕轨、时间码轨、章节，会把它们悄悄丢掉，所以剪之前自己看一遍容器的轨道表（ISOBMFF 的 moov/trak/mdia/hdlr、Matroska 的 Tracks / Chapters），
//   有内挂字幕（'subtitles'）、章节（'chapters'）或别的轨道、Mediabunny 读出的音视频轨比容器里少、有轨道不能原样复制（'tracks'）时都不剪，交给调用方整文件复制。
// - 读：有 blob（磁盘支撑的 File、包里只存储的条目）按位置随机读；没有时经 stream() 顺序读（压缩包里压缩或加密的条目边解边给），
//   往前跳读即跳过，往回读先从最近读过的 16MB 里取，更早的重开一条流从头读；都不整份读进内存。
// - 写：剪出的数据先攒成 Blob（Mediabunny 回头改写文件头的部分最后拼上），调用方再按普通文件写出（压缩包要先知道大小）。
// - 出错（读不出、文件坏了）返回 'error'，中止（signal）抛 AbortError。不碰 DOM。
import type * as Mb from 'mediabunny';
import type { SliceMedia, SliceOut, SliceReason, SliceSource } from '../core/exportrun.ts';
import type { Seconds } from '../types/model.ts';

const load = (): Promise<typeof Mb> => import('mediabunny');
const MiB = 1024 * 1024;
/** 顺序流往回读时保留的最近读过的字节。 */
const BACK = 16 * MiB;
/** 读进来看轨道表的 moov / Tracks 的上限：更大的当作读不出。 */
const TABLE_MAX = 64 * MiB;
/** 允许 Mediabunny 为了不转码而平移的时间（秒）：MP3 等不带时间戳的格式要往前带预热的包。 */
const SHIFT_MAX = 2;
/** 剪出的数据每攒这么多就并进 Blob。 */
const PART = 8 * MiB;

const abortError = (): DOMException => new DOMException('', 'AbortError');
const isAbort = (e: unknown): boolean => (e as { name?: string } | null)?.name === 'AbortError';
const checkAbort = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw abortError();
};

// ---- 读 ---------------------------------------------------------------------------------------------------
/** 按位置读原文件（轨道探测与 Mediabunny 的输入共用）。 */
export interface Bytes {
  readonly size: number;
  read(start: number, end: number): Promise<Uint8Array>;
  /** （顺序流）记住一段已读出的内容（轨道表），之后读它不必重开流。 */
  pin?(at: number, data: Uint8Array): void;
  /** （顺序流）用完关掉开着的流。 */
  close?(): void;
}
/** 顺序流上一直记着的文件开头（容器头，Mediabunny 会反复读）。 */
const HEAD = 256 * 1024;
export const blobBytes = (blob: Blob): Bytes => ({
  size: blob.size,
  read: async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()),
});
/**
 * 顺序流上的按位置读：往前跳读即跳过，往回读先从最近读过的 BACK 字节、文件开头的 HEAD 字节与 pin 记住的轨道表里取，都没有才重开一条流从头读。
 * opened 为开过的流数（测试用）。
 */
export function streamBytes(src: SliceSource, signal?: AbortSignal): Bytes & { opened: number } {
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null,
    pos = 0, // 流读到的位置
    kept: Array<{ at: number; data: Uint8Array }> = [],
    keptSize = 0,
    head = new Uint8Array(0),
    pinned = 0,
    queue: Promise<unknown> = Promise.resolve();
  const pins: Array<{ at: number; data: Uint8Array }> = [];
  const out = {
    size: src.size,
    opened: 0,
    read(start: number, end: number): Promise<Uint8Array> {
      const run = queue.then(() => readNow(start, end));
      queue = run.catch(() => {});
      return run;
    },
    pin(at: number, data: Uint8Array): void {
      if (pinned + data.length > TABLE_MAX) return;
      pins.push({ at, data });
      pinned += data.length;
    },
    close(): void {
      void reader?.cancel().catch(() => {});
      reader = null;
      kept = [];
    },
  };
  const reopen = (): void => {
    void reader?.cancel().catch(() => {});
    reader = src.stream().getReader();
    pos = 0;
    kept = [];
    keptSize = 0;
    out.opened++;
  };
  async function readNow(start: number, end: number): Promise<Uint8Array> {
    if (end <= head.length) return head.slice(start, end);
    const pin = pins.find((p) => start >= p.at && end <= p.at + p.data.length);
    if (pin) return pin.data.slice(start - pin.at, end - pin.at);
    if (!reader || start < (kept[0]?.at ?? pos)) reopen();
    while (pos < end) {
      checkAbort(signal);
      const r = await reader!.read();
      if (r.done) break;
      kept.push({ at: pos, data: r.value });
      if (pos === head.length && pos < HEAD) {
        const more = new Uint8Array(Math.min(HEAD, pos + r.value.length));
        more.set(head);
        more.set(r.value.subarray(0, more.length - pos), pos);
        head = more;
      }
      keptSize += r.value.length;
      pos += r.value.length;
      // 只丢在这次要读的范围之前、且超出 BACK 的旧块。
      while (kept.length > 1 && keptSize - kept[0].data.length >= BACK && kept[0].at + kept[0].data.length <= start)
        keptSize -= kept.shift()!.data.length;
    }
    const got = new Uint8Array(Math.max(0, Math.min(end, pos) - start));
    for (const k of kept) {
      const s = Math.max(start, k.at),
        e = Math.min(end, k.at + k.data.length);
      if (s < e) got.set(k.data.subarray(s - k.at, e - k.at), s - start);
    }
    return got;
  }
  return out;
}

// ---- 轨道表 -----------------------------------------------------------------------------------------------
/** 容器里的轨道（自己读的，不经 Mediabunny）：音视频轨数与不剪的原因（null 为可以剪）。 */
export interface TrackTable {
  av: number;
  reason: SliceReason | null;
}
const u32 = (a: Uint8Array, at: number): number =>
  ((a[at] << 24) | (a[at + 1] << 16) | (a[at + 2] << 8) | a[at + 3]) >>> 0;
const fourcc = (a: Uint8Array, at: number): string => String.fromCharCode(a[at], a[at + 1], a[at + 2], a[at + 3]);

// ISOBMFF：盒子 [size(4) type(4) (largesize(8))]，size 为 0 到结尾。
function* boxes(a: Uint8Array, from: number, to: number): Generator<{ type: string; start: number; end: number }> {
  for (let at = from; at + 8 <= to;) {
    let size = u32(a, at),
      head = 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = u32(a, at + 8) * 2 ** 32 + u32(a, at + 12);
      head = 16;
    } else if (size === 0) size = to - at;
    if (size < head || at + size > to) return;
    yield { type: fourcc(a, at + 4), start: at + head, end: at + size };
    at += size;
  }
}
const child = (a: Uint8Array, box: { start: number; end: number }, type: string) =>
  [...boxes(a, box.start, box.end)].find((b) => b.type === type);

/** moov 里的轨道：每个 trak 的 mdia/hdlr 的 handler 类型；'vide' / 'soun' 之外的都不剪（字幕、章节、时间码、元数据……）。 */
export function moovTracks(moov: Uint8Array): TrackTable {
  let av = 0,
    reason: SliceReason | null = null,
    chapters = false;
  const handlers: string[] = [];
  for (const b of boxes(moov, 0, moov.length)) {
    if (b.type === 'udta' && child(moov, b, 'chpl')) chapters = true;
    if (b.type !== 'trak') continue;
    const tref = child(moov, b, 'tref');
    if (tref && child(moov, tref, 'chap')) chapters = true;
    const mdia = child(moov, b, 'mdia'),
      hdlr = mdia && child(moov, mdia, 'hdlr');
    handlers.push(hdlr && hdlr.start + 12 <= hdlr.end ? fourcc(moov, hdlr.start + 8) : '');
  }
  for (const h of handlers) {
    if (h === 'vide' || h === 'soun') av++;
    else if (h === 'sbtl' || h === 'subt' || h === 'clcp' || (h === 'text' && !chapters)) reason ??= 'subtitles';
    else if (h === 'text') reason ??= 'chapters';
    else reason ??= 'tracks';
  }
  if (chapters) reason ??= 'chapters';
  return { av, reason };
}

async function isobmffTracks(bytes: Bytes): Promise<TrackTable> {
  for (let at = 0; at + 8 <= bytes.size;) {
    const h = await bytes.read(at, Math.min(at + 16, bytes.size));
    let size = u32(h, 0),
      head = 8;
    if (size === 1) {
      size = u32(h, 8) * 2 ** 32 + u32(h, 12);
      head = 16;
    } else if (size === 0) size = bytes.size - at;
    if (size < head) break;
    if (fourcc(h, 4) === 'moov') {
      if (size > TABLE_MAX || at + size > bytes.size) break;
      const moov = await bytes.read(at, at + size);
      bytes.pin?.(at, moov);
      return moovTracks(moov.subarray(head));
    }
    at += size;
  }
  return { av: 0, reason: 'error' };
}

// EBML：ID 与长度都是变长整数（ID 保留标记位）；长度全 1 为未知。
const EBML = 0x1a45dfa3,
  SEGMENT = 0x18538067,
  SEEKHEAD = 0x114d9b74,
  SEEK = 0x4dbb,
  SEEK_ID = 0x53ab,
  SEEK_POS = 0x53ac,
  TRACKS = 0x1654ae6b,
  TRACK_ENTRY = 0xae,
  TRACK_TYPE = 0x83,
  CHAPTERS = 0x1043a770,
  CLUSTER = 0x1f43b675;
interface Elem {
  id: number;
  /** 数据起点（相对 a）与长度（未知为 null）。 */
  start: number;
  size: number | null;
}
function vint(a: Uint8Array, at: number, keepMarker: boolean): { value: number; len: number; unknown: boolean } | null {
  const first = a[at];
  if (first == null || first === 0) return null;
  let len = 1;
  while (!(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || at + len > a.length) return null;
  let value = keepMarker ? first : first & (0xff >> len),
    ones = (first & (0xff >> len)) === 0xff >> len;
  for (let i = 1; i < len; i++) {
    value = value * 256 + a[at + i];
    if (a[at + i] !== 0xff) ones = false;
  }
  return { value, len, unknown: !keepMarker && ones };
}
function elemAt(a: Uint8Array, at: number): Elem | null {
  const id = vint(a, at, true),
    size = id && vint(a, at + id.len, false);
  if (!id || !size) return null;
  return { id: id.value, start: at + id.len + size.len, size: size.unknown ? null : size.value };
}
function* elems(a: Uint8Array, from: number, to: number): Generator<Elem> {
  for (let at = from; at < to;) {
    const e = elemAt(a, at);
    if (!e || e.size == null || e.start + e.size > to) return;
    yield e;
    at = e.start + e.size;
  }
}
const uint = (a: Uint8Array, e: Elem): number => {
  let v = 0;
  for (let i = 0; i < (e.size ?? 0); i++) v = v * 256 + a[e.start + i];
  return v;
};
/** Matroska 的 Tracks（不含元素头）里的轨道：TrackType 1 视频、2 音频、17 字幕，其余（按钮、元数据……）不剪。 */
export function matroskaTracks(tracks: Uint8Array, chapters: boolean): TrackTable {
  let av = 0,
    reason: SliceReason | null = null;
  for (const t of elems(tracks, 0, tracks.length)) {
    if (t.id !== TRACK_ENTRY) continue;
    const type = [...elems(tracks, t.start, t.start + t.size!)].find((x) => x.id === TRACK_TYPE),
      v = type ? uint(tracks, type) : 0;
    if (v === 1 || v === 2) av++;
    else if (v === 17) reason ??= 'subtitles';
    else reason ??= 'tracks';
  }
  if (chapters) reason ??= 'chapters';
  return { av, reason };
}

async function matroskaTracksOf(bytes: Bytes): Promise<TrackTable> {
  const headAt = async (at: number): Promise<Elem | null> => {
    const e = elemAt(await bytes.read(at, Math.min(at + 12, bytes.size)), 0);
    return e && { ...e, start: at + e.start };
  };
  const ebml = await headAt(0);
  if (!ebml || ebml.id !== EBML || ebml.size == null) return { av: 0, reason: 'error' };
  const seg = await headAt(ebml.start + ebml.size);
  if (!seg || seg.id !== SEGMENT) return { av: 0, reason: 'error' };
  const base = seg.start,
    end = seg.size == null ? bytes.size : Math.min(bytes.size, base + seg.size);
  let tracks: Uint8Array | null = null,
    chapters = false;
  const seeks = new Map<number, number>();
  const body = async (e: Elem): Promise<Uint8Array | null> => {
    if (e.size == null || e.size > TABLE_MAX || e.start + e.size > bytes.size) return null;
    const data = await bytes.read(e.start, e.start + e.size);
    bytes.pin?.(e.start, data);
    return data;
  };
  // Segment 里第一个 Cluster 之前的顶层元素；在那之后的 Tracks / Chapters 按 SeekHead 找。
  for (let at = base; at < end;) {
    const e = await headAt(at);
    if (!e || e.size == null || e.id === CLUSTER) break;
    if (e.id === TRACKS) tracks = await body(e);
    else if (e.id === CHAPTERS) chapters = true;
    else if (e.id === SEEKHEAD) {
      const sh = await body(e);
      if (sh)
        for (const s of elems(sh, 0, sh.length)) {
          if (s.id !== SEEK) continue;
          const kids = [...elems(sh, s.start, s.start + s.size!)],
            id = kids.find((k) => k.id === SEEK_ID),
            pos = kids.find((k) => k.id === SEEK_POS);
          if (id && pos) seeks.set(uint(sh, id), uint(sh, pos));
        }
    }
    at = e.start + e.size;
  }
  const sought = async (id: number): Promise<Elem | null> => {
    const pos = seeks.get(id),
      e = pos != null && base + pos < bytes.size ? await headAt(base + pos) : null;
    return e?.id === id ? e : null;
  };
  if (!tracks) {
    const e = await sought(TRACKS);
    tracks = e && (await body(e));
  }
  if (!chapters && (await sought(CHAPTERS))) chapters = true;
  return tracks ? matroskaTracks(tracks, chapters) : { av: 0, reason: 'error' };
}

// ---- 写 ---------------------------------------------------------------------------------------------------
/** Mediabunny 的输出攒成 Blob：顺序写的接在末尾，回头改写的（文件头的大小、索引位置等）记下来，最后按位置拼上。 */
export function blobTarget(): { writable: WritableStream<{ data: Uint8Array; position: number }>; finish(): Blob } {
  const parts: Blob[] = [],
    patches: Array<[number, Uint8Array<ArrayBuffer>]> = [];
  let pend: Uint8Array<ArrayBuffer>[] = [],
    pendSize = 0,
    size = 0;
  const push = (data: Uint8Array<ArrayBuffer>): void => {
    pend.push(data);
    pendSize += data.length;
    size += data.length;
    if (pendSize >= PART) {
      parts.push(new Blob(pend));
      pend = [];
      pendSize = 0;
    }
  };
  const writable = new WritableStream<{ data: Uint8Array; position: number }>({
    write({ data, position }) {
      if (position > size) push(new Uint8Array(position - size));
      if (position < size) {
        const n = Math.min(size - position, data.length);
        patches.push([position, data.slice(0, n)]);
        data = data.subarray(n);
      }
      if (data.length) push(data.slice());
    },
  });
  return {
    writable,
    finish() {
      let blob = new Blob([...parts, new Blob(pend)]);
      for (const [at, data] of patches) blob = new Blob([blob.slice(0, at), data, blob.slice(at + data.length)]);
      return blob;
    },
  };
}

// ---- 剪 ---------------------------------------------------------------------------------------------------
type Kind = 'isobmff' | 'matroska' | 'plain';
function outputOf(mb: typeof Mb, fmt: Mb.InputFormat): { out: Mb.OutputFormat; kind: Kind } | null {
  if (fmt instanceof mb.QuickTimeInputFormat)
    return { out: new mb.MovOutputFormat({ fastStart: false }), kind: 'isobmff' };
  if (fmt instanceof mb.Mp4InputFormat) return { out: new mb.Mp4OutputFormat({ fastStart: false }), kind: 'isobmff' };
  if (fmt instanceof mb.WebMInputFormat) return { out: new mb.WebMOutputFormat(), kind: 'matroska' };
  if (fmt instanceof mb.MatroskaInputFormat) return { out: new mb.MkvOutputFormat(), kind: 'matroska' };
  if (fmt instanceof mb.Mp3InputFormat) return { out: new mb.Mp3OutputFormat(), kind: 'plain' };
  if (fmt instanceof mb.OggInputFormat) return { out: new mb.OggOutputFormat(), kind: 'plain' };
  if (fmt instanceof mb.WaveInputFormat) return { out: new mb.WavOutputFormat(), kind: 'plain' };
  if (fmt instanceof mb.AdtsInputFormat) return { out: new mb.AdtsOutputFormat(), kind: 'plain' };
  return null;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

// 剪出的文件的 0 对应原文件的哪一刻：Mediabunny 记在 _timestampOffset（输出时间 = 输入时间 + 它）；读不到时用剪出的文件的第一个包，
// 在原文件切点附近按内容对出同一个包。
async function startOf(
  mb: typeof Mb,
  conv: Mb.Conversion,
  lead: Mb.InputTrack,
  out: Blob,
  cut: Seconds,
): Promise<Seconds> {
  const offset = (conv as unknown as { _timestampOffset?: unknown })._timestampOffset;
  if (typeof offset === 'number' && Number.isFinite(offset)) return -offset;
  const input = new mb.Input({ source: new mb.BlobSource(out), formats: mb.ALL_FORMATS });
  try {
    const track = (await input.getTracks()).find((t) => t.type === lead.type),
      first = track && (await new mb.EncodedPacketSink(track).getFirstPacket());
    if (!first) return cut;
    const sink = new mb.EncodedPacketSink(lead);
    let p = (await sink.getPacket(Math.max(0, cut - SHIFT_MAX))) ?? (await sink.getFirstPacket());
    for (let n = 0; p && n < 10000 && p.timestamp <= cut + SHIFT_MAX; n++, p = await sink.getNextPacket(p))
      if (same(p.data, first.data)) return p.timestamp - first.timestamp;
    return cut;
  } finally {
    input.dispose();
  }
}

/** 剪一个文件（见文件头）。 */
export const sliceMedia: SliceMedia = async (src, _name, a, b, signal) => {
  checkAbort(signal);
  const mb = await load(),
    bytes = src.blob ? blobBytes(src.blob) : streamBytes(src, signal),
    source = src.blob
      ? new mb.BlobSource(src.blob)
      : new mb.CustomSource({ getSize: () => src.size, read: (s, e) => bytes.read(s, e), maxCacheSize: 16 * MiB });
  const input = new mb.Input({ source, formats: mb.ALL_FORMATS });
  let conv: Mb.Conversion | null = null;
  const stop = (): void => void conv?.cancel().catch(() => {});
  signal?.addEventListener('abort', stop);
  try {
    if (!(await input.canRead())) return 'format';
    const fmt = await input.getFormat(),
      target = outputOf(mb, fmt);
    if (!target) return 'format';
    const tracks = await input.getTracks();
    if (!tracks.length) return 'format';
    if (target.kind !== 'plain') {
      const table = target.kind === 'isobmff' ? await isobmffTracks(bytes) : await matroskaTracksOf(bytes);
      if (table.reason) return table.reason;
      if (table.av > tracks.length) return 'tracks';
    }
    checkAbort(signal);
    // 切点：a 之前最近的关键帧（纯音频为 a 所在的包）。
    const videos = tracks.filter((t) => t.isVideoTrack()),
      lead = videos[0] ?? tracks[0];
    let cut = a;
    if (a > 0)
      for (const t of videos.length ? videos : [lead]) {
        const sink = new mb.EncodedPacketSink(t),
          p = videos.length
            ? await sink.getKeyPacket(a, { metadataOnly: true })
            : await sink.getPacket(a, { metadataOnly: true });
        if (p) cut = Math.min(cut, p.timestamp);
      }
    if (b != null && b <= cut) return 'error';
    const out = blobTarget();
    const output = new mb.Output({ format: target.out, target: new mb.StreamTarget(out.writable, { chunked: true }) });
    conv = await mb.Conversion.init({
      input,
      output,
      trim: { ...(a > 0 && { start: cut }), ...(b != null && { end: b }) },
      copy: { mode: 'forced', shiftTolerance: SHIFT_MAX },
      tags: (tags) => ({ ...tags, creationTime: tags.creationTime ?? null }), // 元数据原样带上，创建时间沿用原文件（没有就不写，不写成现在）
      showWarnings: false,
    });
    if (!conv.isValid || conv.discardedTracks.length) return 'tracks';
    checkAbort(signal);
    await conv.execute();
    checkAbort(signal);
    const data = out.finish(),
      start = await startOf(mb, conv, lead, data, a > 0 ? cut : 0);
    return { data, start: Math.max(0, start) } satisfies SliceOut;
  } catch (e) {
    if (signal?.aborted || isAbort(e)) throw abortError();
    return 'error';
  } finally {
    signal?.removeEventListener('abort', stop);
    input.dispose();
    bytes.close?.();
  }
};
