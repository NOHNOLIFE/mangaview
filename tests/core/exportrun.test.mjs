// 导出书籍的执行（core/exportrun.ts）：用内存里的 WriteFolder、返回测试数据的读取器与记下条目的压缩包写入（真的 zipWriter），
// 验证写出的文件与存档容器（book.json + 记忆图）、重名、失败清理、取消、系统拒绝名字时的重试、进度。
import test from 'node:test';
import assert from 'node:assert/strict';
import { exportBooks } from '../../src/core/exportrun.ts';
import { identityOf, openHib } from '../../src/core/hib.ts';
import { bind } from '../../src/core/virtual.ts';
import { zipWriter } from '../../src/pack/zipwrite.ts';
import { openZip } from '../../src/pack/zip.ts';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const concat = (chunks) => {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) out.set(c, (at += c.length) - c.length);
  return out;
};
// 内存里的可写文件夹：close 之前文件不出现，abort 不留文件；reject(name) 抛错模拟系统拒绝的名字。
function memFolder(name = 'root', opts = {}) {
  const items = new Map();
  const f = {
    name,
    items,
    async has(n) {
      return items.has(n);
    },
    async folder(n) {
      opts.reject?.(n);
      let x = items.get(n);
      if (!x) items.set(n, (x = memFolder(n, opts)));
      return x;
    },
    async create(n) {
      opts.reject?.(n);
      const chunks = [];
      let over = false;
      return {
        async write(c) {
          if (!over) chunks.push(c.slice());
        },
        async close() {
          if (over) return;
          over = true;
          items.set(n, concat(chunks));
        },
        async abort() {
          over = true;
        },
      };
    },
    async remove(n) {
      items.delete(n);
    },
  };
  return f;
}
// 树 → { 路径: 文本 }（文件夹以 / 结尾的路径展开；存档容器留原字节）。
function tree(folder, prefix = '') {
  const out = {};
  for (const [n, x] of folder.items) {
    if (x instanceof Uint8Array) out[prefix + n] = n.endsWith('.hib') ? x : dec(x);
    else Object.assign(out, tree(x, prefix + n + '/'));
  }
  return out;
}
// 读存档容器：{ hib, image }（同 core/hib.ts openHib）。
const hibOf = (bytes) => openHib(openZip, new Blob([bytes]));
const streamOf = (bytes, chunk = 4) =>
  new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += chunk) c.enqueue(bytes.slice(i, i + chunk));
      c.close();
    },
  });
// 读取器替身：files[书 id][页名] 为页的内容，subs[书 id][字幕名] 为字幕；虚拟页转到原页；找不到抛 NotFoundError。
function reader(files, subs = {}, hooks = {}) {
  const real = (book, page) =>
    page.ref ? { id: page.ref.book, name: page.ref.page } : { id: book.id, name: page.name };
  return {
    async openRaw(book, page) {
      const r = real(book, page),
        text = files[r.id]?.[r.name];
      hooks.raw?.(r);
      if (text == null) throw new DOMException('', 'NotFoundError');
      const bytes = enc(text);
      return { name: r.name, size: bytes.length, stream: () => (hooks.stream ?? streamOf)(bytes) };
    },
    async openText(book, page, sidecar) {
      const r = real(book, page),
        text = subs[r.id]?.[sidecar.file];
      if (text == null) throw new DOMException('', 'NotFoundError');
      return { bytes: async () => enc(text).buffer };
    },
  };
}
// 压缩包写入：先把条目读完（中止时抛 AbortError）记下来，再交给真的 zipWriter（压缩包与存档容器都经它）。
const zips = [];
function spyZip(sink) {
  const z = { entries: [] },
    w = zipWriter(sink);
  zips.push(z);
  return {
    async add(path, size, mtime, data, signal) {
      const chunks = [],
        r = data.getReader();
      for (;;) {
        if (signal?.aborted) throw new DOMException('', 'AbortError');
        const { done, value } = await r.read();
        if (done) break;
        chunks.push(value);
      }
      const body = concat(chunks);
      assert.equal(body.length, size, 'size matches the data');
      z.entries.push({ path, text: dec(body), mtime });
      await w.add(path, size, mtime, streamOf(body), signal);
    },
    finish: () => w.finish(),
  };
}
const base = (over) => ({
  id: 'B',
  added: 1,
  updatedAt: 7,
  place: 'shelf',
  title: 'Book',
  tags: ['t'],
  bookmarks: [],
  mediaPos: [],
  subPick: [],
  sort: null,
  sources: [{ key: '', title: 'Book' }],
  pages: [],
  ...over,
});
const deps = (dest, over = {}) => ({
  dest,
  form: 'folder',
  rules: 'windows',
  reader: reader({}),
  zip: spyZip,
  version: '9.9.9',
  pos: (b) => (b.id === 'A' ? { name: '2.jpg', f: 0.5 } : null),
  now: () => 1000,
  ...over,
});

