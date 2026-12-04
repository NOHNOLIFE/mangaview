// 压缩包核心（src/pack/）：ZIP 索引（中央目录、ZIP64、文件名编码、垃圾条目、目录条目）、三种取法的读取与随机读、
// 加密（ZipCrypto、WinZip AES）与密码校验、两种分卷、大 deflate 条目的分块与内存占用。样本由 tests/packfix.mjs 现场生成。
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openZip, pickEncoding, cleanPath, isJunk } from '../../src/pack/zip.ts';
import { aesKey, encryptBlock, ctrXor } from '../../src/pack/aes.ts';
import { createCipheriv } from 'node:crypto';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { makeZip, split, lines, lineByte, winzipCtr, GBK_ZHONGWEN, SJIS_TESUTO, SJIS_HALF_A } from '../packfix.mjs';

const blob = (buf) => new Blob([buf]);
const text = (u8) => Buffer.from(u8).toString('utf8');
const byPath = (r) => new Map(r.index.entries.map((e) => [e.path, e]));
// 计数的 Blob：数 slice 次数（每次从头重解都会重新切一次包文件）。
class Counted extends Blob {
  slices = 0;
  slice(...a) {
    this.slices++;
    return super.slice(...a);
  }
}
async function drain(stream) {
  const parts = [];
  for await (const c of stream) parts.push(Buffer.from(c));
  return Buffer.concat(parts);
}

test('AES 分组加密与 WinZip CTR 和 Node 的实现一致（128 / 192 / 256）', () => {
  for (const n of [16, 24, 32]) {
    const key = randomBytes(n),
      block = randomBytes(16),
      c = createCipheriv('aes-' + n * 8 + '-ecb', key, null);
    c.setAutoPadding(false);
    assert.deepEqual(Buffer.from(encryptBlock(aesKey(key), block)), c.update(block));
    const data = randomBytes(1000);
    for (const pos of [0, 5, 16, 33]) {
      const mine = Buffer.from(data);
      ctrXor(aesKey(key), pos, mine);
      assert.deepEqual(mine, winzipCtr(key, data, pos), 'pos ' + pos);
    }
  }
});

test('索引：只列文件，过滤垃圾条目与目录条目，嵌套目录、大小与时间', async () => {
  const mtime = new Date(2023, 4, 6, 7, 8, 10);
  const zip = makeZip([
    { name: 'a/', dir: true },
    { name: 'a/b/', dir: true },
    { name: 'a/b/001.jpg', data: 'IMG1', mtime },
    { name: 'a/002.png', data: 'IMG2'.repeat(100), method: 'deflate' },
    { name: '__MACOSX/a/._001.jpg', data: 'junk' },
    { name: 'a/Thumbs.db', data: 'junk' },
    { name: 'a/.DS_Store', data: 'junk' },
    { name: 'Desktop.ini', data: 'junk' },
    { name: 'notes.txt', data: 'hello' },
    { name: 'doc.pdf', data: '%PDF-1.4' },
  ]);
  const r = await openZip([blob(zip)]);
  assert.deepEqual(
    r.index.entries.map((e) => e.path),
    ['a/b/001.jpg', 'a/002.png', 'notes.txt', 'doc.pdf'],
    'txt / pdf 等不论类型都保留',
  );
  const m = byPath(r);
  assert.equal(m.get('a/b/001.jpg').size, 4);
  assert.equal(m.get('a/b/001.jpg').lastModified, mtime.getTime());
  assert.equal(m.get('a/002.png').size, 400);
  assert.ok(m.get('a/002.png').packed < 400);
  assert.equal(m.get('a/b/001.jpg').access, 'direct');
  assert.equal(m.get('a/002.png').access, 'stream');
  assert.equal(r.index.format, 'zip');
  assert.equal(r.index.encrypted, false);
  assert.equal(r.index.encryptedNames, false);
  assert.ok(isJunk('x/__MACOSX/y') && isJunk('THUMBS.DB') && !isJunk('a/b.jpg'));
  assert.equal(cleanPath('\\a\\./b/../c'), 'a/b/c');
});

