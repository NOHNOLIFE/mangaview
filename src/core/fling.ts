// 拖动滚动的惯性（纯计算，界面在 src/ui/dragscroll.ts）：按松手前一小段时间的指针轨迹估算速度，速度随时间衰减，手感接近触屏系统的滚动。
// 速度单位一律是像素 / 毫秒；时间用事件和帧的时间戳（同一时间轴）。
// 衰减分两段：速度在 KNEE 以下是「摩擦力 + 空气阻力」：减速度 = v / TAU + FRICTION，v 大时接近指数衰减（每 TAU 毫秒降到 1/e，与触屏一致），
// v 小时被固定的摩擦力 FRICTION 很快刹住，所以轻轻一滑很快停下、停下的时间随速度变化，不拖一条超慢的尾巴（v 起步到停下：TAU × ln(1 + v / (FRICTION × TAU))，
// 距离 TAU × (v − FRICTION × TAU × ln(1 + v / (FRICTION × TAU)))）；KNEE 以上按恒定减速度（KNEE / TAU + FRICTION）减速，两段在 KNEE 处减速度相同、衔接平滑，
// 高速时相对衰减更慢：最快一甩（MAX）约滑 27000px，连续同方向甩可以叠加到 MAX。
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
// 拖动时把指针轨迹重采样到帧的时间：鼠标的回报率（常见 125Hz）与屏幕刷新率不成整数倍，每帧收到的采样数时多时少
//（125Hz 对 60Hz：多数帧 2 个、每 12 帧有一帧 3 个），直接用"这一帧最后的位置"会让匀速拖动的每帧位移忽大忽小。
// 做法与触屏系统的滚动相同：取帧时间往前一个采样间隔（不超过 LAG_MAX 毫秒）处的位置，在前后两个采样之间按时间插值；
// 指针停下后（那个时刻已在最后一个采样之后）就是最后的位置，总位移不变。回报率高的鼠标滞后不到一两毫秒。
// samples：按时间排列的 { t, x, y }；t：这一帧的时间（与采样同一时间轴）。返回 { x, y }。
export const LAG_MAX = 12;
export function resample(samples: readonly PointerSample[], t: number): Point2D {
  const n = samples.length,
    last = samples[n - 1];
  if (n < 2) return last;
  const k = Math.max(0, n - 5),
    gap = (last.t - samples[k].t) / (n - 1 - k), // 最近几个采样的平均间隔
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
// samples：按时间排列的 { t, x, y }（指针位置）；now：松手的时间。返回指针的速度 { x, y }。
export function velocity(samples: readonly PointerSample[], now: number): Point2D {
  const last = samples.at(-1);
  if (!last || now - last.t > REST) return { x: 0, y: 0 };
  let i = samples.findIndex((s) => last.t - s.t <= SPAN);
  // 窗口内只有一两个采样、时间太短时，往前多取一个，避免除以接近 0 的时间。
  if (last.t - samples[i].t < 8 && i > 0) i--;
  const first = samples[i],
    dt = last.t - first.t;
  if (dt <= 0) return { x: 0, y: 0 };
  return { x: clamp((last.x - first.x) / dt), y: clamp((last.y - first.y) / dt) };
}
// 速度 v 经过 dt 毫秒：返回这段时间滑过的距离和剩下的速度（按上面的两段规律精确积分，与帧率无关；速度减到 0 就停，不再有尾巴）。
export function glide(v: number, dt: number): GlideStep {
  dt = Math.max(0, dt);
  const s = Math.sign(v),
    a = Math.abs(v);
  let d = 0,
    left = dt,
    u = a;
  if (u > KNEE) {
    const acc = KNEE / TAU + FRICTION,
      t1 = (u - KNEE) / acc; // 减到 KNEE 所需的时间
    if (left <= t1) return { d: s * (u * left - (acc * left * left) / 2), v: s * (u - acc * left) };
    d = (u * u - KNEE * KNEE) / (2 * acc);
    left -= t1;
    u = KNEE;
  }
  // 低速段：v(t) = (u + c) × e^(−t / TAU) − c，c = FRICTION × TAU；v 到 0 的时刻 TAU × ln(1 + u / c)。
  const c = FRICTION * TAU,
    run = Math.min(left, TAU * Math.log(1 + u / c)),
    k = Math.exp(-run / TAU);
  return { d: s * (d + (u + c) * TAU * (1 - k) - c * run), v: s * Math.max(0, (u + c) * k - c) };
}
// 拖动的防抖（1€ 滤波）：手的轻微抖动会原样带到画面上，慢慢拖时尤其明显。对重采样后的位置做低通，截止频率随速度升高：
// 慢拖时截止频率低（STEADY_MIN 赫兹，把每秒十来次的手抖滤掉），拖得快时截止频率高（每 1 像素 / 秒加 STEADY_BETA 赫兹），几乎不滞后；
// 画面落后指针的距离最多约 1 / (2π × STEADY_BETA) 像素（16 像素左右），指针停下后追上，总位移不变。
// steady(state, v, t)：state 为上一帧的状态（没有时传 null），v 为这一帧的位置，t 为这一帧的时间（毫秒）；返回新的状态，.v 是滤波后的位置。
const STEADY_MIN = 1.2,
  STEADY_BETA = 0.01,
  STEADY_RATE = 2; // 速度估计自身的截止频率（赫兹）
const blend = (hz: number, dt: number): number => 1 / (1 + 1000 / (2 * Math.PI * hz) / dt);
export function steady(state: SteadyState | null, v: number, t: number): SteadyState {
  if (!state) return { v, raw: v, rate: 0, t };
  const dt = t - state.t;
  if (!(dt > 0)) return state;
  const rate = state.rate + blend(STEADY_RATE, dt) * (((v - state.raw) / dt) * 1000 - state.rate), // 像素 / 秒
    a = blend(STEADY_MIN + STEADY_BETA * Math.abs(rate), dt);
  return { v: state.v + a * (v - state.v), raw: v, rate, t };
}
// 滑行未停时再甩一次：同方向的新速度叠加上滑行剩下的速度（不超过 MAX），超长列表可以越甩越快；
// 反方向、没有滑行或新速度太低（不足 START，不滑行）时只按新速度。prev、v：同一个方向（轴）上的滚动速度。
export function stack(prev: number, v: number): number {
  if (!prev || Math.abs(v) < START || Math.sign(prev) !== Math.sign(v)) return v;
  return clamp(prev + v);
}
