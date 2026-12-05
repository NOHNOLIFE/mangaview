export type ScrubDirection = 'seek' | 'scroll';

export const DECIDE = 8,
  RATIO = 2,
  FIRST = 2,
  HOLD = 60,
  SPAN_MIN = 30,
  SPAN_MAX = 300,
  HYSTERESIS = 0.25;
export function direction(dx: number, dy: number, slop = DECIDE): ScrubDirection | null {
  if (Math.abs(dx) <= slop && Math.abs(dy) <= slop) return null;
  return Math.abs(dx) >= RATIO * Math.abs(dy) ? 'seek' : 'scroll';
}
export const span = (d: number): number => (d > 0 ? Math.min(d, Math.max(SPAN_MIN, Math.min(SPAN_MAX, d / 4))) : 0);
// dx === 0（拖回起点）时沿用上次方向；HYSTERESIS 防止指针在整秒分界抖动时来回跳
export function offset(dx: number, width: number, d: number, prev: number | null = null): number {
  if (!(width > 0) || !(d > 0)) return 0;
  const sign = dx < 0 ? -1 : dx > 0 ? 1 : prev != null && prev < 0 ? -1 : 1,
    far = Math.abs(dx) - HOLD;
  if (far <= 0) return sign * FIRST;
  const raw = sign * (FIRST + (far / width) * span(d));
  if (prev != null && Math.sign(prev) === sign && Math.abs(raw - prev) < 0.5 + HYSTERESIS) return prev;
  return Math.round(raw);
}
