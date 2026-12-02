// 分层（开发文档 guide/code.md）：
// - src/core/ 只引用 src/core/：不碰界面与功能模块，对外的联系只经事件（events.ts）和 app.ts 装配时注入的 ctx；
// - src/ui/ 是不带业务的界面件，只引用 src/ui/ 与 src/core/；
// - src/reader/ 不引用 src/shelf/：书架的动作由 shelf 的模块登记到 ctx.actions；
// - src/types/（类型契约）只引用 src/types/；
// - src/platform/（平台实现，如 platform/web/）只引用 src/platform/、src/core/ 与 src/types/。
import test from 'node:test';
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { readFile, readdir } from 'node:fs/promises';

const IMPORT = /(?:^|[\s;])(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]/g;
// dir 下（含子目录）每个模块 import 的路径里，不符合 allowed 的列出来。allowed(spec, 解析后相对 src/ 的路径；非相对 import 为 null)
async function outside(dir, allowed) {
  const url = new URL('../../src/' + dir + '/', import.meta.url);
  const bad = [];
  const names = await readdir(url, { recursive: true }).catch(() => []);
  for (const name of names.map((n) => n.replaceAll('\\', '/')).filter((n) => n.endsWith('.ts'))) {
    const code = await readFile(new URL(name, url), 'utf8');
    for (const m of code.matchAll(IMPORT)) {
      const spec = m[1] ?? m[2];
      const target = spec.startsWith('.') ? posix.join(dir, posix.dirname(name), spec) : null;
      if (!allowed(spec, target)) bad.push(dir + '/' + name + ' → ' + spec);
    }
  }
  return bad;
}
const within =
  (...tops) =>
  (spec, target) =>
    target !== null && tops.includes(target.split('/')[0]);

test('src/core/ 下的文件只 import src/core/', async () => {
  assert.deepEqual(
    await outside('core', within('core')),
    [],
    'core/ 引用了 core/ 之外的模块：改成事件，或由 app.ts 装配时注入',
  );
});
test('src/ui/ 下的文件只 import src/ui/ 与 src/core/', async () => {
  assert.deepEqual(await outside('ui', within('ui', 'core')), [], 'ui/ 引用了业务目录：把差异做成参数由调用方传入');
});
test('src/reader/ 不 import src/shelf/', async () => {
  assert.deepEqual(
    await outside('reader', (spec, target) => !target?.startsWith('shelf/')),
    [],
    'reader/ 引用了 shelf/：书架的动作由 shelf 的模块登记到 ctx.actions',
  );
});
test('src/types/ 下的文件只 import src/types/', async () => {
  assert.deepEqual(await outside('types', within('types')), [], 'types/ 是类型契约，不依赖任何实现目录');
});
test('src/platform/ 下的文件只 import src/platform/、src/core/ 与 src/types/', async () => {
  assert.deepEqual(
    await outside('platform', within('platform', 'core', 'types')),
    [],
    'platform/ 不引用界面与功能目录；core/ 也不引用 platform/（见上面 core 的测试）',
  );
});
