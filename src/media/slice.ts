// 导出虚拟书时的音视频无损剪切（Mediabunny 按需动态加载，不碰 DOM）。
import type * as Mb from 'mediabunny';
import type { SliceMedia, SliceOut, SliceReason, SliceSource } from '../core/exportrun.ts';
import type { Seconds } from '../types/model.ts';

const load = (): Promise<typeof Mb> => import('mediabunny');
const MiB = 1024 * 1024;
const BACK = 16 * MiB;
/** 轨道表（moov / Tracks）读取上限：更大当作读不出以控制内存。 */
const TABLE_MAX = 64 * MiB;
/** MP3 等无时间戳格式需往前带预热包，允许平移的最大秒数。 */
const SHIFT_MAX = 2;
const PART = 8 * MiB;

const abortError = (): DOMException => new DOMException('', 'AbortError');
const isAbort = (e: unknown): boolean => (e as { name?: string } | null)?.name === 'AbortError';
const checkAbort = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw abortError();
};

export interface Bytes {
  readonly size: number;
  read(start: number, end: number): Promise<Uint8Array>;
  pin?(at: number, data: Uint8Array): void;
  close?(): void;
}
/** Mediabunny 会反复读取文件头，顺序流常驻缓存开头 256 KiB。 */
const HEAD = 256 * 1024;
export const blobBytes = (blob: Blob): Bytes => ({
  size: blob.size,
  read: async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()),
});
/** 顺序流上的随机读：往回读依次从 BACK 窗口、文件头 HEAD 与 pin 中取，均未命中才重开流；opened 供测试断言。 */
export function streamBytes(src: SliceSource, signal?: AbortSignal): Bytes & { opened: number } {
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null,
    pos = 0,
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
      // 仅淘汰早于本次读取起点且超出 BACK 缓冲的旧块。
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

export interface TrackTable {
  av: number;
  reason: SliceReason | null;
}
const u32 = (a: Uint8Array, at: number): number =>
  ((a[at] << 24) | (a[at + 1] << 16) | (a[at + 2] << 8) | a[at + 3]) >>> 0;
const fourcc = (a: Uint8Array, at: number): string => String.fromCharCode(a[at], a[at + 1], a[at + 2], a[at + 3]);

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

/** 仅允许 vide/soun；含字幕/章节/时间码等轨道时整文件复制，以免 Mediabunny 静默丢弃。 */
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
  // 扫描首个 Cluster 之前的顶层元素；其后的 Tracks / Chapters 再按 SeekHead 查找。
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

/** 顺序写入攒成 Blob，回头改写头/索引位置的写入最后按偏移拼合。 */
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

// 输出 0 点优先读取 Mediabunny 内部 _timestampOffset，读不到时再按首包内容在切点附近比对。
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
      tags: (tags) => ({ ...tags, creationTime: tags.creationTime ?? null }), // 沿用原创建时间，缺省时传 null 不写入当前时间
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
