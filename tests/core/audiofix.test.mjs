// 老音轨兜底的判定规则（core/audiofix.ts）、同步规则（core/audiosync.ts）、页记录 page.ac 的数据约定，以及按需块不进预缓存（scripts/mv-plugin.ts、src/sw.ts）。
// 控制流程（探测 / 加载期间的暂停、定位、卸载）见 audiofixflow.test.mjs；端到端见 tests/audiofix.browser.mjs。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  FALLBACK_CODECS,
  NO_AUDIO,
  UNKNOWN,
  sniffable,
  acRecord,
  recordedCodec,
  isFallbackCodec,
  firstStep,
  needsFallback,
} from '../../src/core/audiofix.ts';
import { DRIFT, advancing, mediaAt, syncAction, gate } from '../../src/core/audiosync.ts';
import { COPY, makePages, bind } from '../../src/core/virtual.ts';
import { parse } from '../../src/core/backup.ts';
import { lazyChunks } from '../../scripts/mv-plugin.ts';

const read = (p) => readFile(new URL('../../' + p, import.meta.url), 'utf8');

test('只探测常见容器里的视频：MKV / MP4 / M4V / MOV；WebM 与其他扩展名跳过', () => {
  for (const n of ['a.mkv', 'A.MP4', 'x.m4v', 'y.mov', '带 空格.mkv']) assert.equal(sniffable(n, ''), true, n);
  assert.equal(sniffable('a.mkv', 'video/x-matroska'), true);
  assert.equal(sniffable('a.mp4', 'video/mp4'), true);
  for (const n of ['a.webm', 'a.avi', 'a.rmvb', 'a.mp3', 'a.flac', 'mkv', 'a.mkv.txt'])
    assert.equal(sniffable(n, ''), false, n);
  assert.equal(sniffable('a.mkv', 'video/webm'), false, 'MIME 是 WebM 的不探测');
  assert.equal(sniffable('a.mp4'), true, '没有 MIME 时看扩展名');
});

test('页记录 page.ac：stamp 对得上才有效，文件一变就失效；损坏的记录当作没有', () => {
  assert.deepEqual(FALLBACK_CODECS, ['ac3', 'eac3', 'dts']);
  const stamp = '1700000000000:12345';
  assert.equal(acRecord(stamp, 'aac'), stamp + '=aac');
  assert.equal(recordedCodec(acRecord(stamp, 'ac3'), stamp), 'ac3');
  assert.equal(recordedCodec(acRecord(stamp, NO_AUDIO), stamp), NO_AUDIO);
  assert.equal(recordedCodec(acRecord(stamp, UNKNOWN), stamp), UNKNOWN);
  assert.equal(recordedCodec(acRecord(stamp, 'ac3'), '1700000000001:12345'), null, '修改时间变了');
  assert.equal(recordedCodec(acRecord(stamp, 'ac3'), '1700000000000:99999'), null, '大小变了');
  for (const bad of [undefined, null, 5, '', '=ac3', stamp, stamp + '=', stamp + '=A C3', stamp + '=ac3;x'])
    assert.equal(recordedCodec(bad, stamp), null, String(bad));
  assert.equal(recordedCodec(acRecord(stamp, 'ac3'), null), null, '没有 stamp 不信记录');
});

test('每次挂源的第一步：没探测过 → 探测；ac3 / eac3 / dts → 预加载解码器；其余（无音轨、AAC、Opus、认不出）什么都不加载', () => {
  assert.equal(firstStep(null), 'probe');
  for (const c of ['ac3', 'eac3', 'dts']) assert.equal(firstStep(c), 'prepare', c);
  for (const c of [NO_AUDIO, UNKNOWN, 'aac', 'opus', 'mp3', 'flac', 'vorbis', 'truehd', 'pcm-s16'])
    assert.equal(firstStep(c), 'skip', c);
  assert.equal(isFallbackCodec('eac3'), true);
  assert.equal(isFallbackCodec('aac'), false);
  assert.equal(isFallbackCodec(null), false);
});

test('是否兜底每次现算：兜底候选且本机解不了才兜底（本机能解就不兜底）', () => {
  assert.equal(needsFallback('ac3', false), true);
  assert.equal(needsFallback('dts', false), true);
  assert.equal(needsFallback('ac3', true), false);
  assert.equal(needsFallback('aac', false), false);
  assert.equal(needsFallback(NO_AUDIO, false), false);
  assert.equal(needsFallback(null, false), false);
});

