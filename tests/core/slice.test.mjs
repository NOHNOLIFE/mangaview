// 无损剪切（media/slice.ts）：用 Mediabunny 现场合成的微型媒体（假的 H.264 帧，带真的 avcC；AAC 包；手写的 MP3 帧），不用外部工具与真实文件；
// 有 ffmpeg 时另用它现场生成的真实编码文件补测（章节、内挂字幕、时间码轨、MP3 / Ogg / FLAC），没有时跳过这一部分。
// 验证：切点为 a 之前最近的关键帧（纯音频为 a 所在的包附近），剪出的文件的 0 对应原文件的 start（第一个包与原文件对应时刻的包相同），
// 多音轨、MKV 附件带上；内挂字幕、章节、时间码轨等退回整文件复制并给出原因；顺序流输入与随机读的结果相同；中止抛 AbortError；输出攒成 Blob 时回头改写的部分拼对。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as MB from 'mediabunny';
import { blobTarget, matroskaTracks, moovTracks, sliceMedia, streamBytes } from '../../src/media/slice.ts';

const hex = (s) => Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16));
// x264 160x120 的 avcC（SPS / PPS 是固定常量）；帧是 4 字节长度前缀的 NAL：0x65 为 IDR（关键帧），0x41 为普通片。
const AVCC = hex('0164000bffe100196764000bacd942847e5c0440000003004000000c83c50a658001000668ebe3cb22c0fdf8f800');
const FPS = 25,
  AAC_DUR = 1024 / 44100;
const frame = (key, n) => Uint8Array.from([0, 0, 0, 6, key ? 0x65 : 0x41, 0x88, n & 0xff, (n >> 8) & 0xff, 7, 1]);
const aacPacket = (track, n) => Uint8Array.from([0x21, track, n & 0xff, (n >> 8) & 0xff, 0x40]);

/** 合成一个视频：H.264（每 gop 秒一个关键帧）+ audio 条 AAC 音轨，可加字幕轨（WebVTT）与附件。 */
async function make(format, { seconds = 12, gop = 2, audio = 1, subtitle = false, attach = false } = {}) {
  const target = new MB.BufferTarget(),
    out = new MB.Output({ format, target }),
    video = new MB.EncodedVideoPacketSource('avc');
  out.addVideoTrack(video, { frameRate: FPS });
  const audios = Array.from({ length: audio }, () => {
    const s = new MB.EncodedAudioPacketSource('aac');
    out.addAudioTrack(s);
    return s;
  });
  const sub = subtitle ? new MB.TextSubtitleSource('webvtt') : null;
  if (sub) out.addSubtitleTrack(sub);
  if (attach)
    out.setMetadataTags({ raw: { 7: new MB.AttachedFile(new Uint8Array([1, 2, 3, 4]), 'font/ttf', 'font.ttf') } });
  await out.start();
  if (sub) await sub.add('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nhello\n\n00:00:06.000 --> 00:00:08.000\nworld\n');
  const vcfg = { decoderConfig: { codec: 'avc1.64000b', codedWidth: 160, codedHeight: 120, description: AVCC } },
    acfg = { decoderConfig: { codec: 'mp4a.40.2', sampleRate: 44100, numberOfChannels: 2, description: hex('1210') } };
  const frames = Math.round(seconds * FPS),
    packets = Math.floor(seconds / AAC_DUR);
  for (let i = 0, j = 0; i < frames || j < packets;) {
    if (i < frames && (j >= packets || i / FPS <= j * AAC_DUR)) {
      const key = i % (gop * FPS) === 0;
      await video.add(
        new MB.EncodedPacket(frame(key, i), key ? 'key' : 'delta', i / FPS, 1 / FPS),
        i ? undefined : vcfg,
      );
      i++;
    } else {
      for (const [k, s] of audios.entries())
        await s.add(new MB.EncodedPacket(aacPacket(k, j), 'key', j * AAC_DUR, AAC_DUR), j ? undefined : acfg);
      j++;
    }
  }
  if (sub) sub.close();
  await out.finalize();
  return new Blob([target.buffer]);
}
// MP3：MPEG-1 Layer III、128kbps、44.1kHz 的帧（每帧 417 字节、1152 个样本），内容按帧号区分。
function mp3(seconds = 12) {
  const n = Math.floor((seconds * 44100) / 1152),
    out = new Uint8Array(n * 417);
  for (let i = 0; i < n; i++) {
    out.set([0xff, 0xfb, 0x90, 0x00], i * 417);
    out[i * 417 + 40] = i & 0xff;
    out[i * 417 + 41] = (i >> 8) & 0xff;
  }
  return new Blob([out]);
}
const asSource = (blob, stream = false) =>
  stream ? { size: blob.size, stream: () => blob.stream() } : { size: blob.size, blob, stream: () => blob.stream() };

