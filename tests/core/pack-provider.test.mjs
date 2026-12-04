// 'pack' 数据源（src/pack/provider.ts + 边解压边播放的 src/pack/slices.ts）：扫描（虚拟目录树上复用 core 的 scan、字幕与 .pbf 配对）、分卷与缺卷（跨卷包按文件尾记录列出缺的卷）、
// 导入时数出压缩存储的大视频与不支持的压缩方法、读取（openImage / openText / stat / openHead）、openMedia 的各个分支（direct、切片来源、不为播放而打开只读不写且大条目不打开、
// 带 pack 信息、没有流式地址、不支持的压缩方法、包文件读不到时不带 pack）、切片（前沿续解并写切片、往回由切片回应不重开、切片没了才重开、重开后的提供者照样命中、
// 解码出错 broken）、密码候选、包变了重建索引并作废缓存、打开的包按 LRU 关闭。解压缓存与流式地址用替身；样本由 tests/packfix.mjs 现场生成。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPackProvider, PACK_LIMITS } from '../../src/pack/provider.ts';
import { SLICES } from '../../src/pack/slices.ts';
import { openZip } from '../../src/pack/zip.ts';
import { packFingerprint, packIdentity } from '../../src/pack/fingerprint.ts';
import { makeZip, split, lines } from '../packfix.mjs';

const ref = (name, buf, mtime = 5000) => ({ kind: 'file', name, buf, mtime });
// 切片缓存的替身：键为「包 + 条目 + 偏移」。
function memCache({ max = Infinity } = {}) {
  const files = new Map(),
    log = { put: [], drop: [], holds: 0, released: 0, gets: 0, guards: 0, unguards: 0 };
  const cache = {
    async get(p, e, off) {
      log.gets++;
      return files.get(p + '\n' + e + '\n' + off) ?? null;
    },
    async put(p, e, off, data) {
      if (data.size > max) return false;
      files.set(p + '\n' + e + '\n' + off, new File([await data.arrayBuffer()], 'slice'));
      log.put.push(e + '@' + off);
      return true;
    },
    guard() {
      log.guards++;
      return () => log.unguards++;
    },
    hold() {
      log.holds++;
      return () => log.released++;
    },
    async drop(p) {
      log.drop.push(p);
      for (const k of [...files.keys()]) if (k.startsWith(p + '\n')) files.delete(k);
    },
    packs: async () => [],
    usage: async () => 0,
    clear: async () => files.clear(),
  };
  return { cache, files, log };
}
// open 包一层：数出每个条目新开顺序流（解码器）的次数；broken 为真时顺序流交出第一块后出错（解码出错）。
function setup({ cache = memCache(), stream = true, passwords = [], getFile } = {}) {
  const log = { urls: 0, released: 0, asked: 0, changed: [], broken: [], srcs: [], streams: 0 },
    on = { stream, broken: false };
  const p = createPackProvider({
    getFile: getFile ?? (async (r) => new File([r.buf], r.name, { lastModified: r.mtime })),
    cache: async () => cache?.cache ?? null,
    stream: {
      url(src, info) {
        if (!on.stream) return null;
        log.urls++;
        log.srcs.push(src);
        return { url: 'stream:' + info.name + ':' + src.access, release: () => log.released++ };
      },
    },
    password: async () => (log.asked++, passwords),
    changed: (src, fp) => log.changed.push(fp),
    broken: (src) => log.broken.push(src),
    async open(parts, o) {
      const r = await openZip(parts, o);
      return {
        ...r,
        index: r.index,
        async open(e, pw) {
          const bs = await r.open(e, pw);
          return {
            ...bs,
            stream(s, sig) {
              log.streams++;
              const real = bs.stream(s, sig);
              if (!on.broken) return real;
              const rd = real.getReader();
              let n = 0;
              return new ReadableStream({
                async pull(c) {
                  if (n++) return c.error(new TypeError('bad deflate data'));
                  const x = await rd.read();
                  if (x.done) c.close();
                  else c.enqueue(x.value);
                },
              });
            },
          };
        },
      };
    },
  });
  return { p, log, on, cache };
}
async function scanAll(p, refs, opts = {}) {
  const out = [];
  for await (const g of p.scanEntries(refs, opts)) out.push(g);
  return out;
}
const bookOf = (g) => ({
  id: 'b1',
  title: g.title,
  sources: [{ key: '', title: g.title, locator: g.locator, file: g.file }],
  pages: g.pages,
});
const page = (book, name) => book.pages.find((x) => x.name === name);
const bytesOf = async (blob) => Buffer.from(await blob.arrayBuffer());

