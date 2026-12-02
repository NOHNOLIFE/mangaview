// 按磁盘上的文件重写 sw.js 的 shell 列表（根目录的壳文件 + icons/ + src/ 下全部 .mjs / .css，按字母序）。
// 新增、移动、删除 src/ 下的文件后，或合并时 shell 列表冲突，运行：node tests/sync-shell.mjs
// 列表是否同步由 tests/core/sw.test.mjs 检查；开发文档 guide/file-map.md 的文件清单带说明文字，仍需手工维护。
import { readFile, writeFile, readdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url),
  file = new URL('sw.js', root);
const src = (await readdir(new URL('src/', root), { recursive: true }))
  .map((p) => 'src/' + p.replaceAll('\\', '/'))
  .filter((p) => /\.(?:mjs|css)$/.test(p));
const icons = (await readdir(new URL('icons/', root))).map((p) => 'icons/' + p);
const list = ['app.webmanifest', 'index.html', ...icons, ...src].sort();
const text = await readFile(file, 'utf8');
const start = text.indexOf('const shell = ['),
  end = text.lastIndexOf('].map(');
if (start < 0 || end < start) throw Error('sw.js: shell list not found');
const next =
  text.slice(0, start) +
  'const shell = [\n' +
  list.map((p) => "    '" + p + "',").join('\n') +
  '\n  ' +
  text.slice(end);
if (next !== text) await writeFile(file, next);
console.log(next === text ? 'sw.js shell: up to date' : 'sw.js shell: rewritten, ' + list.length + ' files');