test('文件名编码：UTF-8 标志、GBK、Shift_JIS（整包统一一种）', async () => {
  const utf = await openZip([blob(makeZip([{ name: '中文/日本語.jpg', data: 'x' }]))]);
  assert.deepEqual(
    utf.index.entries.map((e) => e.path),
    ['中文/日本語.jpg'],
  );
  const gbk = await openZip([
    blob(
      makeZip([
        { name: Buffer.concat([GBK_ZHONGWEN, Buffer.from('/01.jpg')]), data: 'x' },
        { name: Buffer.from('cover.jpg'), data: 'y' },
      ]),
    ),
  ]);
  assert.deepEqual(
    gbk.index.entries.map((e) => e.path),
    ['中文/01.jpg', 'cover.jpg'],
  );
  const sjis = await openZip([
    blob(
      makeZip([{ name: Buffer.concat([SJIS_TESUTO, Buffer.from('/'), SJIS_HALF_A, Buffer.from('.jpg')]), data: 'x' }]),
    ),
  ]);
  assert.deepEqual(
    sjis.index.entries.map((e) => e.path),
    ['テスト/ｱ.jpg'],
  );
  assert.equal(pickEncoding([Buffer.from('abc')]), 'utf-8');
});

test('ZIP64 字段、自解压前缀', async () => {
  const z = await openZip([
    blob(
      makeZip(
        [
          { name: 'p/1.jpg', data: 'ONE' },
          { name: 'p/2.jpg', data: 'TWO'.repeat(50), method: 'deflate' },
        ],
        { zip64: true },
      ),
    ),
  ]);
  const m = byPath(z);
  assert.equal(m.get('p/1.jpg').size, 3);
  assert.equal(text(await (await z.open(m.get('p/1.jpg'))).read(0, 3)), 'ONE');
  assert.equal(text(await (await z.open(m.get('p/2.jpg'))).read(0, 150)), 'TWO'.repeat(50));
  const sfx = await openZip([blob(makeZip([{ name: '1.jpg', data: 'SFX' }], { prefix: Buffer.alloc(1234, 7) }))]);
  assert.equal(text(await (await sfx.open(sfx.index.entries[0])).read(0, 3)), 'SFX');
});

test('direct：包文件的切片，零复制、随机读与顺序流', async () => {
  const data = lines(5000);
  const zip = makeZip([{ name: 'v.mp4', data }]);
  const r = await openZip([blob(zip)]);
  const src = await r.open(r.index.entries[0]);
  assert.equal(src.access, 'direct');
  assert.ok(src.blob instanceof Blob);
  assert.equal(src.size, data.length);
  assert.deepEqual(Buffer.from(await src.blob.arrayBuffer()), data);
  assert.deepEqual(Buffer.from(await src.read(12345, 12400)), data.subarray(12345, 12400));
  assert.deepEqual(await drain(src.stream(40000)), data.subarray(40000));
});

test('stream（deflate）：向前读复用解码状态，往回读才从头重解；stream(start) 顺序输出', async () => {
  const data = lines(200000); // 2MB
  const pack = new Counted([makeZip([{ name: 'big.mkv', data, method: 'deflate' }])]);
  const r = await openZip([pack]);
  const src = await r.open(r.index.entries[0]);
  assert.equal(src.access, 'stream');
  assert.equal(src.blob, undefined);
  const before = pack.slices;
  for (const [a, b] of [
    [0, 100],
    [100, 5000],
    [70000, 70010],
    [1500000, 1600000],
  ])
    assert.deepEqual(Buffer.from(await src.read(a, b)), data.subarray(a, b));
  assert.equal(pack.slices - before, 1, '连续向前读只开一次');
  assert.deepEqual(Buffer.from(await src.read(10, 20)), data.subarray(10, 20));
  assert.equal(pack.slices - before, 2, '往回读从头重解');
  assert.deepEqual(Buffer.from(await src.read(data.length - 5, data.length + 100)), data.subarray(-5), '越界截到结尾');
  assert.deepEqual(await drain(src.stream(1999990)), data.subarray(1999990));
  // 中止
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(src.read(0, 10, ac.signal), { name: 'AbortError' });
  const s = src.stream(0, ac.signal).getReader();
  await assert.rejects(s.read(), { name: 'AbortError' });
});

test('大 deflate 条目：分块读出、内存不随条目大小增长', async () => {
  const n = 4_800_000, // 48MB 明文
    data = lines(n);
  const zip = makeZip([{ name: 'huge.mp4', data, method: 'deflate' }]);
  const r = await openZip([blob(zip)]);
  const src = await r.open(r.index.entries[0]);
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc'); // 量「留着的」内存，先回收已丢弃的块
  gc();
  const base = process.memoryUsage().arrayBuffers;
  let peak = 0,
    pos = 0,
    biggest = 0;
  for await (const chunk of src.stream(0)) {
    biggest = Math.max(biggest, chunk.length);
    for (const i of [0, chunk.length - 1]) assert.equal(chunk[i], lineByte(pos + i));
    pos += chunk.length;
    if ((pos & 0x3fffff) < chunk.length) {
      gc();
      peak = Math.max(peak, process.memoryUsage().arrayBuffers - base);
    }
  }
  assert.equal(pos, data.length);
  assert.ok(biggest <= 1 << 20, '每块不超过 1MB：' + biggest);
  assert.ok(peak < 24 << 20, '顺序读时留着的内存远小于条目大小（48MB）：' + (peak >> 20) + 'MB'); // 各级流的缓冲有上限，负载高时略多
  // 跨越式的随机读（向前）
  for (const at of [1_000_000, 20_000_000, 47_000_000]) {
    const got = await src.read(at, at + 64);
    for (let i = 0; i < 64; i++) assert.equal(got[i], lineByte(at + i));
  }
});