const video = lines(3000); // 30KB
const fixture = () =>
  makeZip([
    { name: 'Book/001.jpg', data: 'JPEG-1' },
    { name: 'Book/002.png', data: 'PNG-2'.repeat(20), method: 'deflate' },
    { name: 'Book/notes.txt', data: 'kept in index' },
    { name: 'Book/ep/ep1.mp4', data: video },
    { name: 'Book/ep/ep2.mkv', data: video, method: 'deflate' },
    { name: 'Book/ep/ep2.srt', data: '1\n00:00:01,000 --> 00:00:02,000\nhello\n', method: 'deflate' },
    { name: 'Book/ep/ep1.pbf', data: '[Bookmark]\n' },
    { name: '__MACOSX/Book/._001.jpg', data: 'junk' },
  ]);

test('scanEntries：每个直接含内容的目录一组，带 locator 与 file，没有 dir；旁挂字幕与 .pbf 已配对', async () => {
  const { p } = setup(),
    buf = fixture(),
    r = ref('Comic.cbz', buf);
  const groups = await scanAll(p, [r, { kind: 'file', name: 'cover.jpg' }]);
  const fp = await packFingerprint('Comic.cbz', new Blob([buf]));
  assert.deepEqual(
    groups.map((g) => [g.title, g.path, g.locator.uri, g.pages.map((x) => x.name)]),
    [
      ['Book', 'Comic/Book', 'Book', ['001.jpg', '002.png']],
      ['ep', 'Comic/Book/ep', 'Book/ep', ['ep1.mp4', 'ep2.mkv']],
    ],
  );
  for (const g of groups) {
    assert.equal(g.dir, undefined);
    assert.deepEqual(g.locator, { provider: 'pack', uri: g.locator.uri, fingerprint: fp });
    assert.deepEqual(g.file, [r]);
    assert.equal(g.encrypted, undefined);
  }
  const ep = groups[1];
  assert.deepEqual(ep.pages.find((x) => x.name === 'ep1.mp4').pbf, { file: 'ep1.pbf' });
  assert.deepEqual(ep.pages.find((x) => x.name === 'ep2.mkv').subs, [{ file: 'ep2.srt' }]);
  assert.deepEqual(await p.listSource(bookOf(ep).sources[0], false), {
    names: ['ep1.mp4', 'ep2.mkv'],
    pbf: ['ep1.pbf'],
    subs: ['ep2.srt'],
  });
});

test('分卷：按卷序组成一个包；缺卷与坏包记进 packIssues，不产出组', async () => {
  const { p } = setup();
  const parts = split(
    makeZip([
      { name: '01.jpg', data: 'A'.repeat(3000) },
      { name: '02.jpg', data: 'B'.repeat(3000) },
    ]),
    2000,
  );
  const refs = parts.map((b, i) => ref('Vol.zip.' + String(i + 1).padStart(3, '0'), b));
  const groups = await scanAll(p, [...refs].reverse());
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title, 'Vol');
  assert.deepEqual(groups[0].file, refs, '按卷序');
  const book = bookOf(groups[0]);
  assert.equal((await bytesOf((await p.openImage(book, page(book, '02.jpg'))).blob)).toString(), 'B'.repeat(3000));
  const issues = [];
  assert.deepEqual(
    await scanAll(p, [refs[0], refs[2], ref('bad.zip', Buffer.from('nope'))], { packIssues: issues }),
    [],
  );
  assert.deepEqual(issues, [
    { name: 'Vol.zip', missing: ['Vol.zip.002'] },
    { name: 'bad.zip', error: 'NotReadableError' },
  ]);
});

