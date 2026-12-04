// 内存实现的 Provider：用一棵内存目录树（生成的字节）驱动 core 的扫描 / 读取 / 限时逻辑，全程不碰 File System Access 与真实文件系统。
// 证明 core 的 scan / sources / sidecars / loose / handles 只依赖 FsDriver（types/provider.ts），换一个驱动就能脱离 FSA 运行；
// 同时核对 provider 契约头部「必须保住的现有行为」：扫描与列目录不打开文件、读盘一次、视频不读字节、卡住的句柄 / 文件夹不重复等待。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSourceProvider, createResolver } from '../../src/core/provider.ts';
import { limits } from '../../src/core/handles.ts';
import { skipped, fileGroups } from '../../src/core/scan.ts';
import { addLoose } from '../../src/core/loose.ts';
import { decodeSubs, parseSubs } from '../../src/core/subtitles.ts';
import { bind } from '../../src/core/virtual.ts';
import { source } from '../../src/core/sources.ts';

// ---- 内存目录树与驱动（不 import 任何 platform/ 代码）-------------------------------------------------------------
class MemFile {
  kind = 'file';
  constructor(name, text = '', lastModified = 1000, type = '') {
    Object.assign(this, { name, text, lastModified, type });
  }
}
class MemDir {
  kind = 'directory';
  permission = 'granted';
  constructor(name, kids = []) {
    Object.assign(this, { name, kids });
  }
}
// 统计「打开」与「读内容」：getFile 次数（打开文件）、reads（读内容：arrayBuffer / text / slice / stream）。
function memDriver({ hang = new Set() } = {}) {
  const stats = { values: 0, child: 0, getFile: 0, reads: 0, query: 0 };
  class CountedFile extends File {
    arrayBuffer() {
      stats.reads++;
      return super.arrayBuffer();
    }
    text() {
      stats.reads++;
      return super.text();
    }
    slice(...a) {
      stats.reads++;
      return super.slice(...a);
    }
    stream() {
      stats.reads++;
      return super.stream();
    }
  }
  const never = () => new Promise(() => {});
  const io = {
    async *values(dir) {
      stats.values++;
      yield* dir.kids;
    },
    async child(dir, name) {
      stats.child++;
      const k = dir.kids.find((x) => x.kind === 'file' && x.name === name);
      if (!k) throw new DOMException('', 'NotFoundError');
      return k;
    },
    async getFile(ref) {
      stats.getFile++;
      if (hang.has(ref)) return never();
      return new CountedFile([ref.text], ref.name, { lastModified: ref.lastModified, type: ref.type });
    },
    async queryPermission(ref) {
      stats.query++;
      if (hang.has(ref)) return never();
      return ref.permission ?? 'granted';
    },
    requestPermission: async (ref) => ref.permission,
    isSameEntry: async (a, b) => a === b,
    readable: (ref) => ref instanceof MemFile,
  };
  return { io, stats };
}
const fixture = () => {
  const vol2 = new MemDir('Vol2', [
    new MemFile('ep1.mp4', 'VIDEO-BYTES', 2000),
    new MemFile('ep1.srt', '1\n00:00:01,000 --> 00:00:02,000\nhello\n', 2100),
    new MemFile('ep1.pbf', 'PBF', 2200),
    new MemFile('ep2.mp3', 'AUDIO-BYTES', 2300),
  ]);
  const root = new MemDir('Root', [
    new MemFile('002.jpg', 'JPG2', 1100, 'image/jpeg'),
    new MemFile('001.jpg', 'JPG1', 1000, 'image/jpeg'),
    new MemFile('readme.txt', 'text'),
    new MemFile('old.avi', 'avi'),
    vol2,
  ]);
  return { root, vol2 };
};
// 这个内存后端当作另一种数据源（locator.provider = 'tauri-fs'）：上层按源的 locator 分派，没有任何 FSA。
const KIND = 'tauri-fs';
const bookOf = (dir, pages) => ({
  id: 'B-' + dir.name,
  title: dir.name,
  sources: [{ key: '', title: dir.name, dir, locator: { provider: KIND, uri: dir.name } }],
  pages,
  bookmarks: [],
});

