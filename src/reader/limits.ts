// @ts-nocheck
// 读取与排版的上限（可调，测试会改小）。
// read：单张图（或媒体文件）读取 + 解码的上限（毫秒），留足机械硬盘唤醒的时间。
// strip：正文长条在 DOM 里的高度上限（像素，见 view.ts 的「窗口化」）：Chrome 把元素高度夹在约 3355 万 px，页面缩放时按比例更小，500% 下仍安全。
export const limits = { read: 30000, strip: 6000000 };
// 顶部工具栏与底部总控栏的共同高度 BAR_H（两行各 44px，含内边距与边框）和它们离窗口边缘的距离 BAR_GAP。
// 正文首尾保险区的高度 = BAR_H + 2 × BAR_GAP（view.ts 的 ZONE_H）：滚到书首 / 书尾时，浮出的栏正好与保险区上下对齐、两侧留同样的边距。
// 与 style.css 的 --bar-h / --bar-gap 是同一组数（tests/core/limits.test.mjs 把关），改动要两处一起改。
export const BAR_H = 108,
  BAR_GAP = 12;
