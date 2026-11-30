// 图标登记：src/ui/icons.mjs 是唯一的表；用到的图标都已登记，登记的图标都有人用（index.html、src/ 里的字符串字面量）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { ICONS } from '../../src/ui/icons.mjs';

const root = new URL('../../', import.meta.url);
async function walk(dir) {
  const out = [];
  for (const e of await readdir(new URL(dir, root), { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...(await walk(dir + e.name + '/')));
    else if (e.name.endsWith('.mjs')) out.push(dir + e.name);
  }
  return out;
}
const files = [...(await walk('src/'))].filter((f) => f !== 'src/ui/icons.mjs');
const texts = await Promise.all(
  [...files, 'index.html'].map(async (f) => [f, await readFile(new URL(f, root), 'utf8')]),
);
// index.html 里的 logo 与渐变不在表里（非 24×24）。
const OUTSIDE = new Set(['logo', 'logoFill']);

test('every icon the code names is registered', () => {
  const calls = [
    /#i-([a-z][\w-]*)/g, // <use href="#i-x"> 与字符串里的 '#i-x'
    /\bicon\(\s*'([a-z][\w-]*)'/g, // icon('x')
    /\bsetIcon\([^,()]+,\s*'([a-z][\w-]*)'/g, // setIcon(el, 'x')
    /\bicon(?:Button)?\(\s*'([a-z][\w-]*)'/g, // iconButton('x', …)
    /\bicon:\s*'([a-z][\w-]*)'/g, // { icon: 'x' }
    /\bshow\(\s*'([a-z][\w-]*)'\s*,\s*t\(/g, // ctx.ring.show('x', 文案)
  ];
  const missing = [];
  for (const [f, text] of texts)
    for (const re of calls)
      for (const m of text.matchAll(re)) if (!(m[1] in ICONS) && !OUTSIDE.has(m[1])) missing.push(f + ': ' + m[1]);
  assert.deepEqual([...new Set(missing)], [], '用到了没有登记的图标：加到 src/ui/icons.mjs');
});

// 经「种类 → 图标」的表、按名字取图标的函数间接引用的（名字出现在表项或实参里，所在行没有 icon 字样）。
const INDIRECT = new Set([
  'blank',
  'exit',
  'fast-forward',
  'overview',
  'plus',
  'rewind',
  'sec-image',
  'shuffle',
  'sliders',
]);

test('every registered icon is used somewhere', () => {
  const lines = texts.flatMap(([, text]) => text.split('\n'));
  const used = (id) => {
    const named = new RegExp('[\'`"]' + id + '[\'`"]|#i-' + id + '\\b');
    const hits = lines.filter((l) => named.test(l));
    return (
      hits.some((l) => /icon|Icon|ICON|#i-|btn\(|button\(|ring\.show|hud\.show/.test(l)) ||
      ((INDIRECT.has(id) || id.startsWith('sort-')) && hits.length > 0)
    );
  };
  const unused = Object.keys(ICONS).filter((id) => !used(id));
  assert.deepEqual(unused, [], '登记了没人用的图标：删除，或在用到它的地方引用');
});

test('the table is in id order and one id has one shape', () => {
  const ids = Object.keys(ICONS);
  assert.deepEqual(ids, [...ids].sort(), '按 id 字母序');
  const byShape = new Map();
  for (const [id, body] of Object.entries(ICONS)) byShape.set(body, [...(byShape.get(body) ?? []), id]);
  const same = [...byShape.values()].filter((v) => v.length > 1);
  assert.deepEqual(same, [], '同形的图标合并成一个 id');
});
