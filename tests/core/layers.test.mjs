// 分层（开发文档 guide/code.md）：
// - src/core/ 只引用 src/core/：不碰界面与功能模块，对外的联系只经事件（events.mjs）和 app.mjs 装配时注入的 ctx；
// - src/ui/ 是不带业务的界面件，只引用 src/ui/ 与 src/core/；
// - src/reader/ 不引用 src/shelf/：书架的动作由 shelf 的模块登记到 ctx.actions。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const IMPORT = /(?:^|[\s;])(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]/g;
// dir 下每个模块 import 的路径里，不符合 allowed 的列出来
async function outside(dir, allowed) {
  const url = new URL('../../src/' + dir + '/', import.meta.url);
  const bad = [];
  for (const name of (await readdir(url)).filter((n) => n.endsWith('.mjs'))) {
    const code = await readFile(new URL(name, url), 'utf8');
    for (const m of code.matchAll(IMPORT)) {
      const path = m[1] ?? m[2];
      if (!allowed(path)) bad.push(dir + '/' + name + ' → ' + path);
    }
  }
  return bad;
}

test('src/core/ 下的文件只 import src/core/', async () => {
  assert.deepEqual(
    await outside('core', (p) => /^\.\/[\w-]+\.mjs$/.test(p)),
    [],
    'core/ 引用了 core/ 之外的模块：改成事件，或由 app.mjs 装配时注入',
  );
});
test('src/ui/ 下的文件只 import src/ui/ 与 src/core/', async () => {
  assert.deepEqual(
    await outside('ui', (p) => /^\.\/[\w-]+\.mjs$/.test(p) || /^\.\.\/core\/[\w-]+\.mjs$/.test(p)),
    [],
    'ui/ 引用了业务目录：把差异做成参数由调用方传入',
  );
});
test('src/reader/ 不 import src/shelf/', async () => {
  assert.deepEqual(
    await outside('reader', (p) => !/^\.\.\/shelf\//.test(p)),
    [],
    'reader/ 引用了 shelf/：书架的动作由 shelf 的模块登记到 ctx.actions',
  );
});