const A = () =>
  base({
    id: 'A',
    title: 'A',
    pages: [
      { name: '1.jpg', size: 2 },
      { name: '2.jpg', lastModified: 77 },
      { name: 'ep.mp4', subs: [{ file: 'ep.srt' }, { file: 'ep.zh.srt' }] },
    ],
    bookmarks: [{ id: 'm', page: '2.jpg', f: 0.1, created: 3 }],
  });
const files = {
  A: { '1.jpg': 'one', '2.jpg': 'two!', 'ep.mp4': 'movie' },
  C: { 'c.jpg': 'cc' },
};
const subs = { A: { 'ep.srt': 'S1' } }; // ep.zh.srt 不在：跳过，不算失败

test('folder: writes the files, the paired subtitles and hibako.hib; same names get " (2)"', async () => {
  const dest = memFolder();
  dest.items.set('A', memFolder('A')); // 目标里已有同名
  const books = [A(), base({ id: 'C', title: 'A', pages: [{ name: 'c.jpg' }] })];
  const seen = [];
  const res = await exportBooks(
    books.map((book) => ({ book, name: book.title })),
    deps(dest, { reader: reader(files, subs), progress: (p) => seen.push({ ...p }) }),
  );
  assert.equal(res.cancelled, false);
  assert.deepEqual(
    res.outcomes.map((o) => [o.ok, o.name]),
    [
      [true, 'A (2)'],
      [true, 'A (3)'],
    ],
  );
  const out = tree(dest);
  assert.deepEqual(
    Object.keys(out).filter((k) => !k.endsWith('.hib')),
    ['A (2)/1.jpg', 'A (2)/2.jpg', 'A (2)/ep.mp4', 'A (2)/ep.srt', 'A (3)/c.jpg'],
  );
  assert.equal(out['A (2)/2.jpg'], 'two!');
  assert.equal(out['A (2)/ep.srt'], 'S1');
  const { hib } = await hibOf(out['A (2)/hibako.hib']);
  assert.equal(hib.id, 'A');
  assert.equal(hib.version, '9.9.9');
  assert.equal(hib.saved, 1000);
  assert.deepEqual(hib.pos, { file: '2.jpg', f: 0.5 });
  assert.deepEqual(hib.book.bookmarks, [{ id: 'm', file: '2.jpg', f: 0.1, created: 3 }]);
  assert.equal(hib.pack, undefined);
  assert.ok(await hibOf(out['A (3)/hibako.hib']), 'every book gets its archive');
  // 进度：不倒退，最后到达总量（总量按实际大小修正）。
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].done >= seen[i - 1].done, 'progress never goes back');
  const last = seen.at(-1);
  assert.equal(last.done, last.total);
  assert.equal(last.total, 3 + 4 + 5 + 2 + 2, 'the total is the bytes actually written');
  assert.ok(seen.some((p) => p.file === 'ep.mp4' && p.index === 0));
});