test('ZipCrypto：密码校验只读开头；错误或缺密码抛 PasswordError；stored 与 deflate 都能读', async () => {
  const data = lines(30000);
  const zip = makeZip(
    [
      { name: 'z/1.jpg', data: 'secret-image', enc: 'zipcrypto' },
      { name: 'z/2.mp4', data, method: 'deflate', enc: 'zipcrypto' },
      { name: 'z/plain.txt', data: 'open' },
    ],
    { password: 'pässwörd' },
  );
  const r = await openZip([blob(zip)]);
  const m = byPath(r);
  assert.equal(r.index.encrypted, true);
  assert.equal(m.get('z/1.jpg').access, 'stream');
  assert.equal(m.get('z/1.jpg').encrypted, true);
  assert.equal(m.get('z/plain.txt').encrypted, false);
  await assert.rejects(r.open(m.get('z/1.jpg')), { name: 'PasswordError' });
  await assert.rejects(r.open(m.get('z/1.jpg'), 'nope'), { name: 'PasswordError' });
  assert.equal(await r.checkPassword('nope'), false);
  assert.equal(await r.checkPassword('pässwörd'), true);
  assert.equal(text(await (await r.open(m.get('z/1.jpg'), 'pässwörd')).read(0, 100)), 'secret-image');
  const v = await r.open(m.get('z/2.mp4'), 'pässwörd');
  assert.deepEqual(Buffer.from(await v.read(123456, 123500)), data.subarray(123456, 123500));
  assert.deepEqual(Buffer.from(await v.read(5, 15)), data.subarray(5, 15));
  assert.deepEqual(await drain(v.stream(299000)), data.subarray(299000));
  const withPw = await openZip([blob(zip)], { password: 'pässwörd' });
  assert.equal(text(await (await withPw.open(byPath(withPw).get('z/1.jpg'))).read(0, 6)), 'secret');
});

test('WinZip AES：仅存储的为 seekable（随机读不从头解），AES + deflate 为 stream；三种强度', async () => {
  const data = lines(100000);
  for (const strength of [1, 2, 3]) {
    const pack = new Counted([
      makeZip(
        [
          { name: 'v.mp4', data, enc: 'aes', strength },
          { name: 'c.mp4', data, method: 'deflate', enc: 'aes', strength },
        ],
        { password: 'pw' },
      ),
    ]);
    const r = await openZip([pack]);
    const m = byPath(r);
    assert.equal(m.get('v.mp4').access, 'seekable');
    assert.equal(m.get('c.mp4').access, 'stream');
    assert.equal(m.get('v.mp4').size, data.length);
    await assert.rejects(r.open(m.get('v.mp4'), 'bad'), { name: 'PasswordError' });
    const v = await r.open(m.get('v.mp4'), 'pw');
    assert.equal(v.access, 'seekable');
    assert.equal(v.size, data.length);
    // 先读结尾再往回读：按块号直接算密钥流，不从头解（v.read 不经过包的游标，包文件只在打开时切过）
    const before = pack.slices;
    assert.deepEqual(Buffer.from(await v.read(999_990, 1_000_000)), data.subarray(999_990));
    assert.deepEqual(Buffer.from(await v.read(17, 1000)), data.subarray(17, 1000));
    assert.equal(pack.slices, before, '随机读不重新打开包文件');
    assert.deepEqual(await drain(v.stream(500_001)), data.subarray(500_001));
    const c = await r.open(m.get('c.mp4'), 'pw');
    assert.deepEqual(Buffer.from(await c.read(400_000, 400_100)), data.subarray(400_000, 400_100));
    assert.equal(await r.checkPassword('pw'), true);
    assert.equal(await r.checkPassword('bad'), false);
  }
});

