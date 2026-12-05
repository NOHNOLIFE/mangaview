// 拖动惯性、指针重采样与 1€ 防抖滤波（单位：像素、毫秒）。
export interface PointerSample {
  t: number;
  x: number;
  y: number;
}
export interface Point2D {
  x: number;
  y: number;
}
export interface GlideStep {
  d: number;
  v: number;
}
export interface SteadyState {
  v: number;
  raw: number;
  rate: number;
  t: number;
}

export const SLOP = 4, // 位移超过这么多像素才算拖动，否则是点击
  SPAN = 100, // 只看松手前这么多毫秒内的移动
  REST = 60, // 松手前停住超过这么久：不带惯性
  TAU = 325, // 低速段的衰减时间常数
  KNEE = 6, // 低速段与高速段的分界速度
  FRICTION = 0.001, // 低速段的恒定摩擦减速度（像素 / 毫秒²）：把慢速的尾巴刹短
  START = 0.15, // 起步速度低于它不滑行
  END = 0.02, // 速度低于它停下
  MAX = 32; // 起步速度上限（像素 / 毫秒）
const clamp = (v: number): number => Math.max(-MAX, Math.min(MAX, v));
// 125Hz 鼠标与 60Hz 刷新率不成整数倍导致每帧采样数抖动，取帧前至多 LAG_MAX ms 位置插值平顺化
export const LAG_MAX = 12;
export function resample(samples: readonly PointerSample[], t: number): Point2D {
  const n = samples.length,
    last = samples[n - 1];
  if (n < 2) return last;
  const k = Math.max(0, n - 5),
    gap = (last.t - samples[k].t) / (n - 1 - k),
    at = t - Math.min(LAG_MAX, gap);
  if (!(gap > 0) || at >= last.t) return last;
  let i = n - 2;
  while (i > 0 && samples[i].t > at) i--;
  const a = samples[i],
    b = samples[i + 1];
  if (at <= a.t || !(b.t > a.t)) return a;
  const f = (at - a.t) / (b.t - a.t);
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}
export function velocity(samples: readonly PointerSample[], now: number): Point2D {
  const last = samples.at(-1);
  if (!last || now - last.t > REST) return { x: 0, y: 0 };
  let i = samples.findIndex((s) => last.t - s.t <= SPAN);
  // 窗口内采样间隔过短时往前多取一点，避免除以接近 0 的 dt
  if (last.t - samples[i].t < 8 && i > 0) i--;
  const first = samples[i],
    dt = last.t - first.t;
  if (dt <= 0) return { x: 0, y: 0 };
  return { x: clamp((last.x - first.x) / dt), y: clamp((last.y - first.y) / dt) };
}
export function glide(v: number, dt: number): GlideStep {
  dt = Math.max(0, dt);
  const s = Math.sign(v),
    a = Math.abs(v);
  let d = 0,
    left = dt,
    u = a;
  if (u > KNEE) {
    const acc = KNEE / TAU + FRICTION,
      t1 = (u - KNEE) / acc;
    if (left <= t1) return { d: s * (u * left - (acc * left * left) / 2), v: s * (u - acc * left) };
    d = (u * u - KNEE * KNEE) / (2 * acc);
    left -= t1;
    u = KNEE;
  }
  const c = FRICTION * TAU,
    run = Math.min(left, TAU * Math.log(1 + u / c)),
    k = Math.exp(-run / TAU);
  return { d: s * (d + (u + c) * TAU * (1 - k) - c * run), v: s * Math.max(0, (u + c) * k - c) };
}
// 1€ 低通滤波：慢拖截止频率低以滤手抖，快拖截止频率随速度升高以免滞后
const STEADY_MIN = 1.2,
  STEADY_BETA = 0.01,
  STEADY_RATE = 2;
const blend = (hz: number, dt: number): number => 1 / (1 + 1000 / (2 * Math.PI * hz) / dt);
export function steady(state: SteadyState | null, v: number, t: number): SteadyState {
  if (!state) return { v, raw: v, rate: 0, t };
  const dt = t - state.t;
  if (!(dt > 0)) return state;
  const rate = state.rate + blend(STEADY_RATE, dt) * (((v - state.raw) / dt) * 1000 - state.rate),
    a = blend(STEADY_MIN + STEADY_BETA * Math.abs(rate), dt);
  return { v: state.v + a * (v - state.v), raw: v, rate, t };
}
export function stack(prev: number, v: number): number {
  if (!prev || Math.abs(v) < START || Math.sign(prev) !== Math.sign(v)) return v;
  return clamp(prev + v);
}
