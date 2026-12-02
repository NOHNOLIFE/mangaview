// 轮换按钮的纯规则（界面在 ui/cycle.ts）：下一个状态。
// step(状态列表, 当前值, d) → 下一个值：d 为 ±1，两端相接；不认识的当前值从第一个算起。
export function step<T>(values: readonly T[], v: unknown, d = 1): T {
  const i = values.indexOf(v as T),
    n = values.length;
  if (i < 0) return values[0];
  return values[(i + (d < 0 ? n - 1 : 1)) % n];
}
