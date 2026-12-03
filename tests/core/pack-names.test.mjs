// 压缩包文件名编码的选择（src/pack/zip.ts pickEncoding / nameScore）：没有 UTF-8 标志的包，UTF-8 严格解码成功即用，
// 否则 GBK 与 Shift_JIS 按合理性打分选（整包一种）。样本是现场按编码表反查得到的字节（不读任何真实文件）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { openZip, pickEncoding, nameScore } from '../../src/pack/zip.ts';
import { makeZip } from '../packfix.mjs';

// 字符 → 字节：用 TextDecoder 把全部单 / 双字节组合解一遍，反查出编码表（Node 自带完整的 ICU）。
const tables = new Map();
function table(enc) {
  if (tables.has(enc)) return tables.get(enc);
  const d = new TextDecoder(enc, { fatal: true }),
    map = new Map();
  const put = (bytes) => {
    try {
      const s = d.decode(Uint8Array.from(bytes));
      if ([...s].length === 1 && !map.has(s)) map.set(s, bytes);
    } catch {}
  };
  for (let a = 0; a < 256; a++) put([a]);
  for (let a = 0x81; a < 0xff; a++) for (let b = 0x40; b < 0xff; b++) put([a, b]);
  tables.set(enc, map);
  return map;
}
const encode = (s, enc) =>
  Buffer.from(
    [...s].flatMap((c) => {
      const b = table(enc).get(c);
      if (!b) throw Error(enc + ' has no ' + c);
      return b;
    }),
  );
const pick = (names, enc) => pickEncoding(names.map((n) => encode(n, enc)));
const paths = async (names, enc) =>
  (await openZip([new Blob([makeZip(names.map((n) => ({ name: encode(n, enc), data: 'x' })))])])).index.entries.map(
    (e) => e.path,
  );

const CHINESE = ['第一卷/封面.jpg', '第一卷/001.jpg', '我的漫画合集/目录.txt', '中文版 第02话.png'];
const JAPANESE = ['テスト/01.jpg', 'ひらがなとカタカナ.png', 'おまけ漫画/表紙.jpg'];
const KANJI = ['東方紅魔郷/表紙.jpg', '東方紅魔郷/本文01.jpg'];
const MIXED = [
  '魔法少女まどか☆マギカ 第1話/扉絵.jpg',
  '[サークル名] 同人誌タイトル (オリジナル)/001.jpg',
  '漫画 全集/後書き.png',
];

test('中文名（GBK）选 GBK', async () => {
  assert.equal(pick(CHINESE, 'gbk'), 'gbk');
  assert.deepEqual(await paths(CHINESE, 'gbk'), CHINESE);
});
test('日文假名名（Shift_JIS）选 Shift_JIS：GBK 也能无错解出时按打分', async () => {
  assert.equal(pick(JAPANESE, 'shift_jis'), 'shift_jis');
  assert.deepEqual(await paths(JAPANESE, 'shift_jis'), JAPANESE);
});
test('只有汉字的日文名（Shift_JIS）也选 Shift_JIS', async () => {
  const raws = KANJI.map((n) => encode(n, 'shift_jis'));
  // 这些字节 GBK 也能无错解出（乱码），只靠能否解码会选错
  const gbk = new TextDecoder('gbk', { fatal: true });
  assert.ok(raws.every((r) => gbk.decode(r) !== '' && !KANJI.includes(gbk.decode(r))));
  assert.equal(pickEncoding(raws), 'shift_jis');
  assert.deepEqual(await paths(KANJI, 'shift_jis'), KANJI);
});
test('中日混合（汉字 + 假名 + 符号）的 Shift_JIS 名选 Shift_JIS', async () => {
  assert.equal(pick(MIXED, 'shift_jis'), 'shift_jis');
  assert.deepEqual(await paths(MIXED, 'shift_jis'), MIXED);
});
test('一个包里中文名与 ASCII 名混在一起：ASCII 不计分，按其余的选', () => {
  assert.equal(pickEncoding([Buffer.from('cover.jpg'), encode('第一话.jpg', 'gbk'), Buffer.from('02.jpg')]), 'gbk');
  assert.equal(pickEncoding([Buffer.from('cover.jpg'), encode('第1話.jpg', 'shift_jis')]), 'shift_jis');
});
test('UTF-8 严格解码成功即用；打分：常用字加分，半角片假名与 GBK 生僻字扣分', () => {
  assert.equal(pickEncoding([Buffer.from('中文/テスト.jpg', 'utf8')]), 'utf-8');
  assert.equal(pickEncoding([Buffer.from('abc')]), 'utf-8');
  const zh = encode('中文', 'gbk'),
    ja = encode('テスト', 'shift_jis');
  assert.ok(nameScore(zh, 'gbk') > 0 && nameScore(zh, 'shift_jis') < 0, '中文的 GBK 字节在 Shift_JIS 里是半角片假名');
  assert.ok(nameScore(ja, 'shift_jis') > 0 && nameScore(ja, 'gbk') < 0, 'テスト的字节在 GBK 里是扩展区的生僻字');
  assert.equal(nameScore(Buffer.from('plain.jpg'), 'gbk'), 0);
});