async function inspect(blob) {
  const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
  const tracks = await input.getTracks();
  return { input, tracks, tags: await input.getMetadataTags(), duration: await input.computeDuration() };
}
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// 剪出的文件的第一个包（同类型的第一条轨）与原文件里时刻 start + 它的时间戳处的包相同：start 换算对了。
async function assertAligned(src, out, start, type) {
  const a = await inspect(src),
    b = await inspect(out);
  const ta = a.tracks.find((t) => t.type === type),
    tb = b.tracks.find((t) => t.type === type);
  const first = await new MB.EncodedPacketSink(tb).getFirstPacket(),
    orig = await new MB.EncodedPacketSink(ta).getPacket(start + first.timestamp + 1e-6);
  assert.ok(orig && same(orig.data, first.data), 'first packet of the cut is the original packet at start');
  return { a, b, first };
}

test('MP4: cut at the key frame before a, ends after b, 0 maps to the cut point; random access and stream give the same', async () => {
  const src = await make(new MB.Mp4OutputFormat({ fastStart: false }), { audio: 2 });
  const got = await sliceMedia(asSource(src), 'v.mp4', 5.3, 9.1);
  assert.equal(typeof got, 'object');
  assert.equal(got.start, 4);
  const { b, first } = await assertAligned(src, got.data, got.start, 'video');
  assert.equal(first.type, 'key');
  assert.deepEqual(
    b.tracks.map((t) => t.type),
    ['video', 'audio', 'audio'],
    'every audio track is kept',
  );
  assert.ok(b.duration >= 9.1 - 4 && b.duration < 9.1 - 4 + 0.2, 'covers [cut, b]: ' + b.duration);
  const viaStream = await sliceMedia(asSource(src, true), 'v.mp4', 5.3, 9.1);
  assert.equal(viaStream.start, 4);
  assert.ok(same(new Uint8Array(await viaStream.data.arrayBuffer()), new Uint8Array(await got.data.arrayBuffer())));
});

test('MP4: open end (b null) and start at 0 (a 0)', async () => {
  const src = await make(new MB.Mp4OutputFormat({ fastStart: 'in-memory' }));
  const tail = await sliceMedia(asSource(src), 'v.mp4', 7, null);
  assert.equal(tail.start, 6);
  assert.ok(Math.abs((await inspect(tail.data)).duration - 6) < 0.1);
  const head = await sliceMedia(asSource(src), 'v.mp4', 0, 3);
  assert.equal(head.start, 0);
  assert.ok((await inspect(head.data)).duration < 3.2);
});

test('MKV: attachments go along; the start follows the shift Mediabunny applies', async () => {
  const src = await make(new MB.MkvOutputFormat(), { attach: true });
  const got = await sliceMedia(asSource(src), 'v.mkv', 5.3, 9.1);
  assert.equal(typeof got, 'object');
  assert.ok(got.start <= 4 && got.start > 3.9, 'start ' + got.start);
  const { b } = await assertAligned(src, got.data, got.start, 'video');
  const files = Object.values(b.tags.raw ?? {}).filter((v) => v instanceof MB.AttachedFile);
  assert.deepEqual(
    files.map((f) => [f.name, [...f.data]]),
    [['font.ttf', [1, 2, 3, 4]]],
  );
});

test('embedded subtitle tracks (which Mediabunny drops) are not cut', async () => {
  for (const [format, name] of [
    [new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), 'v.mp4'],
    [new MB.MkvOutputFormat(), 'v.mkv'],
  ]) {
    const src = await make(format, { subtitle: true });
    assert.equal(await sliceMedia(asSource(src), name, 5.3, 9.1), 'subtitles', name);
    assert.equal(await sliceMedia(asSource(src, true), name, 5.3, 9.1), 'subtitles', name + ' (stream)');
  }
});

