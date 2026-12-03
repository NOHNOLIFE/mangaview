// import 写错的名字要到浏览器里才报错（类型检查只管 src/ 内的 import，管不到测试里的路径字符串；合并、移动文件后最容易出）。这里静态检查：
// - src/ 里每个相对路径的 import（含动态 import('…')）都指向存在的文件；
// - 具名 import 的名字在目标文件里有导出（export const a = …, b = …; 的后续名字按 prettier 的两格缩进识别）；
// - tests/ 里写在字符串中的 src/….ts 路径（页面里的动态 import、服务器改写的文件）都存在。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const list = async (dir) =>
  (await readdir(new URL(dir + '/', root), { recursive: true }))
    .map((p) => dir + '/' + p.replaceAll('\\', '/'))
    .filter((p) => (dir === 'src' ? p.endsWith('.ts') : p.endsWith('.mjs')));
const src = Object.fromEntries(
  await Promise.all((await list('src')).map(async (p) => [p, await readFile(new URL(p, root), 'utf8')])),
);
const resolve = (from, spec) => {
  const parts = from.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
};
const ID = '[A-Za-z_$][\\w$]*';
function exportsOf(path, seen = new Set()) {
  const out = new Set();
  if (seen.has(path) || !(path in src)) return out;
  seen.add(path);
  const lines = src[path].split(/\r?\n/);
  lines.forEach((line, i) => {
    const m = line.match(
      new RegExp('^export\\s+(?:async\\s+)?(?:function\\*?|class|const|let|var|interface|type)\\s+(' + ID + ')'),
    );
    if (!m) return;
    out.add(m[1]);
    if (!/^export\s+(?:const|let|var)\b/.test(line)) return;
    for (let k = i + 1; k < lines.length && /^(?:\s|[})\]]|$)/.test(lines[k]); k++) {
      const more = lines[k].match(new RegExp('^ {2}(' + ID + ')\\s*(?:=|,|;)'));
      if (more) out.add(more[1]);
    }
  });
  for (const m of src[path].matchAll(/export\s*\{([^}]*)\}/g))
    for (const part of m[1].split(',')) {
      const name = part
        .trim()
        .split(/\s+as\s+/)
        .pop();
      if (name) out.add(name);
    }
  for (const m of src[path].matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g))
    for (const name of exportsOf(resolve(path, m[1]), seen)) out.add(name);
  return out;
}

test('src/ 里的相对 import 都指向存在的文件，具名 import 都有对应的导出', () => {
  const bad = [];
  for (const [path, text] of Object.entries(src)) {
    for (const m of text.matchAll(
      /(?:^|\n)\s*(?:import|export)\s*(?:[\w$*\s,]*?)(?:\{([^}]*)\})?\s*from\s*['"](\.[^'"]+)['"]/g,
    )) {
      const target = resolve(path, m[2]);
      if (!(target in src)) {
        bad.push(path + '：找不到 ' + m[2]);
        continue;
      }
      const have = exportsOf(target);
      for (const part of (m[1] || '').split(',')) {
        const name = part.trim().split(/\s+as\s+/)[0];
        if (name && !have.has(name)) bad.push(path + '：' + m[2] + ' 没有导出 ' + name);
      }
    }
    for (const m of text.matchAll(/import\(\s*['"](\.[^'"]+\.ts)['"]\s*\)/g))
      if (!(resolve(path, m[1]) in src)) bad.push(path + '：找不到动态 import 的 ' + m[1]);
  }
  assert.deepEqual(bad, []);
});

test('tests/ 里字符串中的 src/….ts 路径都存在', async () => {
  const bad = [];
  for (const path of await list('tests')) {
    const text = await readFile(new URL(path, root), 'utf8');
    for (const m of text.matchAll(/(?<![\w/])(?:\.\.?\/)*(src\/[\w/-]+\.ts)/g))
      if (!(m[1] in src)) bad.push(path + '：' + m[1]);
  }
  assert.deepEqual(bad, []);
});