test('内存驱动：扫描、列目录与旁挂文件配对，不打开任何文件、不读内容', async () => {
  const { root, vol2 } = fixture();
  const { io, stats } = memDriver();
  const provider = createSourceProvider(KIND, io);
  const odd = skipped();
  const groups = await Array.fromAsync(provider.scanDir(root, { odd }));
  assert.deepEqual(
    groups.map((g) => [g.title, g.path, g.pages.map((p) => p.name)]),
    [
      ['Root', 'Root', ['001.jpg', '002.jpg']],
      ['Vol2', 'Root/Vol2', ['ep1.mp4', 'ep2.mp3']],
    ],
  );
  assert.deepEqual([odd.n, [...odd.exts]], [1, ['avi']], '播不了的格式只计数');
  const ep1 = groups[1].pages[0];
  assert.deepEqual(ep1.pbf, { file: 'ep1.pbf' });
  assert.deepEqual(ep1.subs, [{ file: 'ep1.srt' }]);
  assert.deepEqual(await provider.listDir(vol2, false), {
    names: ['ep1.mp4', 'ep2.mp3'],
    pbf: ['ep1.pbf'],
    subs: ['ep1.srt'],
  });
  assert.equal(await provider.listDir(new MemDir('Empty', [new MemFile('a.txt')]), false), 'gone');
  const locked = new MemDir('Locked', [new MemFile('1.jpg')]);
  locked.permission = 'prompt';
  assert.equal(await provider.listDir(locked, false), 'denied', '没有权限且不询问');
  assert.deepEqual([stats.getFile, stats.child, stats.reads], [0, 0, 0], '扫描与列目录只列目录，不打开文件');
  // 拖入的一批引用：文件夹递归，零散文件合成一组散图；散图图集加入时只比较引用
  const entries = await Array.fromAsync(provider.scanEntries([root.kids[0], root.kids[1]]));
  assert.deepEqual(
    entries.map((g) => [g.title, g.pages.map((p) => p.name)]),
    [[null, ['001.jpg', '002.jpg']]],
  );
  const loose = await provider.scanLoose([root]);
  assert.deepEqual(
    loose[0].pages.map((p) => p.name),
    ['Root/001.jpg', 'Root/002.jpg', 'Root/Vol2/ep1.mp4', 'Root/Vol2/ep2.mp3'],
  );
  assert.deepEqual(loose[0].pages[2].pbf?.handle, vol2.kids[2], '散图的 .pbf 记引用');
  assert.equal(stats.getFile, 0);
});

