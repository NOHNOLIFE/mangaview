// 导出书籍的 ZIP 写入（src/pack/zipwrite.ts）与增量 CRC-32（src/pack/crypto.ts）：写出的包用 openZip 读回逐字节相等、全部条目为 direct；
// UTF-8 文件名与修改时间；两种写法（sink 有 writeAt 时回填本地头的 CRC、没有数据描述符；没有时用数据描述符）；ZIP64（把 ZIP_LIMITS 改小覆盖，不造 4GB 文件）；中止、长短不符、读写出错后 writer 作废、不 close sink；并发调用被拒。
// 'pack' 数据源的 openRaw 接到 zipWriter 的整条路（压缩包书 → 导出为只存储的包）也在这里。样本由 tests/packfix.mjs 现场生成。
import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32 as zcrc } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { zipWriter, ZIP_LIMITS } from '../../src/pack/zipwrite.ts';
import { crc32 } from '../../src/pack/crypto.ts';
import { openZip } from '../../src/pack/zip.ts';
import { createPackProvider } from '../../src/pack/provider.ts';
import { HEAD_BYTES } from '../../src/core/match.ts';
import { makeZip, lines } from '../packfix.mjs';

// 内存里的 WriteSink：记下写入的字节与 close / abort；at 为真时带 writeAt（回填写法），否则只能顺序写（数据描述符写法）。
function memSink({ at = false } = {}) {
  let buf = Buffer.alloc(0);
  const log = { writes: 0, patches: [], closed: false, aborted: false },
    sink = {
      async write(chunk) {
        assert.ok(!log.closed && !log.aborted, 'no write after close / abort');
        log.writes++;
        buf = Buffer.concat([buf, Buffer.from(chunk)]);
      },
      async close() {
        log.closed = true;
      },
      async abort() {
        log.aborted = true;
      },
    };
  if (at)
    sink.writeAt = async (position, data) => {
      assert.ok(!log.closed && !log.aborted && position + data.length <= buf.length, 'writeAt inside what was written');
      log.patches.push([position, data.length]);
      buf.set(data, position);
    };
  return { log, sink, bytes: () => buf };
}
const MODES = [
  ['数据描述符', false],
  ['回填 CRC', true],
];
// 按 size 字节一块交出 buf 的流；记下是否被取消。
function chunked(buf, size = 1000) {
  const state = { cancelled: false, pulls: 0 };
  let pos = 0;
  const stream = new ReadableStream(
    {
      pull(ctl) {
        state.pulls++;
        if (pos >= buf.length) return ctl.close();
        ctl.enqueue(new Uint8Array(buf.subarray(pos, pos + size)));
        pos += size;
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, state };
}
const u16 = (b, i) => b.readUInt16LE(i),
  u32 = (b, i) => b.readUInt32LE(i);
async function readBack(buf) {
  const r = await openZip([new Blob([buf])]),
    out = new Map();
  for (const e of r.index.entries) {
    const src = await r.open(e);
    out.set(e.path, { entry: e, data: Buffer.from(await src.read(0, src.size)) });
  }
  return out;
}
// 中央目录里的各条目：[路径, 标志, CRC, 本地头偏移的原始字段, 扩展字段的 id 列表]。
function central(buf) {
  const e = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])),
    n = u16(buf, e + 10),
    list = [];
  let p = u32(buf, e + 16);
  if (p === 0xffffffff) {
    const l = e - 20,
      at = Number(buf.readBigUInt64LE(l + 8));
    p = Number(buf.readBigUInt64LE(at + 48));
  }
  for (let i = 0; i < (n === 0xffff ? Infinity : n) && u32(buf, p) === 0x02014b50; i++) {
    const nl = u16(buf, p + 28),
      xl = u16(buf, p + 30),
      ids = [];
    for (let x = p + 46 + nl; x < p + 46 + nl + xl; x += 4 + u16(buf, x + 2)) ids.push(u16(buf, x));
    list.push({
      path: buf.subarray(p + 46, p + 46 + nl).toString('utf8'),
      flags: u16(buf, p + 8),
      method: u16(buf, p + 10),
      crc: u32(buf, p + 16),
      need: u16(buf, p + 6),
      offset: u32(buf, p + 42),
      ids,
    });
    p += 46 + nl + xl + u16(buf, p + 32);
  }
  return list;
}