test('缺卷：跨卷包按文件尾记录的卷数列出缺的 .zNN（含只拖入 .zip）；按字节切的缺尾卷记为错误', async () => {
  const { p } = setup();
  const span = makeZip(
      [
        { name: '01.jpg', data: 'A'.repeat(3000) },
        { name: '02.jpg', data: 'B'.repeat(3000) },
      ],
      { span: 2000 },
    ),
    zs = span.map((b, i) => ref(i < span.length - 1 ? 'M.z0' + (i + 1) : 'M.zip', b));
  assert.equal(zs.length, 4);
  const issues = [];
  await scanAll(p, [zs[0], zs[1], zs[3]], { packIssues: issues });
  await scanAll(p, [zs[3]], { packIssues: issues });
  const parts = split(makeZip([{ name: '01.jpg', data: 'A'.repeat(5000) }]), 2000);
  await scanAll(
    p,
    parts.slice(0, -1).map((b, i) => ref('S.zip.00' + (i + 1), b)),
    { packIssues: issues },
  );
  assert.deepEqual(issues, [
    { name: 'M.zip', missing: ['M.z03'] },
    { name: 'M.zip', missing: ['M.z01', 'M.z02', 'M.z03'] },
    { name: 'S.zip', error: 'NotReadableError' },
  ]);
});

test('导入时数出压缩存储且大于 bigMedia 的视频（big）与不支持的压缩方法的音视频（unsupported）；direct、小的、音频不算大视频', async (t) => {
  const big = PACK_LIMITS.bigMedia;
  PACK_LIMITS.bigMedia = 1000;
  t.after(() => (PACK_LIMITS.bigMedia = big));
  assert.equal(big, 5 * 1024 ** 3);
  const buf = makeZip([
    { name: 'a.mp4', data: video, method: 'deflate' },
    { name: 'b.mp3', data: video, method: 'deflate' },
    { name: 'c.mp4', data: video },
    { name: 'd.mp4', data: 'small', method: 'deflate' },
    { name: 'e.txt', data: video, method: 'deflate' },
    { name: 'f.mkv', data: video, method: 'bzip2' },
    { name: 'g.flac', data: 'x', method: 'bzip2' },
    { name: 'h.txt', data: 'x', method: 'bzip2' },
  ]);
  const { p } = setup({ cache: null }),
    issues = [];
  assert.equal((await scanAll(p, [ref('V.zip', buf)], { packIssues: issues })).length, 1);
  assert.deepEqual(issues, [{ name: 'V.zip', big: 1, unsupported: 2 }], 'Without a cache too');
  const quiet = [];
  await scanAll(setup().p, [ref('W.zip', makeZip([{ name: 'a.mp4', data: 'small', method: 'deflate' }]))], {
    packIssues: quiet,
  });
  assert.deepEqual(quiet, []);
});

test('读取：openImage（direct 切片 / deflate 读进内存）、openText、stat、openHead', async () => {
  const { p } = setup(),
    [root, ep] = await scanAll(p, [ref('Comic.zip', fixture(), 7000)]);
  const book = bookOf(root),
    epb = bookOf(ep);
  const img = await p.openImage(book, page(book, '001.jpg'));
  assert.equal(img.kind, 'blob');
  assert.equal(img.blob.type, 'image/jpeg');
  assert.equal((await bytesOf(img.blob)).toString(), 'JPEG-1');
  assert.equal(img.size, 6);
  assert.equal(img.stamp, img.lastModified + ':6');
  const png = await p.openImage(book, page(book, '002.png'));
  assert.equal((await bytesOf(png.blob)).toString(), 'PNG-2'.repeat(20));
  const sub = await p.openText(epb, page(epb, 'ep2.mkv'), { kind: 'sub', file: 'ep2.srt' });
  assert.match(Buffer.from(await sub.bytes()).toString(), /hello/);
  const pbf = await p.openText(epb, page(epb, 'ep1.mp4'), { kind: 'pbf' });
  assert.equal(Buffer.from(await pbf.bytes()).toString(), '[Bookmark]\n');
  assert.equal(await p.openText(epb, page(epb, 'ep2.mkv'), { kind: 'pbf' }), null);
  await assert.rejects(p.openText(epb, page(epb, 'ep2.mkv'), { kind: 'sub', file: 'none.srt' }), {
    name: 'NotFoundError',
  });
  const st = await p.stat(epb, page(epb, 'ep2.mkv'));
  assert.equal(st.size, video.length, '解压后的大小');
  assert.ok(Number.isFinite(st.lastModified));
  const head = await p.openHead(epb, page(epb, 'ep2.mkv'), 64);
  assert.deepEqual(Buffer.from(await head.bytes()), video.subarray(0, 64));
  await assert.rejects(p.openImage(book, { name: 'missing.jpg' }), { name: 'NotFoundError' });
});