test('ResourceResolver：按源的 locator 分派；读盘一次、正文与缩略图共享；媒体只给 url、不读字节', async () => {
  const { root, vol2 } = fixture();
  const { io, stats } = memDriver();
  const provider = createSourceProvider(KIND, io);
  const resolver = createResolver({ [KIND]: provider });
  const [g1, g2] = await Array.fromAsync(provider.scanDir(root));
  const book = bookOf(root, g1.pages),
    media = bookOf(vol2, g2.pages);
  // 图片：openImage 只定位 + 取元数据（打开一次、不读内容）
  const img = await resolver.openImage(book, book.pages[0]);
  assert.equal(img.kind, 'blob');
  assert.deepEqual([img.name, img.size, img.stamp, img.mime], ['001.jpg', 4, '1000:4', 'image/jpeg']);
  assert.deepEqual([stats.getFile, stats.reads], [1, 0]);
  // 消费者自己读一次内存，得到的同一份给 <img> 与缩略图（这里用同一个 arrayBuffer 模拟）：provider 没有再读
  const bytes = await img.blob.arrayBuffer();
  assert.equal(new TextDecoder().decode(bytes), 'JPG1');
  assert.deepEqual([stats.getFile, stats.reads], [1, 1], '读盘一次');
  // 缩略图 variant 仍是本地文件的 blob
  assert.equal((await resolver.openImage(book, book.pages[1], { variant: 'thumb' })).kind, 'blob');
  // 媒体：url() 幂等、懒创建；没有任何读字节的入口
  stats.reads = 0;
  const m = await resolver.openMedia(media, media.pages[0]);
  assert.equal('bytes' in m || 'blob' in m, false, 'MediaResource 类型上读不出内容');
  const url = m.url();
  assert.match(url, /^blob:/);
  assert.equal(m.url(), url);
  m.release();
  m.release();
  assert.notEqual(m.url(), url, '撤销后再取是新的地址');
  m.release();
  assert.equal(stats.reads, 0, '播放资源不读内容');
  // 旁挂文本：stat 不读内容，bytes() 读一次；.pbf 未配对为 null
  assert.deepEqual(await resolver.stat(media, media.pages[0]), { size: 11, lastModified: 2000 });
  const sub = await resolver.openText(media, media.pages[0], { kind: 'sub', file: 'ep1.srt' });
  assert.equal(stats.reads, 0);
  const cues = parseSubs(decodeSubs(await sub.bytes(), 'zh'), 'ep1.srt');
  assert.deepEqual(
    cues.map((c) => [c.start, c.end, c.text]),
    [[1, 2, 'hello']],
  );
  assert.equal((await resolver.openText(media, media.pages[0], { kind: 'pbf' })).name, 'ep1.pbf');
  assert.equal(await resolver.openText(media, media.pages[1], { kind: 'pbf' }), null);
  await assert.rejects(resolver.openText(media, media.pages[0], { kind: 'sub', file: 'nope.srt' }), {
    name: 'NotFoundError',
  });
  // 文件头部：只读开头一段（slice 一次，不读整份），size 来自元数据
  stats.reads = 0;
  const head = await resolver.openHead(book, book.pages[0], 2);
  assert.deepEqual([head.name, head.size, stats.reads], ['001.jpg', 4, 0]);
  assert.equal(new TextDecoder().decode(await head.bytes()), 'JP');
  assert.equal(stats.reads, 1);
  // 没有登记这种数据源：找不到
  await assert.rejects(createResolver({}).stat(book, book.pages[0]), { name: 'NotFoundError' });
  // 底层的 source(book, page, io) 与 resolver 同一条路
  assert.equal((await source(book, book.pages[0], io)).name, '001.jpg');
});

test('会话内的 File 与虚拟页：不经 provider，虚拟页转到原书的原页', async () => {
  const resolver = createResolver({}); // 没有任何 provider
  const [orig] = fileGroups([new File(['abc'], '1.png', { lastModified: 5, type: 'image/png' })]);
  Object.assign(orig, { id: 'A', title: null, sources: [] });
  const books = new Map([['A', orig]]);
  bind((id) => books.get(id));
  const v = {
    id: 'V',
    virtual: true,
    title: 'V',
    sources: [],
    pages: [{ name: 'v1', file: '1.png', ref: { book: 'A', page: '1.png' } }],
  };
  const f = await resolver.openImage(orig, orig.pages[0]);
  assert.equal(f.name, '1.png');
  assert.equal((await resolver.openImage(v, v.pages[0])).blob, f.blob, '虚拟页取到原页的同一个 File');
  assert.deepEqual(await resolver.stat(v, v.pages[0]), { size: 3, lastModified: 5 });
  assert.equal((await resolver.openMedia(v, v.pages[0])).stamp, '5:3');
  await assert.rejects(resolver.stat(v, { name: 'v2', file: 'x.png', ref: { book: 'none', page: 'x.png' } }), {
    name: 'NotFoundError',
  });
  // 导出读原始字节（openRaw）：同样经虚拟页转原页、会话内的 File 直接给流
  const raw = await resolver.openRaw(v, v.pages[0]);
  assert.deepEqual([raw.name, raw.size], ['1.png', 3]);
  assert.equal(await new Response(raw.stream()).text(), 'abc');
  assert.equal(await new Response(raw.stream()).text(), 'abc', '每次 stream() 新开一条流');
});