test('pack: writes <name>.zip with every entry and <name>.zip.hib with the pack identity; names are kept free together', async () => {
  zips.length = 0;
  const dest = memFolder();
  dest.items.set('A.zip.hib', enc('old')); // 只有 .hib 占着名字也要避开
  const res = await exportBooks([{ book: A(), name: 'A' }], deps(dest, { form: 'cbz', reader: reader(files, subs) }));
  assert.deepEqual(
    res.outcomes.map((o) => [o.ok, o.name]),
    [[true, 'A (2)']],
  );
  assert.deepEqual(
    zips[0].entries.map((e) => [e.path, e.text]),
    [
      ['1.jpg', 'one'],
      ['2.jpg', 'two!'],
      ['ep.mp4', 'movie'],
      ['ep.srt', 'S1'],
    ],
  );
  assert.equal(zips[0].entries[1].mtime, 77, 'the page modification time is kept');
  const packBytes = dest.items.get('A (2).zip');
  const { hib } = await hibOf(dest.items.get('A (2).zip.hib'));
  assert.equal(hib.pack, await identityOf(packBytes.slice(0, 65536), packBytes.length));
  assert.equal(dec(dest.items.get('A.zip.hib')), 'old', 'existing files are untouched');
  const z = await openZip([new Blob([packBytes])]);
  assert.deepEqual(
    z.index.entries.map((e) => [e.path, e.access]),
    zips[0].entries.map((e) => [e.path, 'direct']),
    'a stored zip',
  );
});

test('a failing book is cleaned up and skipped; the next one still exports', async () => {
  for (const form of ['folder', 'cbz']) {
    const dest = memFolder();
    const bad = base({ id: 'X', title: 'X', pages: [{ name: 'c.jpg' }, { name: 'missing.jpg' }] });
    const res = await exportBooks(
      [
        { book: bad, name: 'X' },
        { book: base({ id: 'C', title: 'C', pages: [{ name: 'c.jpg' }] }), name: 'C' },
      ],
      deps(dest, { form, reader: reader({ ...files, X: { 'c.jpg': 'x' } }) }),
    );
    assert.deepEqual(
      res.outcomes.map((o) => [o.ok, o.error ?? null]),
      [
        [false, 'NotFoundError'],
        [true, null],
      ],
      form,
    );
    assert.deepEqual([...dest.items.keys()], form === 'folder' ? ['C'] : ['C.zip', 'C.zip.hib'], form);
  }
});

test('cancel: the current book is removed, finished books stay, the rest are listed as cancelled', async () => {
  for (const form of ['folder', 'cbz']) {
    const dest = memFolder(),
      ctl = new AbortController();
    const slow = (bytes) =>
      new ReadableStream({
        async pull(c) {
          if (slow.sent) {
            await new Promise((r) => setTimeout(r, 5));
            return c.close();
          }
          slow.sent = true;
          c.enqueue(bytes);
          ctl.abort(); // 写了一块之后取消
        },
      });
    const books = [
      base({ id: 'C', title: 'C', pages: [{ name: 'c.jpg' }] }),
      base({ id: 'D', title: 'D', pages: [{ name: 'd.jpg' }] }),
      base({ id: 'E', title: 'E', pages: [{ name: 'e.jpg' }] }),
    ];
    const res = await exportBooks(
      books.map((book) => ({ book, name: book.title })),
      deps(dest, {
        form,
        signal: ctl.signal,
        reader: reader(
          { C: { 'c.jpg': 'cc' }, D: { 'd.jpg': 'dd' }, E: { 'e.jpg': 'ee' } },
          {},
          {
            stream: (bytes) => (dec(bytes) === 'dd' ? slow(bytes) : streamOf(bytes)),
          },
        ),
      }),
    );
    assert.equal(res.cancelled, true);
    assert.deepEqual(
      res.outcomes.map((o) => [o.book.id, o.ok, !!o.cancelled]),
      [
        ['C', true, false],
        ['D', false, true],
        ['E', false, true],
      ],
      form,
    );
    assert.deepEqual([...dest.items.keys()], form === 'folder' ? ['C'] : ['C.zip', 'C.zip.hib'], form);
  }
});

