import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { detect, translate } from '../../src/core/lang.mjs';

test('语言按偏好顺序匹配地区变体，否则显示英文', () => {
  for (const [list, want] of [
    [['fr-CA', 'zh-Hant-TW', 'en'], 'zh'],
    [['ko-KR'], 'ko'],
    [['ja-JP'], 'ja'],
    [['en-US', 'zh'], 'en'],
    [['fr', 'de'], 'en'],
    [[], 'en'],
  ])
    assert.equal(detect(list), want);
});
test('所有静态界面标签均有四种离线翻译', async () => {
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  for (const [, key] of html.matchAll(/data-(?:t|label|aria|placeholder)="([^"]+)"/g))
    for (const lang of ['en', 'zh', 'ja', 'ko']) assert.ok(translate(key, lang));
});

// ---- 文案 key 检查：代码里用到的 key 都有定义，定义了的 key 都有人用，四种语言齐全且占位符一致 ----
const root = new URL('../../', import.meta.url);
async function sources() {
  const out = {};
  const walk = async (dir) => {
    for (const e of await readdir(new URL(dir, root), { withFileTypes: true })) {
      if (e.isDirectory()) await walk(dir + e.name + '/');
      else if (e.name.endsWith('.mjs'))
        out['src/' + dir.slice(4) + e.name] = await (
          await readFile(new URL(dir + e.name, root), 'utf8')
        ).replaceAll('\r\n', '\n');
    }
  };
  await walk('src/');
  out['index.html'] = (await readFile(new URL('index.html', root), 'utf8')).replaceAll('\r\n', '\n');
  return out;
}
// 登记处：lang.mjs 的 strings 与各模块顶层的 extend({…})，整块都是字面量，直接求值。
function definitions(files) {
  const defs = {};
  for (const [file, text] of Object.entries(files)) {
    for (const m of text.matchAll(/^(?:extend\(|const strings = )(\{\n[\s\S]*?\n\})\)?;$/gm)) {
      const table = new Function('return ' + m[1])();
      for (const [key, value] of Object.entries(table)) (defs[key] ??= []).push({ file, value });
    }
  }
  return defs;
}
test('文案 key：不重复定义，四种语言都有且占位符一致', async () => {
  const defs = definitions(await sources());
  assert.ok(Object.keys(defs).length > 300);
  for (const [key, list] of Object.entries(defs)) {
    assert.equal(list.length, 1, key + ' 在多处定义：' + list.map((d) => d.file).join('、'));
    const { value } = list[0];
    assert.ok(Array.isArray(value) && value.length === 4, key + ' 须为 [en, zh, ja, ko]');
    value.forEach((s, i) => assert.ok(typeof s === 'string' && s.trim(), key + ' 第 ' + i + ' 种语言为空'));
    const holes = value.map((s) =>
      [...s.matchAll(/\{(\w+)\}/g)]
        .map((x) => x[1])
        .sort()
        .join(),
    );
    assert.ok(
      holes.every((h) => h === holes[0]),
      key + ' 各语言的占位符不一致：' + holes.join(' | '),
    );
  }
});
test('文案 key：用到的都有定义，定义了的都有人用', async () => {
  const files = await sources();
  const defs = definitions(files);
  const code = Object.entries(files).filter(([f]) => f !== 'src/core/lang.mjs');
  // 直接取文案的写法：t('key') / fmt('key') / sayKey('key') / setKey(el, 'key') / notice('key') / data-t|label|aria|placeholder="key"
  const call =
    /\b(?:t|fmt|sayKey|translate|notice)\(\s*['"`]([A-Za-z]\w*)['"`]|data-(?:t|label|aria|placeholder)="(\w+)"/g;
  const missing = [];
  for (const [file, text] of code)
    for (const m of text.matchAll(call)) if (!defs[m[1] ?? m[2]]) missing.push(file + ' → ' + (m[1] ?? m[2]));
  assert.deepEqual(missing, [], '用到但没有定义的 key');
  // 表驱动的写法（{ a: 'keyA' }、三元里的 'keyA' : 'keyB'）认字符串字面量；定义行本身（key: […]）不算
  // 注释里提到的不算
  const text = code.map(([, s]) => s.replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/\s.*$/gm, '')).join('\n');
  const unused = Object.keys(defs).filter((k) => !new RegExp('[\'"`]' + k + '[\'"`]').test(text));
  assert.deepEqual(unused, [], '定义了但没人用的 key');
});