const fp1 = (g) => g.locator.fingerprint;
const sliced = (log) => log.srcs.at(-1);
const settle = async (cond) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
};

test('openMedia：direct → 切片 URL；要解压的 → 流式地址 + 切片来源，带 pack；不为播放而打开只读不写、大条目不打开', async (t) => {
  const size = SLICES.size;
  SLICES.size = 4000;
  t.after(() => (SLICES.size = size));
  const { p, log, cache } = setup(),
    [, ep] = await scanAll(p, [ref('Comic.zip', fixture())]),
    book = bookOf(ep);
  const direct = await p.openMedia(book, page(book, 'ep1.mp4'));
  assert.match(direct.url(), /^blob:/);
  assert.equal(direct.url(), direct.url(), 'url() 幂等');
  direct.release();
  direct.release();
  assert.equal(log.urls, 0);
  assert.equal(direct.pack, undefined, 'direct 不带 pack');
  const peek = await p.openMedia(book, page(book, 'ep2.mkv'));
  assert.equal(peek.url(), 'stream:ep2.mkv:stream');
  assert.equal(peek.mime, 'video/x-matroska');
  assert.deepEqual(
    [peek.pack?.size, peek.pack?.cache, peek.pack?.unsupported, peek.pack?.unpacked(), peek.pack?.broken()],
    [video.length, true, undefined, 0, false],
  );
  const src = sliced(log);
  assert.equal(typeof src.reached, 'function', '交给流式地址的是切片来源');
  assert.deepEqual(Buffer.from(await src.read(100, 9000)), video.subarray(100, 9000));
  assert.ok(peek.pack.unpacked() >= 9000, '前沿位置');
  peek.release();
  assert.equal(log.released, 1);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(cache.log.put, [], '不为播放而打开（截帧、读时长）不写切片');
  const limit = PACK_LIMITS.peek;
  PACK_LIMITS.peek = video.length - 1;
  try {
    await assert.rejects(p.openMedia(book, page(book, 'ep2.mkv')), (e) => {
      assert.equal(e.name, 'NotReadableError');
      assert.equal(e.pack?.size, video.length, '错误上带着 pack');
      return true;
    });
    const m = await p.openMedia(book, page(book, 'ep2.mkv'), { play: true });
    assert.ok(m, '播放不受 peek 限制');
    m.release();
  } finally {
    PACK_LIMITS.peek = limit;
  }
});

