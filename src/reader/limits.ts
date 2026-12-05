// read 留足机械硬盘唤醒时间；strip 避开 Chrome 单元素约 3355 万 px 上限（500% 缩放下仍安全）。
export const limits = { read: 30000, strip: 6000000 };
// 须与 style.css 的 --bar-h / --bar-gap 保持一致，供正文首尾保险区与浮栏对齐。
export const BAR_H = 108,
  BAR_GAP = 12;
