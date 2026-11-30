import test from 'node:test';
import assert from 'node:assert/strict';
import { panelBox, headIcon, disabledOf, RATE_PRESETS, PANEL_W, PANEL_H, MIN_W } from '../../src/core/mediapanel.mjs';

test('面板的尺寸：约 460 × 190，矮胖', () => {
  assert.equal(PANEL_W, 460);
  assert.equal(PANEL_H, 190);
  assert.ok(PANEL_W / PANEL_H > 2 && PANEL_W / PANEL_H < 3);
});

test('播放键触发：左缘对齐总控栏左缘；时间触发：右缘对齐总控栏右缘', () => {
  const bar = { left: 100, right: 1100 };
  assert.deepEqual(panelBox({ trigger: 'play', bar, vw: 1200 }), { left: 100, width: 460 });
  assert.deepEqual(panelBox({ trigger: 'time', bar, vw: 1200 }), { left: 640, width: 460 });
});

test('不宽于总控栏，也不出窗口', () => {
  // 总控栏比面板窄：面板与总控栏同宽、两个触发处对齐的是同一个范围
  const bar = { left: 8, right: 360 };
  assert.deepEqual(panelBox({ trigger: 'play', bar, vw: 368 }), { left: 8, width: 352 });
  assert.deepEqual(panelBox({ trigger: 'time', bar, vw: 368 }), { left: 8, width: 352 });
  // 极窄的总控栏：不小于下限，窗口放不下时夹在窗口内
  const tiny = panelBox({ trigger: 'time', bar: { left: 10, right: 100 }, vw: 320 });
  assert.equal(tiny.width, MIN_W);
  assert.ok(tiny.left >= 4 && tiny.left + tiny.width <= 320 - 4);
  const small = panelBox({ trigger: 'play', bar: { left: 0, right: 200 }, vw: 280 });
  assert.ok(small.width <= 280 - 8);
});

test('头部的类型图标', () => {
  assert.equal(headIcon('video'), 'film');
  assert.equal(headIcon('audio'), 'music');
});

test('变暗占位的按钮：全屏只有视频可用，音频没有封面，没有可去的上 / 下一个媒体时变暗', () => {
  const ids = (o) => [...disabledOf(o)].sort();
  assert.deepEqual(ids({ kind: 'video' }), []);
  assert.deepEqual(ids({ kind: 'audio' }), ['cover', 'full']);
  assert.deepEqual(ids({ kind: 'video', canPrev: false }), ['prev']);
  assert.deepEqual(ids({ kind: 'video', canNext: false, canPrev: false }), ['next', 'prev']);
  assert.deepEqual(ids({ kind: 'video', canCover: false }), ['cover']);
  assert.deepEqual(ids({ kind: 'video', failed: true }), ['cover', 'full'], '播不了的文件：全屏与封面不可用');
});

test('播放速率的常用档位与总控栏的速率一致', () => {
  assert.deepEqual(RATE_PRESETS, [0.8, 1, 1.2, 1.5, 2]);
});