test('切片：往后前沿续解并写切片；往回由切片回应、不重开解码器；切片没了才从头重开；释放后另一个提供者照样命中', async (t) => {
  const saved = { ...SLICES };
  Object.assign(SLICES, { size: 4000, ahead: 0, memory: 1 });
  t.after(() => Object.assign(SLICES, saved));
  const { p, log, cache } = setup(),
    buf = fixture(),
    [, ep] = await scanAll(p, [ref('Comic.zip', buf)]),
    book = bookOf(ep),
    fp = fp1(ep),
    key = 'Book/ep/ep2.mkv';
  const m = await p.openMedia(book, page(book, 'ep2.mkv'), { play: true }),
    src = sliced(log);
  assert.equal(cache.log.guards, 1, '播放中守护当前位置附近的切片');
  assert.deepEqual(Buffer.from(await src.read(0, 1000)), video.subarray(0, 1000));
  assert.equal(log.streams, 1);
  // 往后拖：前沿接着解到目标，途中的切片都写进缓存
  assert.deepEqual(Buffer.from(await src.read(20500, 21500)), video.subarray(20500, 21500));
  assert.equal(log.streams, 1, '往后拖不重开');
  assert.ok(src.reached() >= 21500);
  const passed = [0, 4000, 8000, 12000, 16000].map((o) => key + '@' + o);
  await settle(() => passed.every((x) => cache.log.put.includes(x)));
  assert.deepEqual(
    passed.filter((x) => cache.log.put.includes(x)),
    passed,
    'Slices passed on the way are written',
  );
  // 往回拖：由切片回应
  const gets = cache.log.gets;
  assert.deepEqual(Buffer.from(await src.read(500, 7000)), video.subarray(500, 7000));
  assert.equal(log.streams, 1, '往回拖由切片回应，不重开解码器');
  assert.ok(cache.log.gets > gets, '从缓存里的切片读');
  // 切片被淘汰了：才从开头新开一条
  cache.files.delete(packIdentity(fp) + '\n' + key + '\n' + 8000);
  assert.deepEqual(Buffer.from(await src.read(8100, 8200)), video.subarray(8100, 8200));
  assert.equal(log.streams, 2, '切片没了才重开');
  // 读到结尾
  assert.deepEqual(Buffer.from(await src.read(video.length - 50, video.length)), video.subarray(video.length - 50));
  await settle(() => cache.log.put.includes(key + '@' + 28000));
  m.release();
  assert.equal(cache.log.unguards, 1, '释放即解除守护');
  await assert.rejects(src.read(0, 10), { name: 'AbortError' }, '释放后前沿关闭');
  // 另一个提供者（相当于重新载入）：同一个缓存里的切片照样命中，不用解码
  const again = setup({ cache }),
    [, ep2] = await scanAll(again.p, [ref('Comic.zip', buf)]),
    b2 = bookOf(ep2),
    m2 = await again.p.openMedia(b2, page(b2, 'ep2.mkv'), { play: true });
  assert.deepEqual(Buffer.from(await sliced(again.log).read(0, video.length)), video);
  assert.equal(again.log.streams, 0, '全部命中切片，不开解码器');
  assert.equal(m2.pack.unpacked(), 0);
  m2.release();
});

test('切片：解码出错 → broken，读取失败；没有流式地址、不支持的压缩方法抛带 pack 的 NotReadableError；包文件读不到的错误不带 pack', async () => {
  const a = setup();
  a.on.broken = true;
  const [, ep] = await scanAll(a.p, [ref('Comic.zip', fixture())]),
    book = bookOf(ep),
    m = await a.p.openMedia(book, page(book, 'ep2.mkv'), { play: true });
  await assert.rejects(sliced(a.log).read(20000, 20100), { name: 'NotReadableError' });
  assert.equal(m.pack.broken(), true);
  m.release();
  a.on.broken = false;
  a.on.stream = false;
  await assert.rejects(a.p.openMedia(book, page(book, 'ep2.mkv'), { play: true }), (e) => {
    assert.equal(e.name, 'NotReadableError');
    assert.deepEqual([e.pack?.size, e.pack?.cache], [video.length, true]);
    return true;
  });
  assert.match((await a.p.openMedia(book, page(book, 'ep1.mp4'))).url(), /^blob:/, 'direct 不需要流式地址');

  const b = setup({ cache: null }),
    [g] = await scanAll(b.p, [ref('U.zip', makeZip([{ name: 'u.mkv', data: video, method: 'bzip2' }]))]),
    ub = bookOf(g);
  await assert.rejects(b.p.openMedia(ub, page(ub, 'u.mkv'), { play: true }), (e) => {
    assert.equal(e.name, 'NotReadableError');
    assert.deepEqual([e.pack?.unsupported, e.pack?.cache], [true, false]);
    return true;
  });

  let gone = false;
  const c = setup({
      getFile: async (r) => {
        if (gone) throw new DOMException('', 'NotFoundError');
        return new File([r.buf], r.name, { lastModified: r.mtime });
      },
    }),
    [, ep3] = await scanAll(c.p, [ref('Gone.zip', fixture())]),
    b3 = bookOf(ep3);
  const recheck = PACK_LIMITS.recheck;
  PACK_LIMITS.recheck = 0;
  gone = true;
  try {
    await assert.rejects(c.p.openMedia(b3, page(b3, 'ep2.mkv'), { play: true }), (e) => {
      assert.equal(e.name, 'NotFoundError');
      assert.equal(e.pack, undefined, '包文件本身读不到：按原规则（提示条）');
      return true;
    });
  } finally {
    PACK_LIMITS.recheck = recheck;
  }
});