test('分卷：按字节切的 .zip.001… 与 ZIP 跨卷包 .z01… + .zip；缺卷抛 NotFoundError', async () => {
  const data = lines(20000);
  const entries = [
    { name: 'vol/001.jpg', data: 'first' },
    { name: 'vol/movie.mp4', data },
    { name: 'vol/sub.srt', data: '1\n00:00:01,000 --> 00:00:02,000\nhi\n', method: 'deflate' },
  ];
  const parts = split(makeZip(entries), 50000).map(blob);
  assert.ok(parts.length >= 4);
  const r = await openZip(parts);
  const m = byPath(r);
  const mv = await r.open(m.get('vol/movie.mp4'));
  assert.equal(mv.access, 'direct');
  assert.deepEqual(Buffer.from(await mv.read(49_990, 50_100)), data.subarray(49_990, 50_100), '跨卷边界');
  assert.equal(text(await (await r.open(m.get('vol/sub.srt'))).read(0, 9)), '1\n00:00:0');
  await assert.rejects(openZip(parts.slice(0, -1)), (e) => ['NotReadableError', 'NotFoundError'].includes(e.name));

  const spanned = makeZip(entries, { span: 65536 }).map(blob);
  assert.ok(spanned.length >= 3);
  const s = await openZip(spanned);
  const sm = byPath(s);
  const sv = await s.open(sm.get('vol/movie.mp4'));
  assert.deepEqual(Buffer.from(await sv.read(65_000, 66_000)), data.subarray(65_000, 66_000));
  assert.equal(text(await (await s.open(sm.get('vol/001.jpg'))).read(0, 5)), 'first');
  await assert.rejects(openZip(spanned.slice(1)), { name: 'NotFoundError' });
  const z64 = makeZip(entries, { span: 65536, zip64: true }).map(blob);
  const s64 = await openZip(z64);
  assert.equal(text(await (await s64.open(byPath(s64).get('vol/001.jpg'))).read(0, 5)), 'first');
});

test('不支持的压缩方法照样列出，取它时抛 NotReadableError', async () => {
  const zip = makeZip([{ name: 'x.jpg', data: 'abc' }]);
  zip.writeUInt16LE(12, 8); // 本地头的方法
  const cd = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  zip.writeUInt16LE(12, cd + 10); // 中央目录的方法：bzip2
  const r = await openZip([blob(zip)]);
  assert.equal(r.index.entries.length, 1);
  await assert.rejects(r.open(r.index.entries[0]), { name: 'NotReadableError' });
  await assert.rejects(openZip([blob(Buffer.from('not a zip at all'))]), { name: 'NotReadableError' });
});

test('中央目录尚存但本地头被覆写或越界：openZip 直接判损坏；大包里未抽检到的损坏条目在打开时也判损坏', async () => {
  // 1. 类似「覆写未截断」：前段被另一个小包覆盖，文件尾仍留着旧包的中央目录
  const big = makeZip([
    { name: '001.jpg', data: 'A'.repeat(200), method: 'deflate' },
    { name: '002.jpg', data: 'B'.repeat(200), method: 'deflate' },
    { name: '003.jpg', data: 'C'.repeat(200), method: 'deflate' },
  ]);
  const small = makeZip([{ name: '001.jpg', data: 'Z'.repeat(50), method: 'deflate' }]);
  const overwritten = Buffer.from(big);
  small.copy(overwritten, 0, 0, Math.min(small.length, overwritten.length - 200));
  await assert.rejects(openZip([blob(overwritten)]), { name: 'NotReadableError' });

  // 2. 偏移 0 的本地头签名仍在但文件名与中央目录不符
  const mismatch = Buffer.from(big);
  const wrongName = makeZip([{ name: 'x.jpg', data: '12345' }]);
  wrongName.copy(mismatch, 0, 0, 40);
  await assert.rejects(openZip([blob(mismatch)]), { name: 'NotReadableError' });

  // 3. 大包（超过 16 项）：未落入抽检点的中间条目本地头损坏，打开该条目时立即抛 NotReadableError
  const many = makeZip(
    Array.from({ length: 40 }, (_, i) => ({
      name: String(i + 1).padStart(3, '0') + '.jpg',
      data: 'P' + String(i).padStart(3, '0') + 'x'.repeat(20),
    })),
  );
  // 40 项时的抽检不会包含索引 3（0, 1, 2, 5, 8, ...）；改坏第 4 项（004.jpg）的本地头 CRC
  const local4 = many.indexOf(Buffer.from('004.jpg')) - 30;
  many.writeUInt32LE((many.readUInt32LE(local4 + 14) ^ 0xffffffff) >>> 0, local4 + 14);
  const r = await openZip([blob(many)]);
  assert.equal(r.index.entries.length, 40);
  await assert.rejects(r.open(byPath(r).get('004.jpg')), { name: 'NotReadableError' });
  assert.equal(text(await (await r.open(byPath(r).get('001.jpg'))).read(0, 4)), 'P000');
});