test('MP3: audio only; the cut reaches back for the decoder and 0 still maps exactly', async () => {
  const src = mp3();
  for (const stream of [false, true]) {
    const got = await sliceMedia(asSource(src, stream), 'a.mp3', 5.3, 9.1);
    assert.equal(typeof got, 'object');
    assert.ok(got.start <= 5.3 && got.start > 5.3 - 1, 'start ' + got.start);
    await assertAligned(src, got.data, got.start, 'audio');
  }
});

test('unknown formats and broken data are left to whole-file copy; abort throws', async () => {
  assert.equal(await sliceMedia(asSource(new Blob([new Uint8Array(4096).fill(7)])), 'x.mp4', 1, 2), 'format');
  const src = await make(new MB.Mp4OutputFormat({ fastStart: false }));
  assert.equal(await sliceMedia(asSource(src.slice(0, src.size - 300)), 'cut.mp4', 5, 9), 'error', 'moov cut off');
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(sliceMedia(asSource(src), 'v.mp4', 5, 9, ac.signal), { name: 'AbortError' });
});

test('track tables: ISOBMFF handlers and chapters, Matroska track types and chapters', () => {
  const box = (type, ...kids) => {
    const body = kids.reduce((a, k) => [...a, ...k], []);
    const n = body.length + 8;
    return [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255, ...[...type].map((c) => c.charCodeAt(0)), ...body];
  };
  const hdlr = (h) => box('hdlr', [0, 0, 0, 0, 0, 0, 0, 0, ...[...h].map((c) => c.charCodeAt(0)), 0, 0, 0, 0]);
  const trak = (h, ...more) => box('trak', ...more, box('mdia', hdlr(h)));
  const moov = (...kids) => Uint8Array.from(kids.reduce((a, k) => [...a, ...k], []));
  assert.deepEqual(moovTracks(moov(trak('vide'), trak('soun'), trak('soun'))), { av: 3, reason: null });
  assert.deepEqual(moovTracks(moov(trak('vide'), trak('sbtl'))), { av: 1, reason: 'subtitles' });
  assert.deepEqual(moovTracks(moov(trak('vide'), trak('tmcd'))), { av: 1, reason: 'tracks' });
  assert.deepEqual(moovTracks(moov(trak('vide', box('tref', box('chap', [0, 0, 0, 2]))), trak('text'))), {
    av: 1,
    reason: 'chapters',
  });
  assert.deepEqual(moovTracks(moov(trak('soun'), box('udta', box('chpl', [0])))), { av: 1, reason: 'chapters' });
  // Matroska：TrackEntry(AE) { TrackType(83) }
  const entry = (type) => [0xae, 0x83, 0x83, 0x81, type];
  const tracks = (...types) => Uint8Array.from(types.flatMap(entry));
  assert.deepEqual(matroskaTracks(tracks(1, 2, 2), false), { av: 3, reason: null });
  assert.deepEqual(matroskaTracks(tracks(1, 17), false), { av: 1, reason: 'subtitles' });
  assert.deepEqual(matroskaTracks(tracks(1, 33), false), { av: 1, reason: 'tracks' });
  assert.deepEqual(matroskaTracks(tracks(1, 2), true), { av: 2, reason: 'chapters' });
});

test('stream input: forward reads skip, short backward reads come from what was read, earlier ones reopen', async () => {
  const data = Uint8Array.from({ length: 1 << 20 }, (_, i) => i & 255),
    blob = new Blob([data]);
  const bytes = streamBytes({ size: blob.size, stream: () => blob.stream() });
  assert.deepEqual([...(await bytes.read(10, 14))], [10, 11, 12, 13]);
  assert.deepEqual([...(await bytes.read(900000, 900004))], [...data.subarray(900000, 900004)]);
  assert.deepEqual([...(await bytes.read(899990, 899994))], [...data.subarray(899990, 899994)]);
  assert.deepEqual([...(await bytes.read(5, 8))], [5, 6, 7], 'the file head is kept');
  assert.equal(bytes.opened, 1);
  const parallel = await Promise.all([bytes.read(1000, 1002), bytes.read(500000, 500002), bytes.read(300, 301)]);
  assert.deepEqual(
    parallel.map((x) => [...x]),
    [[...data.subarray(1000, 1002)], [...data.subarray(500000, 500002)], [300 & 255]],
  );
});