test('crc32：与 zlib 一致；可分段增量计算', () => {
  for (const n of [0, 1, 7, 8, 9, 63, 64, 1000, 65537]) {
    const b = randomBytes(n),
      k = n >> 1;
    assert.equal(crc32(b), zcrc(b), 'n=' + n);
    assert.equal(crc32(b.subarray(k), crc32(b.subarray(0, k))), zcrc(b), 'incremental n=' + n);
  }
});

for (const [mode, at] of MODES)
  test(`写出只存储的包（${mode}）：openZip 读回逐字节相等、全部 direct；中文名、子目录、空文件、多块流；UTF-8 标志、CRC、修改时间；size 与 head`, async () => {
    const big = lines(300000), // 3MB，分多块交出
      mtime = new Date(2024, 5, 7, 8, 9, 11, 500).getTime();
    const items = [
      ['作品/第1话/001.jpg', randomBytes(5000)],
      ['作品/第1话/002 空.png', Buffer.alloc(0)],
      ['作品/视频.mp4', big],
      ['作品/视频.ja.srt', Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nこんにちは\n')],
    ];
    const { sink, log, bytes } = memSink({ at }),
      w = zipWriter(sink);
    for (const [path, data] of items) await w.add(path, data.length, mtime, chunked(data, 64 * 1024).stream);
    assert.equal(log.closed, false, 'finish 之前不 close');
    const { size, head } = await w.finish();
    assert.ok(log.closed && !log.aborted);
    const buf = bytes();
    assert.equal(size, buf.length);
    assert.deepEqual(Buffer.from(head), buf.subarray(0, HEAD_BYTES), 'head 为写出的前 64KB');
    assert.equal(head.length, HEAD_BYTES);
    const back = await readBack(buf);
    assert.deepEqual(
      [...back.keys()],
      items.map(([p]) => p),
    );
    for (const [path, data] of items) {
      const { entry, data: got } = back.get(path);
      assert.equal(entry.access, 'direct', path);
      assert.equal(entry.encrypted, false);
      assert.equal(entry.size, data.length);
      assert.deepEqual(got, data, path);
      assert.equal(entry.lastModified, Math.floor(mtime / 1000) * 1000, '扩展时间戳：精确到秒');
    }
    const cd = central(buf);
    for (const [i, c] of cd.entries()) {
      assert.equal(c.method, 0);
      assert.equal(c.flags, at ? 0x0800 : 0x0808, at ? 'UTF-8，不置标志位 3' : '数据描述符 + UTF-8');
      assert.equal(c.crc, zcrc(items[i][1]), c.path);
      assert.equal(c.need, 20);
      assert.deepEqual(c.ids, [0x5455]);
      const at0 = c.offset,
        data = items[i][1],
        start = at0 + 30 + u16(buf, at0 + 26) + u16(buf, at0 + 28),
        d = start + data.length,
        local = [u32(buf, at0), u16(buf, at0 + 6), u32(buf, at0 + 14), u32(buf, at0 + 18), u32(buf, at0 + 22)];
      if (at) {
        // 本地头：已知的大小与回填的 CRC；数据之后紧接下一个本地头（或中央目录），没有数据描述符
        assert.deepEqual(local, [0x04034b50, 0x0800, c.crc, data.length, data.length], c.path);
        assert.ok([0x04034b50, 0x02014b50].includes(u32(buf, d)), '没有数据描述符');
      } else {
        // 本地头：CRC 与大小为 0，数据之后是带签名的 16 字节数据描述符
        assert.deepEqual(local, [0x04034b50, 0x0808, 0, 0, 0]);
        assert.deepEqual(
          [u32(buf, d), u32(buf, d + 4), u32(buf, d + 8), u32(buf, d + 12)],
          [0x08074b50, c.crc, data.length, data.length],
        );
      }
    }
    if (at) assert.equal(log.patches.length, items.length, '每个条目回填一次 CRC');
    // 空包也合法
    const empty = memSink(),
      e = await zipWriter(empty.sink).finish();
    assert.equal(e.size, 22);
    assert.equal((await openZip([new Blob([empty.bytes()])])).index.entries.length, 0);
  });

for (const [mode, at] of MODES)
  test(`ZIP64（${mode}）：条目大小、偏移、条目数超过界限时写 ZIP64 字段与结束记录，openZip 照样读回`, async (t) => {
    const saved = { ...ZIP_LIMITS };
    t.after(() => Object.assign(ZIP_LIMITS, saved));
    assert.deepEqual(saved, { zip64: 0xffffffff, entries: 0xffff });
    Object.assign(ZIP_LIMITS, { zip64: 1000, entries: 3 });
    const items = [
      ['a.jpg', randomBytes(200)], // 小、偏移 0
      ['b.mp4', randomBytes(3000)], // 大小超界
      ['c.jpg', randomBytes(10)], // 偏移超界
      ['d.jpg', randomBytes(20)],
    ];
    const { sink, bytes } = memSink({ at }),
      w = zipWriter(sink);
    for (const [path, data] of items) await w.add(path, data.length, Date.now(), chunked(data, 700).stream);
    const { size } = await w.finish(),
      buf = bytes();
    assert.equal(size, buf.length);
    const back = await readBack(buf);
    for (const [path, data] of items) {
      assert.equal(back.get(path).entry.access, 'direct');
      assert.deepEqual(back.get(path).data, data, path);
    }
    const cd = central(buf);
    assert.deepEqual(
      cd.map((c) => [c.path, c.need, c.ids, c.offset === 0xffffffff]),
      [
        ['a.jpg', 20, [0x5455], false],
        ['b.mp4', 45, [0x0001, 0x5455], false],
        ['c.jpg', 45, [0x0001, 0x5455], true],
        ['d.jpg', 45, [0x0001, 0x5455], true],
      ],
    );
    // 大条目的本地头：版本 45、大小字段全 1、带 0x0001；描述符写法里数据描述符的大小为 8 字节
    const b = buf.indexOf(Buffer.from('b.mp4')) - 30;
    assert.deepEqual(
      [u32(buf, b), u16(buf, b + 4), u32(buf, b + 18), u32(buf, b + 22)],
      [0x04034b50, 45, 0xffffffff, 0xffffffff],
    );
    const bStart = b + 30 + u16(buf, b + 26) + u16(buf, b + 28),
      bd = bStart + 3000;
    assert.equal(u16(buf, b + 30 + 5), 0x0001);
    const x = b + 30 + 5 + 4; // 0x0001 里的两个 8 字节大小
    if (at) {
      // 回填写法：0x0001 里是真实大小，本地头 CRC 已回填，没有数据描述符
      assert.deepEqual([Number(buf.readBigUInt64LE(x)), Number(buf.readBigUInt64LE(x + 8))], [3000, 3000]);
      assert.equal(u32(buf, b + 14), cd[1].crc);
      assert.equal(u32(buf, bd), 0x04034b50, '紧接下一个本地头');
    } else {
      assert.deepEqual([Number(buf.readBigUInt64LE(x)), Number(buf.readBigUInt64LE(x + 8))], [0, 0]);
      assert.deepEqual(
        [u32(buf, bd), Number(buf.readBigUInt64LE(bd + 8)), Number(buf.readBigUInt64LE(bd + 16))],
        [0x08074b50, 3000, 3000],
      );
    }
    // 结束记录：EOCD64 + 定位记录 + EOCD（条目数、中央目录偏移为全 1）
    const e = buf.length - 22;
    assert.equal(u32(buf, e - 20), 0x07064b50);
    assert.equal(u32(buf, e - 20 - 56), 0x06064b50);
    assert.deepEqual([u16(buf, e + 10), u32(buf, e + 16)], [0xffff, 0xffffffff]);
  });

test('中止与失败：抛 AbortError / NotReadableError，取消源流，之后的 add / finish 抛 InvalidStateError，不 close sink；并发的 add 被拒', async () => {
  // 读到一半中止
  {
    const { sink, log } = memSink(),
      w = zipWriter(sink),
      ac = new AbortController(),
      data = randomBytes(10000);
    let n = 0;
    const src = new ReadableStream({
      pull(ctl) {
        if (++n === 3) ac.abort();
        ctl.enqueue(new Uint8Array(data.subarray((n - 1) * 1000, n * 1000)));
      },
    });
    await assert.rejects(w.add('x.jpg', data.length, 0, src, ac.signal), { name: 'AbortError' });
    const writes = log.writes;
    await assert.rejects(w.add('y.jpg', 1, 0, chunked(Buffer.from('y')).stream), { name: 'InvalidStateError' });
    await assert.rejects(w.finish(), { name: 'InvalidStateError' });
    assert.equal(log.writes, writes, '中止后不再写');
    assert.equal(log.closed, false);
  }
  // 慢的读取：中止时不等它
  {
    const w = zipWriter(memSink().sink),
      ac = new AbortController(),
      src = new ReadableStream({ pull: () => new Promise(() => {}) });
    const p = w.add('slow.mp4', 10, 0, src, ac.signal);
    setTimeout(() => ac.abort(), 20);
    await assert.rejects(p, { name: 'AbortError' });
  }
  // 已经中止的 signal：不写任何东西、取消源流
  {
    const { sink, log } = memSink(),
      ac = new AbortController(),
      c = chunked(Buffer.from('abc'));
    ac.abort();
    await assert.rejects(zipWriter(sink).add('a.jpg', 3, 0, c.stream, ac.signal), { name: 'AbortError' });
    assert.equal(log.writes, 0);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(c.state.cancelled, true);
  }
  // 长短与 size 不符
  for (const [size, data] of [
    [10, Buffer.from('short')],
    [3, Buffer.from('longer')],
  ]) {
    for (const at of [false, true]) {
      const m = memSink({ at }),
        w = zipWriter(m.sink);
      await assert.rejects(w.add('a.jpg', size, 0, chunked(data, 2).stream), { name: 'NotReadableError' });
      assert.deepEqual(m.log.patches, [], '不回填');
      await assert.rejects(w.finish(), { name: 'InvalidStateError' });
    }
  }
  // 源流出错：原样抛出
  {
    const w = zipWriter(memSink().sink),
      src = new ReadableStream({ pull: (ctl) => ctl.error(new DOMException('gone', 'NotFoundError')) });
    await assert.rejects(w.add('a.jpg', 3, 0, src), { name: 'NotFoundError' });
  }
  // 写出错：原样抛出
  {
    const w = zipWriter({
      write: async () => {
        throw new DOMException('disk full', 'QuotaExceededError');
      },
      close: async () => {},
      abort: async () => {},
    });
    await assert.rejects(w.add('a.jpg', 3, 0, chunked(Buffer.from('abc')).stream), { name: 'QuotaExceededError' });
  }
  // 上一个 add 没结束就调用下一个
  {
    const w = zipWriter(memSink().sink),
      gate = Promise.withResolvers(),
      src = new ReadableStream({
        async pull(ctl) {
          await gate.promise;
          ctl.enqueue(new Uint8Array([1]));
          ctl.close();
        },
      });
    const first = w.add('a.jpg', 1, 0, src);
    await assert.rejects(w.add('b.jpg', 1, 0, chunked(Buffer.from('b')).stream), { name: 'InvalidStateError' });
    gate.resolve();
    await first;
    assert.equal((await w.finish()).size > 0, true, '被拒的并发调用不影响进行中的那个');
  }
});

// ---- 'pack' 数据源的 openRaw ------------------------------------------------------------------------------
const ref = (name, buf, mtime = 5000) => ({ kind: 'file', name, buf, mtime });
function packProvider(passwords = []) {
  const log = { asked: 0 };
  const p = createPackProvider({
    getFile: async (r) => new File([r.buf], r.name, { lastModified: r.mtime }),
    cache: async () => null,
    stream: { url: () => null },
    password: async () => (log.asked++, passwords),
  });
  return { p, log };
}
async function bookIn(p, r) {
  const groups = [];
  for await (const g of p.scanEntries([r])) groups.push(g);
  return groups.map((g) => ({
    id: 'b-' + g.title,
    title: g.title,
    sources: [{ key: '', title: g.title, locator: g.locator, file: g.file }],
    pages: g.pages,
  }));
}
const drain = async (s) => Buffer.from(await new Response(s).arrayBuffer());

test('pack openRaw：direct、deflate、加密（AES / ZipCrypto）都给解压后的整份内容；每次 stream() 新开；未解锁 PasswordError；不支持的方法 NotReadableError', async () => {
  const video = lines(50000),
    zip = makeZip(
      [
        { name: 'B/001.jpg', data: 'JPEG-1' },
        { name: 'B/002.mp4', data: video, method: 'deflate' },
        { name: 'B/003.png', data: 'AES-STORED', enc: 'aes', password: 'pw' },
        { name: 'B/004.mkv', data: video, enc: 'zipcrypto', method: 'deflate', password: 'pw' },
        { name: 'B/005.jpg', data: 'x', method: 'bzip2' },
      ],
      {},
    );
  const { p } = packProvider(['pw']),
    [book] = await bookIn(p, ref('C.cbz', zip)),
    pg = (n) => book.pages.find((x) => x.name === n);
  const want = {
    '001.jpg': Buffer.from('JPEG-1'),
    '002.mp4': video,
    '003.png': Buffer.from('AES-STORED'),
    '004.mkv': video,
  };
  for (const [name, data] of Object.entries(want)) {
    const raw = await p.openRaw(book, pg(name));
    assert.deepEqual([raw.name, raw.size], [name, data.length]);
    assert.deepEqual(await drain(raw.stream()), data, name);
    assert.deepEqual(await drain(raw.stream()), data, name + ' again');
  }
  await assert.rejects(p.openRaw(book, pg('005.jpg')), { name: 'NotReadableError' });
  await assert.rejects(p.openRaw(book, { name: 'none.jpg' }), { name: 'NotFoundError' });
  const locked = packProvider(['wrong']),
    [b2] = await bookIn(locked.p, ref('C.cbz', zip));
  await assert.rejects(
    locked.p.openRaw(
      b2,
      b2.pages.find((x) => x.name === '003.png'),
    ),
    { name: 'PasswordError' },
  );
  // 中止
  const ac = new AbortController(),
    raw = await p.openRaw(book, pg('002.mp4'), { signal: ac.signal }),
    rd = raw.stream().getReader();
  await rd.read();
  ac.abort();
  await assert.rejects(
    (async () => {
      for (;;) if ((await rd.read()).done) break;
    })(),
    { name: 'AbortError' },
  );
});

test('压缩包书经 openRaw + zipWriter 导出为只存储的包：读回逐字节相等、全部 direct', async () => {
  const video = lines(80000),
    zip = makeZip([
      { name: 'B/001.jpg', data: 'JPEG-1' },
      { name: 'B/中文 002.png', data: 'PNG-2'.repeat(500), method: 'deflate' },
      { name: 'B/ep/ep1.mp4', data: video, method: 'deflate' },
    ]);
  const { p } = packProvider(),
    books = await bookIn(p, ref('C.cbz', zip)),
    { sink, bytes } = memSink(),
    w = zipWriter(sink),
    want = new Map();
  for (const book of books)
    for (const page of book.pages) {
      const raw = await p.openRaw(book, page),
        path = (book.sources[0].locator.uri + '/' + page.name).replace(/^B\//, '');
      await w.add(path, raw.size, page.lastModified ?? 0, raw.stream());
      want.set(path, Buffer.from(await new Response((await p.openRaw(book, page)).stream()).arrayBuffer()));
    }
  await w.finish();
  const back = await readBack(bytes());
  assert.deepEqual([...back.keys()], ['001.jpg', '中文 002.png', 'ep/ep1.mp4']);
  for (const [path, data] of want) {
    assert.equal(back.get(path).entry.access, 'direct');
    assert.deepEqual(back.get(path).data, data);
  }
  assert.deepEqual(back.get('ep/ep1.mp4').data, video);
});