const V = (o = {}) => ({ time: 10, rate: 1, paused: false, seeking: false, ended: false, ready: true, ...o });
const A = (o = {}) => ({ running: true, anchor: { media: 10, ctx: 5, rate: 1 }, now: 5, ...o });
test('同步：视频没在走（暂停 / 定位 / 播完 / 缓冲）→ 声音停；在走而声音没开始 → 开始', () => {
  assert.equal(advancing(V()), true);
  for (const o of [{ paused: true }, { seeking: true }, { ended: true }, { ready: false }]) {
    assert.equal(advancing(V(o)), false, JSON.stringify(o));
    assert.equal(syncAction(V(o), A()), 'stop', JSON.stringify(o));
    assert.equal(syncAction(V(o), A({ running: false, anchor: null })), 'idle', JSON.stringify(o));
  }
  assert.equal(syncAction(V(), A({ running: false, anchor: null })), 'start');
  assert.equal(syncAction(V(), A({ anchor: null })), 'keep', '刚开始，等 AudioContext 恢复 / 首个缓冲');
});
test('同步：漂移在 DRIFT 内保持，超限或变速（锚点速率不同）就重新对齐', () => {
  assert.equal(mediaAt({ media: 10, ctx: 5, rate: 1.5 }, 7), 13);
  assert.equal(syncAction(V({ time: 10 }), A()), 'keep');
  assert.equal(syncAction(V({ time: 10 + DRIFT - 0.01 }), A()), 'keep');
  assert.equal(syncAction(V({ time: 10 + DRIFT + 0.01 }), A()), 'start', '视频跑到声音前面');
  assert.equal(syncAction(V({ time: 10 - DRIFT - 0.01 }), A()), 'start', '视频落在声音后面');
  assert.equal(syncAction(V({ time: 10, rate: 1.5 }), A()), 'start', '变速');
  assert.equal(
    syncAction(V({ time: 11.5, rate: 1.5 }), A({ anchor: { media: 10, ctx: 5, rate: 1.5 }, now: 6 })),
    'keep',
    '按速率推算',
  );
  assert.equal(syncAction(V({ time: 30 }), A({ now: 6 })), 'start', '定位到别处（定位结束后）');
});

test('世代令牌：换源 / 卸载作废之前的任务，新令牌有效', () => {
  const g = gate(),
    a = g.next();
  assert.equal(g.live(a), true);
  const b = g.next();
  assert.equal(g.live(a), false);
  assert.equal(g.live(b), true);
  g.cancel();
  assert.equal(g.live(b), false);
});

test('page.ac 随虚拟书抄一份（COPY），并随备份导入原样保留', async () => {
  assert.ok(COPY.includes('ac'));
  const page = { name: 'm.mkv', ac: '1:2=ac3' },
    src = { id: 'S', pages: [page], sources: [{ key: '' }] };
  bind((id) => (id === 'S' ? src : undefined));
  const [ref] = makePages([{ book: src, page }]);
  assert.equal(ref?.ac, '1:2=ac3', '虚拟页抄到记录');
  const text = JSON.stringify({
    app: 'MangaView',
    format: 2,
    exported: '2026-01-01T00:00:00Z',
    storage: {},
    books: [{ id: 'a', pages: [{ name: 'm.mkv', ac: '1:2=dts' }], sources: [{ key: '' }] }],
  });
  const data = await parse({ text: async () => text });
  assert.equal(data.books[0].pages[0].ac, '1:2=dts');
});

const chunk = (fileName, moduleIds, imports = [], isEntry = false) => ({
  type: 'chunk',
  fileName,
  moduleIds,
  imports,
  isEntry,
});
test('按需块：只被动态 import、全部来自 Mediabunny 的块不进预缓存；入口静态引到的、混有应用代码的不算', () => {
  const nm = (p) => '/proj/node_modules/' + p;
  const bundle = {
    'index.js': chunk('assets/index.js', ['/proj/src/main.ts'], ['assets/shared.js'], true),
    'shared.js': chunk('assets/shared.js', ['/proj/src/core/x.ts']),
    'core.js': chunk('assets/src-1.js', [nm('mediabunny/dist/index.js')], ['assets/shared.js']),
    'ac3.js': chunk('assets/ac3.js', [nm('@mediabunny/ac3/dist/index.js')], ['assets/src-1.js']),
    'dts.js': chunk('assets/dts.js', [nm('@mediabunny/dts/dist/index.js')]),
    'rt.js': chunk('assets/rt.js', ['\0rolldown/runtime.js']),
    'ext.js': chunk('assets/__vite-browser-external.js', ['\0vite/browser-external:fs']),
    'facade.js': chunk('assets/facade.js', [], ['assets/ac3.js']),
    'mixed.js': chunk('assets/mixed.js', [nm('mediabunny/dist/index.js'), '/proj/src/media/x.ts']),
    'eager.js': chunk('assets/eager.js', [nm('mediabunny/dist/index.js')]),
    'asset.wasm': { type: 'asset', fileName: 'assets/a.wasm' },
  };
  bundle['index.js'].imports.push('assets/eager.js');
  assert.deepEqual(lazyChunks(bundle), [
    'assets/__vite-browser-external.js',
    'assets/ac3.js',
    'assets/dts.js',
    'assets/facade.js',
    'assets/rt.js',
    'assets/src-1.js',
  ]);
});

test('sw.ts：按需块走独立的运行时缓存（缓存名不带 shell 前缀，不被换版本清理误删），清单之外的旧块在激活时清掉', async () => {
  const sw = await read('src/sw.ts'),
    plugin = await read('scripts/mv-plugin.ts');
  assert.match(sw, /declare const __MV_LAZY__: string\[\]/);
  assert.match(sw, /lazyName\s*=\s*'mangaview-lazy:'\s*\+\s*self\.registration\.scope/);
  assert.doesNotMatch(sw, /lazyName\s*=\s*prefix/, '按需缓存名不以 shell 前缀开头');
  assert.match(sw, /lazy\.includes\(key\)/);
  assert.match(sw, /cache\.put\(key, res\.clone\(\)\)/, '首次从网络取到后放进运行时缓存');
  assert.match(
    sw,
    /for \(const req of await extra\.keys\(\)\) if \(!lazy\.includes\(req\.url\)\) await extra\.delete\(req\)/,
  );
  assert.match(plugin, /!lazy\.includes\(p\)/, '预缓存清单排除按需块');
  assert.match(plugin, /replaceAll\('__MV_LAZY__'/);
});