test('output target: appended writes, a gap and rewrites of earlier bytes come out right', async () => {
  const t = blobTarget(),
    w = t.writable.getWriter();
  await w.write({ data: Uint8Array.from([1, 2, 3, 4]), position: 0 });
  await w.write({ data: Uint8Array.from([5, 6]), position: 4 });
  await w.write({ data: Uint8Array.from([9]), position: 8 }); // 跳过的部分补 0
  await w.write({ data: Uint8Array.from([7, 7]), position: 1 }); // 回头改写
  await w.write({ data: Uint8Array.from([8, 8, 8]), position: 7 }); // 一半改写、一半接在末尾
  await w.close();
  assert.deepEqual([...new Uint8Array(await t.finish().arrayBuffer())], [1, 7, 7, 4, 5, 6, 0, 8, 8, 8]);
});

// ---- 真实编码的文件（需要 ffmpeg）--------------------------------------------------------------------------
const ffmpeg = process.env.MV_FFMPEG || 'ffmpeg';
const hasFfmpeg = spawnSync(ffmpeg, ['-version'], { stdio: 'ignore' }).status === 0;
test(
  'real files from ffmpeg: which ones are cut and why the others are not',
  { skip: !hasFfmpeg && 'ffmpeg not found' },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mv-slice-'));
    try {
      const run = (args) => {
        const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
          cwd: dir,
          encoding: 'utf8',
        });
        assert.equal(r.status, 0, r.stderr);
      };
      const V = ['-f', 'lavfi', '-i', 'testsrc=size=96x64:rate=25:duration=10'],
        A = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=10'],
        X = ['-c:v', 'libx264', '-g', '50', '-pix_fmt', 'yuv420p', '-c:a', 'aac'];
      writeFileSync(join(dir, 's.srt'), '1\n00:00:01,000 --> 00:00:02,000\nhi\n');
      writeFileSync(join(dir, 'chap.txt'), ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=5000\ntitle=One\n');
      const cases = [
        ['plain.mp4', [...V, ...A, ...X, 'plain.mp4'], 'object'],
        ['plain.mkv', [...V, ...A, ...X, 'plain.mkv'], 'object'],
        [
          'sub.mp4',
          [...V, ...A, '-i', 's.srt', '-map', '0', '-map', '1', '-map', '2', ...X, '-c:s', 'mov_text', 'sub.mp4'],
          'subtitles',
        ],
        [
          'sub.mkv',
          [...V, ...A, '-i', 's.srt', '-map', '0', '-map', '1', '-map', '2', ...X, '-c:s', 'srt', 'sub.mkv'],
          'subtitles',
        ],
        [
          'chap.mkv',
          [...V, ...A, '-i', 'chap.txt', '-map', '0', '-map', '1', '-map_chapters', '2', ...X, 'chap.mkv'],
          'chapters',
        ],
        [
          'chap.mp4',
          [...V, ...A, '-i', 'chap.txt', '-map', '0', '-map', '1', '-map_chapters', '2', ...X, 'chap.mp4'],
          'chapters',
        ],
        ['tc.mov', [...V, ...A, ...X, '-timecode', '00:00:00:00', 'tc.mov'], 'tracks'],
        ['a.mp3', [...A, '-c:a', 'libmp3lame', 'a.mp3'], 'object'],
        ['a.ogg', [...A, '-c:a', 'libopus', 'a.ogg'], 'object'],
        ['a.flac', [...A, '-c:a', 'flac', 'a.flac'], 'format'],
      ];
      for (const [name, args, want] of cases) {
        run(args);
        const blob = new Blob([readFileSync(join(dir, name))]),
          got = await sliceMedia(asSource(blob), name, 5.3, 8);
        assert.equal(typeof got === 'string' ? got : typeof got, want, name);
        if (typeof got !== 'string')
          await assertAligned(
            blob,
            got.data,
            got.start,
            name.endsWith('.mp4') || name.endsWith('.mkv') ? 'video' : 'audio',
          );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
