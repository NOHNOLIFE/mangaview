import test from 'node:test';
import assert from 'node:assert/strict';
import { rowOf, buttonsOf, timeFits, IMAGE_BUTTONS, DIRECT, BAR_MIN, PLAY_W, GAP } from '../../src/core/filebar.mjs';

test('文件行显示什么：图片是文件名 + 按钮，视频、音频是播放键 + 进度条 + 时间，没有文件时留空', () => {
  assert.equal(rowOf('image'), 'name');
  assert.equal(rowOf('video'), 'line');
  assert.equal(rowOf('audio'), 'line');
  assert.equal(rowOf(undefined), 'none');
  assert.equal(rowOf(null), 'none');
  assert.equal(rowOf('other'), 'none');
});

test('右端的按钮：只有图片有（书签、标记范围、封面）；视频、音频的在媒体功能面板里', () => {
  assert.deepEqual(buttonsOf('image'), ['bookmark', 'section', 'cover']);
  assert.deepEqual(buttonsOf('video'), []);
  assert.deepEqual(buttonsOf('audio'), []);
  assert.deepEqual(buttonsOf(undefined), []);
  assert.deepEqual(IMAGE_BUTTONS.slice(0, 2), DIRECT, '两个书签按钮由 trackbar 组件排在最前');
  const a = buttonsOf('image');
  a.pop();
  assert.equal(buttonsOf('image').length, 3, '返回的是副本');
  for (const k of ['image', 'video', 'audio']) assert.ok(!buttonsOf(k).includes('subs'), k);
});

test('窄窗口：进度条留不出最小宽度时收起时间', () => {
  const timeW = 90;
  const need = PLAY_W + timeW + 2 * GAP + BAR_MIN;
  assert.equal(timeFits(need, timeW), true);
  assert.equal(timeFits(need - 1, timeW), false);
  assert.equal(timeFits(1000, timeW), true);
  assert.equal(timeFits(150, timeW), false);
  assert.equal(timeFits(200, 0), true, '时间宽度未知（0）时按没有时间算');
});
