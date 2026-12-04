// core/scan.ts：随书存档（.hib）的识别与书的边界（提案 book-export §4、§12）。用内存目录树驱动 FsDriver，不碰真实文件系统。
import test from 'node:test';
import assert from 'node:assert/strict';
import { scan, handleGroups, listDir, skipped, usePacks, useHibOpen, hibOf, hibDir } from '../../src/core/scan.ts';
import { openZip } from '../../src/pack/zip.ts';
import { makeZip } from '../packfix.mjs';

useHibOpen(openZip); // 存档是 zip 容器（装配时 shelf/import.ts 注入）

class MemFile {
  kind = 'file';
  constructor(name, text = '') {
    Object.assign(this, { name, text });
  }
}
class MemDir {
  kind = 'directory';
  constructor(name, kids = []) {
    Object.assign(this, { name, kids });
  }
}
function memDriver() {
  const stats = { getFile: 0 };
  const io = {
    async *values(dir) {
      yield* dir.kids;
    },
    async child(dir, name) {
      const k = dir.kids.find((x) => x.kind === 'file' && x.name === name);
      if (!k) throw new DOMException('', 'NotFoundError');
      return k;
    },
    async getFile(ref) {
      stats.getFile++;
      return new File([ref.text], ref.name);
    },
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    isSameEntry: async (a, b) => a === b,
  };
  return { io, stats };
}
const hibJson = (fields = {}) =>
  JSON.stringify({ app: 'HiBako', kind: 'book', format: 1, id: 'b1', updatedAt: 5, book: { title: 'T' }, ...fields });
// 存档容器：book.json 与 thumbs/ 下的图。
const hibText = (fields = {}, images = {}) =>
  makeZip([
    { name: 'book.json', data: hibJson(fields) },
    ...Object.entries(images).map(([name, data]) => ({ name, data: Buffer.from(data) })),
  ]);
const pics = (...names) => names.map((n) => new MemFile(n, 'x'));
const all = async (gen) => {
  const out = [];
  for await (const g of gen) out.push(g);
  return out;
};

test('a folder with hibako.hib is one book with all the folders below it', async () => {
  const { io } = memDriver();
  const root = new MemDir('Lib', [
    new MemDir('Exp', [
      new MemFile('hibako.hib', hibText()),
      new MemDir('Vol 1', pics('1.jpg', '2.jpg')),
      new MemDir('Vol 2', [...pics('1.jpg'), new MemDir('Deep', pics('a.jpg'))]),
      new MemDir('Inner', [new MemFile('hibako.hib', hibText({ id: 'other' })), ...pics('z.jpg')]),
    ]),
    new MemDir('Plain', pics('p.jpg')),
  ]);
  const odd = skipped(),
    groups = await all(scan(root, '', odd, io));
  assert.deepEqual(
    groups.map((g) => g.path),
    ['Lib/Exp/Vol 1', 'Lib/Exp/Vol 2', 'Lib/Exp/Vol 2/Deep', 'Lib/Exp/Inner', 'Lib/Plain'],
  );
  const h = hibOf(groups[0]);
  assert.ok(h);
  assert.equal(h.hib.id, 'b1', 'the inner hibako.hib does not start another book');
  assert.deepEqual(
    groups.slice(0, 4).map((g) => hibOf(g)),
    [h, h, h, h],
  );
  assert.equal(hibOf(groups[4]), undefined);
  assert.deepEqual([h.at, h.root, h.name, h.dir.name], ['folder', 'Lib/Exp', 'Exp', 'Exp']);
  assert.deepEqual(
    groups.slice(0, 4).map((g) => hibDir(g, h)),
    ['Vol 1', 'Vol 2', 'Vol 2/Deep', 'Inner'],
  );
  assert.equal(odd.n, 0, '.hib is not counted as an unsupported file');
  assert.ok(groups.every((g) => g.pages.every((p) => !p.name.endsWith('.hib'))));
});

test('a single folder book with hibako.hib; damaged or foreign archives are ignored; no reads without .hib', async () => {
  const { io, stats } = memDriver();
  const one = new MemDir('Book', [new MemFile('HibaKo.hib', hibText()), ...pics('1.jpg')]);
  const [g] = await all(scan(one, '', null, io));
  assert.equal(hibOf(g).root, 'Book');
  assert.equal(hibDir(g, hibOf(g)), '');
  for (const text of [
    '{oops',
    hibJson(), // 旧的纯 JSON 存档不认
    makeZip([{ name: 'book.json', data: JSON.stringify({ app: 'Other', kind: 'book', format: 1 }) }]),
    makeZip([{ name: 'book.json', data: '{oops' }]),
    '',
  ]) {
    const [x] = await all(scan(new MemDir('B', [new MemFile('hibako.hib', text), ...pics('1.jpg')]), '', null, io));
    assert.equal(hibOf(x), undefined, String(text));
  }
  stats.getFile = 0;
  await all(scan(new MemDir('N', [new MemDir('S', pics('1.jpg')), ...pics('2.jpg')]), '', null, io));
  assert.equal(stats.getFile, 0, 'scanning without .hib opens no file');
});

