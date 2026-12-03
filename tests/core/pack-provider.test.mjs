// 'pack' 数据源（src/pack/provider.ts）：扫描（虚拟目录树上复用 core 的 scan、字幕与 .pbf 配对）、分卷与缺卷（跨卷包按文件尾记录列出缺的卷）、导入时数出压缩存储的大音视频、读取（openImage / openText / stat / openHead）、
// openMedia 的各个分支（direct、已缓存、流式 + 播放时后台写缓存、不为播放而打开不写缓存且大条目不打开、带 pack 信息、超过单条上限、没有流式地址）、密码候选、包变了重建索引并作废缓存、打开的包按 LRU 关闭。
// 解压缓存与流式地址用替身；样本由 tests/packfix.mjs 现场生成。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPackProvider, PACK_LIMITS } from '../../src/pack/provider.ts';
import { packFingerprint } from '../../src/pack/fingerprint.ts';
import { makeZip, split, lines } from '../packfix.mjs';

const ref = (name, buf, mtime = 5000) => ({ kind: 'file', name, buf, mtime });
function memCache({ max = 1 << 20 } = {}) {
  const files = new Map(),
    log = { put: [], drop: [], holds: 0, released: 0, gets: 0 };
  const cache = {
    async get(p, e) {
      log.gets++;
      return files.get(p + '\n' + e) ?? null;
    },
    async put(p, e, size, data) {
      if (size > max) {
        await data.cancel();
        return false;
      }
      const buf = await new Response(data).arrayBuffer();
      files.set(p + '\n' + e, new File([buf], 'cached'));
      log.put.push(e);
      return true;
    },
    entryMax: () => max,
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
function setup({ cache = memCache(), stream = true, passwords = [] } = {}) {
  const log = { urls: 0, released: 0, asked: 0, changed: [] },
    on = { stream };
  const p = createPackProvider({
    getFile: async (r) => new File([r.buf], r.name, { lastModified: r.mtime }),
    cache: async () => cache?.cache ?? null,
    stream: {
      url(src, info) {
        if (!on.stream) return null;
        log.urls++;
        return { url: 'stream:' + info.name + ':' + src.access, release: () => log.released++ };
      },
    },
    password: async () => (log.asked++, passwords),
    changed: (src, fp) => log.changed.push(fp),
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

test('导入时数出压缩存储且大于单条缓存上限的音视频（big）；direct 与小的不算，缓存不可用时按 5GB', async () => {
  const buf = makeZip([
    { name: 'a.mp4', data: video, method: 'deflate' },
    { name: 'b.mp3', data: video, method: 'deflate' },
    { name: 'c.mp4', data: video },
    { name: 'd.mp4', data: 'small', method: 'deflate' },
    { name: 'e.txt', data: video, method: 'deflate' },
  ]);
  const { p } = setup({ cache: memCache({ max: 1000 }) }),
    issues = [];
  assert.equal((await scanAll(p, [ref('V.zip', buf)], { packIssues: issues })).length, 1);
  assert.deepEqual(issues, [{ name: 'V.zip', big: 2 }]);
  const none = setup({ cache: null }),
    quiet = [];
  await scanAll(none.p, [ref('V.zip', buf)], { packIssues: quiet });
  assert.deepEqual(quiet, [], 'Under 5GB without a cache');
  assert.equal(PACK_LIMITS.bigMedia, 5 * 1024 ** 3);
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

test('openMedia：direct → 切片 URL；可缓存 → 流式地址（播放时才后台写缓存），再打开用缓存；超过单条上限只用流式地址', async () => {
  const { p, log, cache } = setup({ cache: memCache({ max: 1 << 20 }) }),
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
  assert.deepEqual([peek.pack?.size, peek.pack?.cacheMax, peek.pack?.unpacked()], [video.length, 1 << 20, 0]);
  peek.release();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(cache.log.put, [], '不为播放而打开（截帧、读时长）不写缓存');
  const limit = PACK_LIMITS.peek;
  PACK_LIMITS.peek = video.length - 1;
  try {
    await assert.rejects(p.openMedia(book, page(book, 'ep2.mkv')), { name: 'NotReadableError' });
  } finally {
    PACK_LIMITS.peek = limit;
  }
  assert.ok(await p.openMedia(book, page(book, 'ep2.mkv'), { play: true }), '播放不受 peek 限制');
  const streamed = await p.openMedia(book, page(book, 'ep2.mkv'), { play: true });
  assert.equal(streamed.url(), 'stream:ep2.mkv:stream');
  assert.equal(streamed.mime, 'video/x-matroska');
  streamed.release();
  assert.equal(log.released, 2);
  for (let i = 0; i < 50 && !cache.log.put.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(cache.log.put, ['Book/ep/ep2.mkv']);
  assert.deepEqual(await bytesOf([...cache.files.values()][0]), video, '缓存里是解开的内容');
  assert.equal(streamed.pack.unpacked(), video.length, '已解压的字节数含写缓存的进度');
  const again = await p.openMedia(book, page(book, 'ep2.mkv'));
  assert.match(again.url(), /^blob:/, '已缓存：用缓存文件');
  assert.equal(again.pack, undefined);
  again.release();
  assert.equal(log.urls, 3);

  const big = setup({ cache: memCache({ max: 1000 }) }),
    [, ep2] = await scanAll(big.p, [ref('Comic.zip', fixture())]),
    b2 = bookOf(ep2);
  const s2 = await big.p.openMedia(b2, page(b2, 'ep2.mkv'), { play: true });
  assert.equal(s2.url(), 'stream:ep2.mkv:stream');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(big.cache.log.put, [], '超过 entryMax 不写缓存');
});

test('openMedia：没有流式地址时，可缓存的等写完缓存再给文件 URL，否则 NotReadableError', async () => {
  const a = setup({ stream: false }),
    [, ep] = await scanAll(a.p, [ref('Comic.zip', fixture())]),
    book = bookOf(ep);
  await assert.rejects(a.p.openMedia(book, page(book, 'ep2.mkv')), { name: 'NotReadableError' }, '不为播放不写缓存');
  const m = await a.p.openMedia(book, page(book, 'ep2.mkv'), { play: true });
  assert.match(m.url(), /^blob:/);
  assert.deepEqual(a.cache.log.put, ['Book/ep/ep2.mkv']);
  const b = setup({ stream: false, cache: memCache({ max: 100 }) }),
    [, ep2] = await scanAll(b.p, [ref('Comic.zip', fixture())]),
    b2 = bookOf(ep2);
  await assert.rejects(b.p.openMedia(b2, page(b2, 'ep2.mkv'), { play: true }), (e) => {
    assert.equal(e.name, 'NotReadableError');
    assert.deepEqual([e.pack?.size, e.pack?.cacheMax], [video.length, 100], '错误上带着 pack');
    return true;
  });
  const c = setup({ stream: false, cache: null }),
    [, ep3] = await scanAll(c.p, [ref('Comic.zip', fixture())]),
    b3 = bookOf(ep3);
  await assert.rejects(c.p.openMedia(b3, page(b3, 'ep2.mkv'), { play: true }), { name: 'NotReadableError' });
  assert.match((await c.p.openMedia(b3, page(b3, 'ep1.mp4'))).url(), /^blob:/, 'direct 不需要缓存与流式地址');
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
  assert.deepEqual(cache.log.drop, [oldFp]);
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
