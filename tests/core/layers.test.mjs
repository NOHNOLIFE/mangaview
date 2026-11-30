// 分层：src/core/ 下的文件只引用 src/core/（不引用 reader/、ui/、shelf/ 等界面与功能模块），core 对外的联系只经事件（events.mjs）和 app.mjs 装配时注入的 ctx。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

test('src/core/ 下的文件只 import src/core/', async () => {
  const dir = new URL('../../src/core/', import.meta.url);
  const bad = [];
  for (const name of (await readdir(dir)).filter((n) => n.endsWith('.mjs'))) {
    const code = await readFile(new URL(name, dir), 'utf8');
    for (const m of code.matchAll(
      /(?:^|[\s;])(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]/g,
    )) {
      const path = m[1] ?? m[2];
      if (!/^\.\/[\w-]+\.mjs$/.test(path)) bad.push(name + ' → ' + path);
    }
  }
  assert.deepEqual(bad, [], 'core/ 引用了 core/ 之外的模块：改成事件，或由 app.mjs 装配时注入');
});