test('listing a folder for refresh ignores .hib', async () => {
  const { io } = memDriver();
  const r = await listDir(new MemDir('B', [new MemFile('hibako.hib', hibText()), ...pics('1.jpg')]), false, io);
  assert.deepEqual(r, { names: ['1.jpg'], pbf: [], subs: [] });
});

// 压缩包：注入一个假的 PackScanner，每个包产出包根一组（指纹「摘要:大小:文件名」）。
function fakePacks(ids) {
  const seen = [];
  usePacks(
    {
      async *scanEntries(entries) {
        for (const f of entries) {
          seen.push(f.name);
          const title = f.name.replace(/\.(zip|cbz)$/i, '');
          yield {
            title,
            path: title,
            pages: [{ name: '1.jpg' }],
            locator: { provider: 'pack', uri: '', fingerprint: ids[f.name] + ':' + f.name },
            file: [f],
          };
        }
      },
      listSource: async () => 'gone',
    },
    (n) => /\.(zip|cbz)$/i.test(n),
  );
  return seen;
}

test('an archive beside a pack pairs by name, then by the pack identity (renamed pack)', async () => {
  const { io } = memDriver();
  const seen = fakePacks({ 'A.cbz': 'aaa:10', 'B2.cbz': 'bbb:20', 'C.cbz': 'ccc:30' });
  try {
    const dir = new MemDir('Out', [
      new MemFile('A.cbz'),
      new MemFile('A.cbz.hib', hibText({ id: 'a', pack: 'zzz:1' })),
      new MemFile('B2.cbz'),
      new MemFile('B.cbz.hib', hibText({ id: 'b', pack: 'bbb:20' })),
      new MemFile('C.cbz'),
      new MemFile('Gone.cbz.hib', hibText({ id: 'g', pack: 'nope:1' })),
    ]);
    const odd = skipped(),
      groups = await all(scan(dir, '', odd, io, { issues: [] }));
    assert.deepEqual(seen, ['A.cbz', 'B2.cbz', 'C.cbz'], '.cbz.hib is not treated as a pack');
    assert.equal(odd.n, 0);
    const by = Object.fromEntries(groups.map((g) => [g.title, hibOf(g)]));
    assert.equal(by.A.hib.id, 'a', 'same name wins even if pack differs');
    assert.deepEqual([by.A.at, by.A.root, by.A.name], ['pack', 'Out/A', 'A.cbz']);
    assert.equal(by.B2.hib.id, 'b', 'orphan archive pairs by pack identity');
    assert.equal(by.C, undefined);
    assert.equal(hibDir({ locator: { uri: 'sub/dir' } }, by.A), 'sub/dir');
  } finally {
    usePacks(null);
  }
});

test('a pack picked together with its .hib pairs with it', async () => {
  const { io } = memDriver();
  fakePacks({ 'X.zip': 'xxx:5' });
  try {
    const odd = skipped(),
      groups = await all(
        handleGroups([new MemFile('X.zip'), new MemFile('X.zip.hib', hibText({ id: 'x' }))], odd, io, { issues: [] }),
      );
    assert.equal(groups.length, 1);
    assert.equal(hibOf(groups[0]).hib.id, 'x');
    assert.equal(odd.n, 0);
  } finally {
    usePacks(null);
  }
});

test('the archive images are read only when asked for; without the injected reader no archive is recognised', async () => {
  const { io } = memDriver();
  const dir = () =>
    new MemDir('Book', [
      new MemFile(
        'hibako.hib',
        hibText({ thumbs: { cover: { img: 'thumbs/a.webp', w: 2, h: 3 } } }, { 'thumbs/a.webp': [7, 8] }),
      ),
      ...pics('1.jpg'),
    ]);
  const [g] = await all(scan(dir(), '', null, io));
  const h = hibOf(g);
  assert.deepEqual(h.hib.thumbs, { cover: { img: 'thumbs/a.webp', w: 2, h: 3 } });
  const blob = await h.image('thumbs/a.webp');
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [7, 8]);
  assert.equal(blob.type, 'image/webp');
  assert.equal(await h.image('thumbs/b.webp'), null);
  useHibOpen(null);
  try {
    const [x] = await all(scan(dir(), '', null, io));
    assert.equal(hibOf(x), undefined);
  } finally {
    useHibOpen(openZip);
  }
});
