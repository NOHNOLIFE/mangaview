import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BAR_H, BAR_GAP } from '../../src/reader/limits.mjs';

test('栏的高度与边距：limits.mjs 的常量与 style.css 的变量是同一组数', async () => {
  const css = await readFile(new URL('../../src/style.css', import.meta.url), 'utf8'),
    px = (name) => Number(new RegExp('--' + name + ':\\s*(\\d+)px').exec(css)?.[1]);
  assert.equal(px('bar-h'), BAR_H);
  assert.equal(px('bar-gap'), BAR_GAP);
  // 两行 + 行距 4 + 上下内边距各 7 + 边框各 1
  assert.equal(2 * px('bar-row') + 4 + 2 * 7 + 2, BAR_H);
});