test('打开着的包再核对时取文件超时：照用打开着的，不报错', async (t) => {
  const recheck = PACK_LIMITS.recheck;
  PACK_LIMITS.recheck = 0;
  t.after(() => (PACK_LIMITS.recheck = recheck));
  let slow = false;
  const { p } = setup({
      getFile: async (r) => {
        if (slow) throw new DOMException('', 'TimeoutError');
        return new File([r.buf], r.name, { lastModified: r.mtime });
      },
    }),
    [root] = await scanAll(p, [ref('Busy.zip', fixture())]),
    book = bookOf(root);
  await p.openImage(book, page(book, '001.jpg'));
  slow = true;
  assert.equal((await bytesOf((await p.openImage(book, page(book, '001.jpg'))).blob)).toString(), 'JPEG-1');
});

test('密码：依次试候选，试对的在本次会话里记住；都不对抛 PasswordError；组标 encrypted', async () => {
  const zip = makeZip(
    [
      { name: '01.jpg', data: 'LOCKED', enc: 'aes' },
      { name: '02.jpg', data: 'LOCKED2', enc: 'zipcrypto', method: 'deflate' },
    ],
    { password: 'right' },
  );
  const none = setup({ passwords: ['x'] }),
    [g0] = await scanAll(none.p, [ref('L.zip', zip)]);
  assert.equal(g0.encrypted, true);
  const b0 = bookOf(g0);
  await assert.rejects(none.p.openImage(b0, page(b0, '01.jpg')), { name: 'PasswordError' });
  const ok = setup({ passwords: ['wrong', 'right'] }),
    [g] = await scanAll(ok.p, [ref('L.zip', zip)]),
    book = bookOf(g);
  assert.equal((await bytesOf((await ok.p.openImage(book, page(book, '01.jpg'))).blob)).toString(), 'LOCKED');
  assert.equal((await bytesOf((await ok.p.openImage(book, page(book, '02.jpg'))).blob)).toString(), 'LOCKED2');
  assert.equal(ok.log.asked, 1, '试对的密码记在会话里，不再问');
  const remembered = setup(),
    [g2] = await scanAll(remembered.p, [ref('L.zip', zip)]),
    b2 = bookOf(g2);
  b2.sources[0].pass = 'right';
  assert.equal((await bytesOf((await remembered.p.openImage(b2, page(b2, '01.jpg'))).blob)).toString(), 'LOCKED');
  assert.equal(remembered.log.asked, 0, 'source.pass 先试');
});

test('包变了（大小 / 修改时间）：重建索引、drop 旧缓存、经 changed 告知新指纹', async (t) => {
  const recheck = PACK_LIMITS.recheck;
  PACK_LIMITS.recheck = 0;
  t.after(() => (PACK_LIMITS.recheck = recheck));
  const { p, log, cache } = setup(),
    r = ref('C.zip', makeZip([{ name: '1.jpg', data: 'OLD' }]), 1000),
    [g] = await scanAll(p, [r]),
    book = bookOf(g),
    oldFp = g.locator.fingerprint;
  assert.equal((await bytesOf((await p.openImage(book, page(book, '1.jpg'))).blob)).toString(), 'OLD');
  r.buf = makeZip([{ name: '1.jpg', data: 'NEW!' }]);
  r.mtime = 2000;
  assert.equal((await bytesOf((await p.openImage(book, page(book, '1.jpg'))).blob)).toString(), 'NEW!');
  assert.deepEqual(cache.log.drop, [packIdentity(oldFp)], '解压缓存按内容身份（摘要 + 大小）作键');
  assert.equal(log.changed.length, 1);
  assert.notEqual(log.changed[0], oldFp);
  assert.equal(cache.log.holds, 2);
  assert.equal(cache.log.released, 1, '旧的包关掉、释放 hold');
});