test('a name the system refuses is rewritten with the windows rules and retried once', async () => {
  const reject = (n) => {
    if (n.includes(':')) throw new TypeError('bad name');
  };
  const dest = memFolder('root', { reject });
  const res = await exportBooks(
    [{ book: base({ id: 'C', title: 'a:b', pages: [{ name: 'c.jpg' }] }), name: 'a:b' }],
    deps(dest, { rules: 'linux', reader: reader(files) }),
  );
  assert.deepEqual(
    res.outcomes.map((o) => [o.ok, o.name, o.retried]),
    [[true, 'a：b', true]],
  );
  assert.deepEqual(Object.keys(tree(dest)), ['a：b/c.jpg', 'a：b/hibako.hib']);
  // 改写后不变（已经合法）的名字被拒绝：直接失败，不重试。
  const refuse = memFolder('root', {
    reject: () => {
      throw new DOMException('', 'NotAllowedError');
    },
  });
  const r2 = await exportBooks(
    [{ book: base({ id: 'C', title: 'ok', pages: [{ name: 'c.jpg' }] }), name: 'ok' }],
    deps(refuse, { reader: reader(files) }),
  );
  assert.deepEqual(
    r2.outcomes.map((o) => [o.ok, o.error, o.retried]),
    [[false, 'NotAllowedError', undefined]],
  );
});

test('virtual book: numbered pages from the original books, ranges and renamed subtitle choice in the archive', async () => {
  const S = base({
    id: 'S',
    title: 'S',
    pages: [{ name: 'ep.mp4', subs: [{ file: 'ep.zh.srt' }] }, { name: 'a.jpg' }],
  });
  const books = new Map([['S', S]]);
  bind((id) => books.get(id));
  const V = base({
    id: 'V',
    virtual: true,
    title: 'V',
    sources: [],
    ordered: 'manual',
    pages: [
      { name: 'v1', file: 'ep.mp4', ref: { book: 'S', page: 'ep.mp4' }, a: 5, b: 9 },
      { name: 'v2', file: 'a.jpg', ref: { book: 'S', page: 'a.jpg' } },
    ],
    subPick: [{ page: 'v1', f: 'ep.zh.srt' }],
  });
  books.set('V', V);
  const dest = memFolder();
  await exportBooks(
    [{ book: V, name: 'V' }],
    deps(dest, { reader: reader({ S: { 'ep.mp4': 'mv', 'a.jpg': 'img' } }, { S: { 'ep.zh.srt': 'zh' } }) }),
  );
  const out = tree(dest);
  assert.deepEqual(Object.keys(out), ['V/0001 ep.mp4', 'V/0002 a.jpg', 'V/0001 ep.zh.srt', 'V/hibako.hib']);
  const { hib } = await hibOf(out['V/hibako.hib']);
  assert.deepEqual(hib.book.pages, [{ file: '0001 ep.mp4', a: 5, b: 9 }]);
  assert.deepEqual(hib.book.subPick, [{ file: '0001 ep.mp4', f: '0001 ep.zh.srt' }]);
  bind(() => undefined);
});

