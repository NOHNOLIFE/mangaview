// 分层（开发文档 {HiBako_H}/pwa/docs/rules/code.md）：
// - src/core/ 只引用 src/core/ 与 src/types/：不碰界面与功能模块，对外的联系只经事件（events.ts）和 app.ts 装配时注入的 ctx；
// - src/ui/ 是不带业务的界面件，只引用 src/ui/、src/core/ 与 src/types/；
// - src/reader/ 不引用 src/shelf/：书架的动作由 shelf 的模块登记到 ctx.actions；
// - src/types/（类型契约）只引用 src/types/，唯一例外是 types/ctx.ts 可引用各目录的 types.ts（ctx 切片）；各目录的 types.ts 只引用 src/types/；
// - src/platform/（平台实现，如 platform/web/）只引用 src/platform/、src/core/ 与 src/types/；
// - src/pack/（压缩包的格式解析与 'pack' 数据源）只引用 src/pack/、src/core/ 与 src/types/，不碰 DOM：平台能力（取文件、解压缓存、流式地址）经 deps 注入。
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

test('src/core/ 下的文件只 import src/core/ 与 src/types/', async () => {
  assert.deepEqual(
    await outside('core', within('core', 'types')),
    [],
    'core/ 引用了 core/ 之外的模块：改成事件，或由 app.ts 装配时注入',
  );
});
test('src/ui/ 下的文件只 import src/ui/、src/core/ 与 src/types/', async () => {
  assert.deepEqual(
    await outside('ui', within('ui', 'core', 'types')),
    [],
    'ui/ 引用了业务目录：把差异做成参数由调用方传入',
  );
});
test('src/reader/ 不 import src/shelf/', async () => {
  assert.deepEqual(
    await outside('reader', (spec, target) => !target?.startsWith('shelf/')),
    [],
    'reader/ 引用了 shelf/：书架的动作由 shelf 的模块登记到 ctx.actions',
  );
});
test('src/types/ 下的文件只 import src/types/（ctx.ts 另可 import 各目录的 types.ts）', async () => {
  assert.deepEqual(
    await outside(
      'types',
      (spec, target) => within('types')(spec, target) || (target !== null && /^[a-z]+\/types\.ts$/.test(target)),
    ),
    [],
    'types/ 是类型契约，不依赖任何实现目录；ctx 切片只在 types/ctx.ts 里汇合',
  );
});
test('各目录的 types.ts（ctx 切片）只 import src/types/', async () => {
  const bad = [];
  for (const dir of ['core', 'ui', 'reader', 'shelf', 'marks', 'media', 'panels']) {
    const code = await readFile(new URL('../../src/' + dir + '/types.ts', import.meta.url), 'utf8').catch(() => '');
    for (const m of code.matchAll(IMPORT)) {
      const spec = m[1] ?? m[2];
      if (!spec.startsWith('../types/')) bad.push(dir + '/types.ts → ' + spec);
    }
  }
  assert.deepEqual(bad, [], '目录切片只能 import ../types/*.ts：被多个目录用到的形状放进 src/types/');
});
test('src/platform/ 下的文件只 import src/platform/、src/core/ 与 src/types/', async () => {
  assert.deepEqual(
    await outside('platform', within('platform', 'core', 'types')),
    [],
    'platform/ 不引用界面与功能目录；core/ 也不引用 platform/（见上面 core 的测试）',
  );
});
test('src/pack/ 下的文件只 import src/pack/、src/core/ 与 src/types/，不碰 DOM', async () => {
  assert.deepEqual(
    await outside('pack', within('pack', 'core', 'types')),
    [],
    'pack/ 不引用界面、功能与 platform/ 目录：平台能力由 app.ts 装配时经 createPackProvider(deps) 注入',
  );
  const url = new URL('../../src/pack/', import.meta.url),
    bad = [];
  for (const name of (await readdir(url).catch(() => [])).filter((n) => n.endsWith('.ts'))) {
    const code = (await readFile(new URL(name, url), 'utf8')).replace(/^\s*\/\/.*$/gm, '');
    for (const m of code.matchAll(/\b(document|window|navigator|localStorage|indexedDB)\b/g))
      bad.push(name + ' → ' + m[1]);
  }
  assert.deepEqual(bad, [], 'pack/ 要能在 Node 里单测：不直接用 DOM 与浏览器全局对象');
});
