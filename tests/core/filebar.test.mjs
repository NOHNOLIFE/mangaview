// 文件栏标题行右端按钮的排布（src/core/filebar.mjs）：各类文件有的按钮、窄窗口时哪些收进「⋯」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { BUTTONS, DIRECT, SECONDARY, buttonsOf, arrange } from '../../src/core/filebar.mjs';

test('按钮：添加书签、添加区段书签、设置为封面、全屏；次要的是设置为封面、全屏', () => {
  assert.deepEqual(BUTTONS, ['bookmark', 'section', 'cover', 'full']);
  assert.deepEqual(DIRECT, ['bookmark', 'section']);
  assert.deepEqual(SECONDARY, ['cover', 'full']);
});

test('各类文件有的按钮：图片没有全屏，音频只有书签与区段；字幕不在文件栏', () => {
  assert.deepEqual(buttonsOf('image'), ['bookmark', 'section', 'cover']);
  assert.deepEqual(buttonsOf('video'), ['bookmark', 'section', 'cover', 'full']);
  assert.deepEqual(buttonsOf('audio'), ['bookmark', 'section']);
  assert.deepEqual(buttonsOf('invalid'), []);
  assert.deepEqual(buttonsOf(undefined), []);
  for (const k of ['image', 'video', 'audio']) assert.ok(!buttonsOf(k).includes('subs'), k);
});

test('排布：有几个排几个，不留空位', () => {
  assert.deepEqual(arrange('image'), { row: ['bookmark', 'section', 'cover'], more: [] });
  assert.deepEqual(arrange('video'), { row: ['bookmark', 'section', 'cover', 'full'], more: [] });
  assert.deepEqual(arrange('audio'), { row: ['bookmark', 'section'], more: [] });
  assert.deepEqual(arrange(null), { row: [], more: [] });
});

test('窄窗口：次要按钮收进「⋯」（排在它们的位置）；只有一个次要按钮时省不出位置，照常显示', () => {
  assert.deepEqual(arrange('video', true), { row: ['bookmark', 'section', 'more'], more: ['cover', 'full'] });
  assert.deepEqual(arrange('image', true), { row: ['bookmark', 'section', 'cover'], more: [] });
  assert.deepEqual(arrange('audio', true), { row: ['bookmark', 'section'], more: [] });
  assert.deepEqual(arrange(undefined, true), { row: [], more: [] });
  for (const k of ['image', 'video', 'audio'])
    for (const compact of [false, true]) {
      const { row, more } = arrange(k, compact);
      assert.deepEqual(row.slice(0, 2), DIRECT, k + ': bookmark and section always shown');
      assert.deepEqual(
        [...row.filter((x) => x !== 'more'), ...more].sort(),
        buttonsOf(k).sort(),
        k + ': every button once',
      );
    }
});