test('virtual book with slicing: cut media, shifted subtitles, archive times minus the cut; uncut ones copied whole with the reason', async () => {
  const S = base({ id: 'S', title: 'S', pages: [{ name: 'ep.mp4', subs: [{ file: 'ep.zh.srt' }] }] });
  const books = new Map([['S', S]]);
  bind((id) => books.get(id));
  const srt =
    '1\n00:00:03,000 --> 00:00:04,500\nbefore\n\n2\n00:00:06,000 --> 00:00:07,000\ninside\n\n3\n00:00:25,000 --> 00:00:26,000\nlater\n';
  const V = base({
    id: 'V',
    virtual: true,
    title: 'V',
    sources: [],
    ordered: 'manual',
    pages: [
      { name: 'v1', file: 'ep.mp4', ref: { book: 'S', page: 'ep.mp4' }, a: 5, b: 9 },
      { name: 'v2', file: 'ep.mp4', ref: { book: 'S', page: 'ep.mp4' }, a: 20 },
    ],
    bookmarks: [
      { id: 'in', page: 'v1', t: 6, name: 'in', created: 1 },
      { id: 'out', page: 'v1', t: 12, name: 'out', created: 1 },
      { id: 'two', page: 'v2', t: 25, name: 'two', created: 1 },
      { id: 'early', page: 'v2', t: 3, name: 'early', created: 1 },
    ],
    mediaPos: [
      { page: 'v1', t: 7 },
      { page: 'v2', t: 3 },
    ],
  });
  books.set('V', V);
  for (const form of ['folder', 'cbz']) {
    const calls = [],
      dest = memFolder();
    const slice = async (src, name, a, b) => {
      calls.push([name, a, b, src.size]);
      return a === 5 ? { data: new Blob([enc('CUT')]), start: 4 } : 'subtitles';
    };
    const res = await exportBooks(
      [{ book: V, name: 'V' }],
      deps(dest, { form, slice, reader: reader({ S: { 'ep.mp4': 'MOVIE-FULL' } }, { S: { 'ep.zh.srt': srt } }) }),
    );
    const o = res.outcomes[0];
    assert.equal(o.ok, true, form);
    assert.deepEqual(calls, [
      ['ep.mp4', 5, 9, 10],
      ['ep.mp4', 20, null, 10],
    ]);
    assert.deepEqual(o.uncut, [{ path: '0002 ep.mp4', reason: 'subtitles' }], form);
    let files, hibBytes;
    if (form === 'folder') {
      const t = tree(dest);
      files = Object.fromEntries(Object.entries(t).map(([k, v]) => [k.slice(2), v]));
      hibBytes = t['V/hibako.hib'];
    } else {
      const z = zips.at(-2); // 包在前，存档容器在后
      files = Object.fromEntries(z.entries.map((e) => [e.path, e.text]));
      hibBytes = dest.items.get('V.zip.hib');
    }
    assert.equal(files['0001 ep.mp4'], 'CUT', form);
    assert.equal(files['0002 ep.mp4'], 'MOVIE-FULL', form + ': uncut copied whole');
    assert.equal(
      files['0001 ep.zh.srt'],
      '1\n00:00:00,000 --> 00:00:00,500\nbefore\n\n2\n00:00:02,000 --> 00:00:03,000\ninside\n\n',
      form + ': shifted to the cut window [4, 9]',
    );
    assert.equal(files['0002 ep.zh.srt'], srt, form + ': whole copy keeps the subtitles as they are');
    const { hib } = await hibOf(hibBytes);
    assert.deepEqual(hib, o.hib, form + ': the outcome carries what was written');
    assert.deepEqual(hib.book.pages, [
      { file: '0001 ep.mp4', a: 1, b: 5 },
      { file: '0002 ep.mp4', a: 20 },
    ]);
    assert.deepEqual(
      hib.book.bookmarks.map((m) => [m.id, m.file, m.t]),
      [
        ['in', '0001 ep.mp4', 2],
        ['two', '0002 ep.mp4', 25],
      ],
      form + ': only bookmarks in the range, minus the cut',
    );
    assert.deepEqual(hib.book.mediaPos, [{ file: '0001 ep.mp4', t: 3 }]);
  }
  // 没有 slice：整文件复制，不出现 uncut。
  const dest = memFolder(),
    res = await exportBooks(
      [{ book: V, name: 'V' }],
      deps(dest, { reader: reader({ S: { 'ep.mp4': 'MOVIE-FULL' } }) }),
    );
  assert.equal(res.outcomes[0].uncut, undefined);
  assert.equal(tree(dest)['V/0001 ep.mp4'], 'MOVIE-FULL');
  // 剪的时候取消：这本书记为取消、清掉。
  const ac = new AbortController(),
    dest2 = memFolder();
  const r2 = await exportBooks(
    [{ book: V, name: 'V' }],
    deps(dest2, {
      signal: ac.signal,
      reader: reader({ S: { 'ep.mp4': 'MOVIE-FULL' } }),
      slice: async () => {
        ac.abort();
        throw new DOMException('', 'AbortError');
      },
    }),
  );
  assert.deepEqual([r2.outcomes[0].ok, r2.outcomes[0].cancelled], [false, true]);
  assert.deepEqual(tree(dest2), {});
  bind(() => undefined);
});