test('打开的包按 LRU 关闭（释放 hold），正在流式播放的不关；close() 全部关闭', async (t) => {
  const max = PACK_LIMITS.sessions;
  PACK_LIMITS.sessions = 2;
  t.after(() => (PACK_LIMITS.sessions = max));
  const { p, cache } = setup();
  const books = [];
  for (const n of ['A', 'B', 'C']) {
    const [, ep] = await scanAll(p, [ref(n + '.zip', fixture())]);
    books.push(bookOf(ep));
  }
  // 三个包内容相同、名字不同 → 指纹不同
  assert.equal(cache.log.holds, 3);
  assert.equal(cache.log.released, 1, '超过上限关掉最久没用的');
  const playing = await p.openMedia(books[1], page(books[1], 'ep2.mkv')); // B 在播放
  await scanAll(p, [ref('D.zip', fixture())]);
  await scanAll(p, [ref('E.zip', fixture())]);
  assert.equal(cache.log.released, 3, 'C、D 被关，B 在播放不关');
  playing.release();
  p.close();
  assert.equal(cache.log.released, cache.log.holds);
});

test('半路损坏：listSource 返回 gone 且不改写原健康指纹；openImage 触发 broken 且不带 pack；单图条目不支持压缩方式时带 pack、不触发 broken', async (t) => {
  const recheck = PACK_LIMITS.recheck;
  PACK_LIMITS.recheck = 0;
  t.after(() => (PACK_LIMITS.recheck = recheck));
  const good = makeZip([
      { name: '01.jpg', data: 'IMG1'.repeat(40), method: 'deflate' },
      { name: '02.jpg', data: 'IMG2'.repeat(40), method: 'deflate' },
    ]),
    r = ref('Halfway.zip', good, 1000),
    { p, log } = setup(),
    [g] = await scanAll(p, [r]),
    book = bookOf(g),
    goodFp = g.locator.fingerprint;
  assert.equal((await bytesOf((await p.openImage(book, page(book, '01.jpg'))).blob)).toString(), 'IMG1'.repeat(40));

  // 半路损坏：前段被覆写、文件尾中央目录仍在
  const damaged = Buffer.from(good);
  Buffer.from('CORRUPTED-LOCAL-HEADER').copy(damaged, 0);
  r.buf = damaged;
  r.mtime = 2000;
  assert.equal(await p.listSource(book.sources[0], false), 'gone');
  assert.deepEqual(log.changed, [], '损坏的包不覆写原健康指纹');
  assert.equal(book.sources[0].locator.fingerprint, goodFp);
  assert.equal(log.broken.length, 0, 'listSource 交给刷新流程处理，不重复触发 broken');

  // 直接读图遇到损坏包：抛不带 pack 的 NotReadableError，并触发 broken 通知统筹标失效
  await assert.rejects(p.openImage(book, page(book, '01.jpg')), (e) => {
    assert.equal(e.name, 'NotReadableError');
    assert.equal(e.pack, undefined);
    return true;
  });
  assert.equal(log.broken.length, 1);
  assert.deepEqual(log.changed, []);

  // 包完好但单张图片用了不支持的压缩方式：openImage 抛带 pack 的 NotReadableError，不触发 broken（不误弹源文件丢失提示）
  const u = setup(),
    [ug] = await scanAll(u.p, [ref('Unsup.zip', makeZip([{ name: 'u.jpg', data: 'raw', method: 'bzip2' }]))]),
    ub = bookOf(ug);
  await assert.rejects(u.p.openImage(ub, page(ub, 'u.jpg')), (e) => {
    assert.equal(e.name, 'NotReadableError');
    assert.equal(e.pack?.unsupported, true);
    return true;
  });
  assert.equal(u.log.broken.length, 0);
});
