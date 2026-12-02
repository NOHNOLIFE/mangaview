// 横向拖动快进 / 快退的纯逻辑（手势在 media/surface.ts，方向判定由 ui/dragscroll.ts 调用）：
// - 方向：位移超过 DECIDE 像素后一次判定并锁定：明显横向（|dx| ≥ RATIO × |dy|）才是定位，否则是原有的拖动滚动（右键跳字幕用同一判定，竖向什么也不做）。
// - 起步：锁定为横向后偏移立即是 ±FIRST 秒（方向随位移的正负）；横向位移不超过 HOLD 像素时保持 FIRST 秒（多数时候只想挪一小步）。
// - 换算：超过 HOLD 后从 FIRST 秒起随位移连续增加，超出部分按拖过全宽对应 span(时长)：时长的四分之一，限制在 SPAN_MIN 到 SPAN_MAX 秒之间，且不超过时长。
// - 偏移按整秒（offset），带少许回差：指针在两个整秒的分界上抖动时数字不来回跳；目标时间夹在 0 到时长之间（target）。
export type ScrubDirection = 'seek' | 'scroll';

export const DECIDE = 8,
  RATIO = 2,
  FIRST = 2,
  HOLD = 60,
  SPAN_MIN = 30,
  SPAN_MAX = 300,
  HYSTERESIS = 0.25;
// 方向：还没超过阈值为 null，否则 'seek'（明显横向）或 'scroll'。
export function direction(dx: number, dy: number, slop = DECIDE): ScrubDirection | null {
  if (Math.abs(dx) <= slop && Math.abs(dy) <= slop) return null;
  return Math.abs(dx) >= RATIO * Math.abs(dy) ? 'seek' : 'scroll';
}
// 拖过全宽对应的秒数（时长未知或为 0 时为 0）。
export const span = (d: number): number => (d > 0 ? Math.min(d, Math.max(SPAN_MIN, Math.min(SPAN_MAX, d / 4))) : 0);
// 偏移（整秒，至少 ±FIRST）：dx 为从按下处起的横向位移，width 为全宽，d 为时长，prev 为上一次的结果（没有为 null）。
// dx 为 0（拖回了起点）时沿用上一次的方向。时长或宽度未知时为 0。
export function offset(dx: number, width: number, d: number, prev: number | null = null): number {
  if (!(width > 0) || !(d > 0)) return 0;
  const sign = dx < 0 ? -1 : dx > 0 ? 1 : prev != null && prev < 0 ? -1 : 1,
    far = Math.abs(dx) - HOLD;
  if (far <= 0) return sign * FIRST;
  const raw = sign * (FIRST + (far / width) * span(d));
  if (prev != null && Math.sign(prev) === sign && Math.abs(raw - prev) < 0.5 + HYSTERESIS) return prev;
  return Math.round(raw);
}