test('the archive is a stored zip: book.json first, then the keepsake images (deduplicated) referenced from it', async () => {
  for (const form of ['folder', 'cbz']) {
    zips.length = 0;
    const dest = memFolder(),
      img = (s) => new Blob([enc(s)], { type: 'image/webp' }),
      store = {
        'A:cover': { blob: img('cover'), w: 320, h: 450 },
        'A:bm:m': { blob: img('mark'), w: 320, h: 450 },
        'A:bm:x': { blob: img('cover'), w: 1, h: 1 }, // 书签不在：不取
        'A:vt:ep.mp4': { blob: img('cover'), w: 320, h: 180 }, // 与封面同一张：只放一份
      },
      asked = [];
    const book = A();
    book.fp = { pic: '1.jpg', thumb: true };
    const res = await exportBooks(
      [{ book, name: 'A' }],
      deps(dest, {
        form,
        reader: reader(files, subs),
        thumb: async (key) => {
          asked.push(key);
          if (key === 'A:bm:m') throw new Error('broken store'); // 读不到的跳过，不算失败
          return store[key];
        },
      }),
    );
    assert.equal(res.outcomes[0].ok, true, form);
    assert.deepEqual(asked, ['A:cover', 'A:bm:m', 'A:vt:ep.mp4'], form + ': only the keepsakes of this book');
    const bytes = form === 'folder' ? tree(dest)['A/hibako.hib'] : dest.items.get('A.zip.hib'),
      z = await openZip([new Blob([bytes])]),
      box = await hibOf(bytes);
    assert.deepEqual(
      z.index.entries.map((e) => [e.path.replace(/[0-9a-f]{32}/, '#'), e.access]),
      [
        ['book.json', 'direct'],
        ['thumbs/#.webp', 'direct'],
      ],
      form,
    );
    const ref = box.hib.thumbs.cover.img;
    assert.deepEqual(box.hib.thumbs, {
      cover: { img: ref, w: 320, h: 450, pic: '1.jpg' },
      vt: { 'ep.mp4': { img: ref, w: 320, h: 180 } },
    });
    assert.equal(await (await box.image(ref)).text(), 'cover');
  }
});

test('cancelling while the archive is written leaves nothing of the book', async () => {
  for (const form of ['folder', 'cbz']) {
    const dest = memFolder(),
      ctl = new AbortController();
    const res = await exportBooks(
      [{ book: base({ id: 'C', title: 'C', pages: [{ name: 'c.jpg' }] }), name: 'C' }],
      deps(dest, {
        form,
        signal: ctl.signal,
        reader: reader(files),
        thumb: async () => {
          ctl.abort();
          return { blob: new Blob([enc('x')]), w: 1, h: 1 };
        },
      }),
    );
    assert.deepEqual(
      res.outcomes.map((o) => [o.ok, !!o.cancelled]),
      [[false, true]],
      form,
    );
    assert.deepEqual([...dest.items.keys()], [], form);
  }
});