test('openRaw（导出）：文件夹源给原文件的流，打开一次、stream() 之前不读内容；找不到抛 NotFoundError', async () => {
  const { root, vol2 } = fixture();
  const { io, stats } = memDriver();
  const provider = createSourceProvider(KIND, io);
  const resolver = createResolver({ [KIND]: provider });
  const [, g2] = await Array.fromAsync(provider.scanDir(root));
  const media = bookOf(vol2, g2.pages);
  const raw = await resolver.openRaw(media, media.pages[0]);
  assert.deepEqual([raw.name, raw.size], ['ep1.mp4', 11]);
  assert.deepEqual([stats.getFile, stats.reads], [1, 0], '只打开，不读内容');
  assert.equal(await new Response(raw.stream()).text(), 'VIDEO-BYTES');
  assert.equal(await new Response(raw.stream()).text(), 'VIDEO-BYTES', '每次 stream() 新开一条流');
  assert.equal(stats.getFile, 1);
  await assert.rejects(resolver.openRaw(media, { name: 'none.mp4' }), { name: 'NotFoundError' });
});

test('散图图集：同一个引用只留一份（只比较引用，不读内容）', async () => {
  const { root } = fixture();
  const { io, stats } = memDriver();
  const provider = createSourceProvider(KIND, io);
  const book = { id: 'L', title: null, sources: [], pages: [], bookmarks: [] };
  const [g] = await provider.scanLoose([root]);
  await addLoose(book, g.pages, [], io);
  assert.equal(book.pages.length, 4);
  const [again] = await provider.scanLoose([root]);
  const map = await addLoose(book, again.pages, [], io);
  assert.equal(book.pages.length, 4, '同一个文件夹再次加入不重复');
  assert.equal(map.get('Root/001.jpg'), 'Root/001.jpg');
  assert.deepEqual([stats.getFile, stats.reads], [0, 0], '去重只比较引用');
});

test('卡住的句柄不重复等待；文件夹里的页按文件夹记卡住；探测不读盘', async () => {
  const saved = { ...limits };
  Object.assign(limits, { first: 40, next: 40, probe: 40 });
  try {
    const { root, vol2 } = fixture();
    const hang = new Set([root.kids[1]]); // 001.jpg 的读取挂起
    const { io, stats } = memDriver({ hang });
    const provider = createSourceProvider(KIND, io);
    const resolver = createResolver({ [KIND]: provider });
    const [g] = await Array.fromAsync(provider.scanDir(root));
    const book = bookOf(root, g.pages);
    await assert.rejects(resolver.stat(book, book.pages[0]), { name: 'TimeoutError' });
    assert.equal(stats.getFile, 1);
    assert.equal(provider.isStuck(root), true, '文件夹记为卡住');
    const before = { ...stats };
    await assert.rejects(resolver.stat(book, book.pages[1]), { name: 'TimeoutError' });
    await assert.rejects(resolver.stat(book, book.pages[0]), { name: 'TimeoutError' });
    assert.deepEqual(stats, before, '同一文件夹的其他页与同一页再读都直接按超时处理，不再打开');
    assert.equal(await provider.listDir(root, false), 'gone', '刷新时卡住的文件夹按找不到处理');
    // 失效探测：queryPermission 都不返回才算失效，本次会话内不再重试
    hang.add(vol2);
    await provider.probe([vol2, root]);
    assert.equal(provider.isDead(vol2), true);
    assert.equal(provider.isDead(root), false);
    const n = stats.query;
    await provider.probe([vol2]);
    assert.equal(stats.query, n, '已失效的不再探测');
    assert.equal(await provider.sameEntry(vol2, root), false);
  } finally {
    Object.assign(limits, saved);
  }
});

test('本组 core 文件不直接碰 File System Access / localStorage / indexedDB', async () => {
  const files = [
    'sources',
    'handles',
    'scan',
    'sidecars',
    'loose',
    'subtitles',
    'status',
    'live',
    'match',
    'provider',
    'resource',
  ];
  const bad = [];
  for (const f of files) {
    const code = (await readFile(new URL('../../src/core/' + f + '.ts', import.meta.url), 'utf8'))
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    if (/FileSystem\w*Handle|localStorage|indexedDB|getFileHandle|showDirectoryPicker|\.getFile\(\)/.test(code))
      bad.push(f);
  }
  assert.deepEqual(bad, []);
});
