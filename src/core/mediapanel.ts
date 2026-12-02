// @ts-nocheck
// 媒体功能面板的纯规则（media/mediapanel.ts，tests/core/mediapanel.test.mjs 覆盖）：
// 面板的尺寸与对齐（panelBox）、各按钮在什么情况下变暗（disabledOf）、头部的类型图标、速率档位。
import { RATES } from './control.ts';
// 面板的尺寸：320 × 124（紧凑、矮胖），不宽于总控栏；MIN_W 是极窄窗口下的下限（再窄由窗口宽度夹住）。
export const PANEL_W = 320,
  PANEL_H = 124,
  MIN_W = 300;
// 触发处：'play' 播放键（面板左缘对齐总控栏左缘）、'time' 时间（右缘对齐总控栏右缘）。
export const TRIGGERS = ['play', 'time'];
// 面板的位置：bar 为总控栏的 {left, right}，vw 为窗口宽度；返回 {left, width}（夹在窗口内、留 4px 边距）。
export function panelBox({ trigger, bar, vw }) {
  const room = Math.max(MIN_W, bar.right - bar.left),
    width = Math.max(0, Math.min(PANEL_W, room, vw - 8));
  const left = trigger === 'time' ? bar.right - width : bar.left;
  return { left: Math.round(Math.max(4, Math.min(vw - width - 4, left))), width: Math.round(width) };
}
// 头部的类型图标。
export const headIcon = (kind) => (kind === 'audio' ? 'music' : 'film');
// 变暗占位的按钮（不移除，位置稳定）：file 为 {kind, failed}，其余是各自的可用性。
// 上一个 / 下一个媒体：没有可去的；全屏只有视频可用；设置为封面：音频没有画面、或不能设为封面。
export function disabledOf({ kind, failed = false, canPrev = true, canNext = true, canCover = true }) {
  const off = new Set();
  if (!canPrev) off.add('prev');
  if (!canNext) off.add('next');
  if (kind !== 'video' || failed) off.add('full');
  if (kind === 'audio' || failed || !canCover) off.add('cover');
  return off;
}
// 播放速率的常用档位（播放速率按钮的小面板里，与总控栏的滚动速率按钮同一个组件 reader/controlbar-dial.ts 的 dial）。
export const RATE_PRESETS = RATES.play.presets;
