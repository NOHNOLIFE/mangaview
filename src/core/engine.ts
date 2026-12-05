// 总控运行引擎与正文运动曲线（坐标为正文内容像素，中线为视窗中线）。
import type { PlayMode } from '../types/prefs.ts';

export type GlideKind = 'jump' | 'hop' | 'slide';
export interface SlideState {
  y: number;
  v: number;
}
export interface PageSpan {
  i: number;
  top: number;
  bottom: number;
}
export interface MediaStop {
  i: number;
  at: number;
  top?: number;
  bottom?: number;
}
export interface FullMediaStop extends MediaStop {
  top: number;
  bottom: number;
}
export type PageAction = 'play' | 'show' | null;
export type PageStep = { type: 'play' | 'show'; i: number } | { type: 'end' };
export interface VideoMid {
  mid: number;
}
export interface TurnOptions {
  top: number;
  d: number;
  step: number;
  viewH: number;
  max: number;
  videos?: readonly VideoMid[];
}
export interface ChainedStep {
  type: 'play';
  i: number;
  to: number;
}
export type CruiseStep = { type: 'end' } | { type: 'scroll'; to: number };
export type SeekStep = { type: 'end' } | { type: 'land'; i: number; to: number };
export type StrideStep = CruiseStep | SeekStep;
export interface CruiseInput {
  c: number;
  d?: number;
  dir?: number;
  lo?: number;
  hi?: number;
}
export interface WalkInput extends CruiseInput {
  stops?: readonly MediaStop[];
  leave?: number | null;
}
export interface SeekInput {
  c: number;
  dir?: number;
  stops?: readonly MediaStop[];
  leave?: number | null;
}
export interface StrideInput extends WalkInput {
  mode?: PlayMode;
}

// MAX_DT 限制单帧最大步长，避免卡顿或切回前台时一次跳远
export const BASE = 0.1,
  MAX_DT = 100;
export const scrollSpeed = (rate: number, viewH: number): number => rate * BASE * viewH;
export const travel = (speed: number, dt: number): number => (speed * Math.min(MAX_DT, Math.max(0, dt || 0))) / 1000;
export const STEP_SPEED = 650;
export const stepSpeed = (rate: number): number => STEP_SPEED * (rate > 0 ? rate : 1);
// 分段匀加速运动曲线保证中途换目标时速度连续；超过 SLIDE_FAR 屏时 hop 先直达目标前半屏，避免途经图片无谓读盘
export const SLIDE_UP = 0.015,
  SLIDE_DOWN = 0.022,
  SLIDE_BRAKE = 0.05,
  SLIDE_FAR = 2;
export const glidePlan = (dist: number, viewH: number, far = true): GlideKind =>
  !(dist >= 1) || !(viewH > 0) ? 'jump' : far && dist > SLIDE_FAR * viewH ? 'hop' : 'slide';
export function approach(to: number, dir: number, viewH: number): SlideState {
  const d = viewH / 2;
  return { y: to - dir * d, v: dir * Math.sqrt(2 * SLIDE_DOWN * d) };
}
export function slideStep(y: number, v: number, to: number, dt: number): SlideState {
  let left = Math.max(0, dt || 0);
  const s = to >= y ? 1 : -1,
    out = (d: number, u: number): SlideState => ({ y: to - s * d, v: s * u });
  let d = (to - y) * s, // 离目标的距离（≥ 0）
    u = v * s; // 朝目标的速度
  if (u < 0) {
    const t = Math.min(left, -u / SLIDE_BRAKE);
    d -= u * t + (SLIDE_BRAKE * t * t) / 2;
    u += SLIDE_BRAKE * t;
    left -= t;
    if (left <= 0) return out(d, u);
    u = 0;
  }
  if (u * u < 2 * SLIDE_DOWN * d) {
    // 加速到刹车线 u² = 2 × SLIDE_DOWN × 剩余距离
    const A = SLIDE_UP * (SLIDE_UP + SLIDE_DOWN),
      B = 2 * u * (SLIDE_UP + SLIDE_DOWN),
      C = u * u - 2 * SLIDE_DOWN * d,
      t = Math.min(left, (-B + Math.sqrt(B * B - 4 * A * C)) / (2 * A));
    d -= u * t + (SLIDE_UP * t * t) / 2;
    u += SLIDE_UP * t;
    left -= t;
    if (left <= 0) return out(d, u);
  }
  if (!(d > 0) || !(u > 0) || left >= (2 * d) / u) return { y: to, v: 0 };
  const a = (u * u) / (2 * d);
  return out(d - u * left + (a * left * left) / 2, u - a * left);
}
export const slideDone = (y: number, v: number, to: number): boolean => y === to && v === 0;

export const EPS = 1;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const stopsOf = (pages: readonly PageSpan[], lo: number, hi: number): FullMediaStop[] =>
  pages
    .map((p) => ({ i: p.i, at: clamp((p.top + p.bottom) / 2, lo, hi), top: p.top, bottom: p.bottom }))
    .sort((a, b) => a.at - b.at || a.i - b.i);
const entry = (s: MediaStop, dir: number): number =>
  dir > 0 ? Math.min(s.top ?? s.at, s.at) : Math.max(s.bottom ?? s.at, s.at);
export function entering(
  stops: readonly MediaStop[],
  c: number,
  d = 0,
  dir = 1,
  skip: ReadonlySet<number> = new Set(),
): MediaStop | null {
  const list = dir > 0 ? stops : [...stops].reverse();
  return list.find((s) => !skip.has(s.i) && dir * (s.at - c) >= -EPS && dir * (entry(s, dir) - c) <= d + EPS) ?? null;
}
export const PAGE_MS = 5000;
export const pageInterval = (rate: number): number => PAGE_MS / (rate > 0 ? rate : 1);
export function pagePlan({
  n,
  stops = new Set(),
  away = new Set(),
}: {
  n: number;
  stops?: ReadonlySet<number>;
  away?: ReadonlySet<number>;
}): PageAction[] {
  return Array.from({ length: n }, (_, j) => (stops.has(j) ? 'play' : !away.has(j) ? 'show' : null));
}
export function pageAfter(plan: readonly PageAction[], i: number): PageStep {
  for (let j = Math.max(-1, i) + 1; j < plan.length; j++) {
    const act = plan[j];
    if (act) return { type: act, i: j };
  }
  return { type: 'end' };
}

export function nextBook<T>(
  list: readonly T[],
  cur: T,
  loop: boolean,
  ok: (item: T) => boolean = () => true,
): T | null {
  const n = list.length,
    i = list.indexOf(cur);
  for (let k = 1; k <= n; k++) {
    const j = i + k;
    if (j >= n && !loop) return null;
    const b = list[((j % n) + n) % n];
    if (ok(b)) return b;
  }
  return null;
}

export function turnTo({ top, d, step, viewH, max, videos = [] }: TurnOptions): number {
  const to = clamp(top + d * step, 0, max),
    seen = (m: number, t: number): boolean => m >= t && m <= t + viewH;
  const fresh = videos.filter((v) => seen(v.mid, to) && !seen(v.mid, top));
  if (!fresh.length) return to;
  const v = d > 0 ? fresh[0] : fresh.at(-1)!;
  return clamp(v.mid - viewH / 2, 0, max);
}

export function chained(
  stops: readonly MediaStop[],
  i: number,
  skip: ReadonlySet<number> = new Set(),
  dir = 1,
): ChainedStep | null {
  const s = stops.find((s) => s.i === i + dir);
  return s && !skip.has(s.i) ? { type: 'play', i: s.i, to: s.at } : null;
}

export const DWELL = 600;
/** 自动滚动等媒体起播的保底上限，防止挂源异常时无限等待。 */
export const WAIT = 30000;
export function parked(stops: readonly MediaStop[], c: number, last: number | null = null): number | null {
  const on = (s: MediaStop): boolean => Math.abs(s.at - c) <= EPS;
  const l = last == null ? null : stops.find((s) => s.i === last);
  if (l && on(l)) return l.i;
  return stops.find((s) => on(s) && (s.top ?? s.at) <= c + EPS && c - EPS <= (s.bottom ?? s.at))?.i ?? null;
}
export function cruise({ c, d = 0, dir = 1, lo = 0, hi = Infinity }: CruiseInput): CruiseStep {
  const to = clamp(c + dir * d, lo, hi);
  return Math.abs(to - c) < 1e-9 && (dir > 0 ? c >= hi - 0.5 : c <= lo + 0.5)
    ? { type: 'end' }
    : { type: 'scroll', to };
}
// 书首/书尾多个媒体夹在同一停靠点时，离开一个后不再回到方向上排在它前面的
const before = (s: MediaStop, l: MediaStop | null | undefined, dir: number): boolean =>
  !!l && s !== l && Math.abs(s.at - l.at) <= EPS && dir * (s.i - l.i) < 0;
export function walk({ c, d = 0, dir = 1, lo = 0, hi = Infinity, stops = [], leave = null }: WalkInput): StrideStep {
  const l = leave == null ? null : stops.find((s) => s.i === leave),
    skip = new Set(
      stops
        .filter(
          (s) => s === l || (dir > 0 ? (s.bottom ?? s.at) < c - EPS : (s.top ?? s.at) > c + EPS) || before(s, l, dir),
        )
        .map((s) => s.i),
    );
  const s = entering(stops, c, d, dir, skip);
  if (s) return { type: 'land', i: s.i, to: s.at };
  return cruise({ c, d, dir, lo, hi });
}
export function seek({ c, dir = 1, stops = [], leave = null }: SeekInput): SeekStep {
  const l = leave == null ? null : stops.find((s) => s.i === leave),
    list = dir > 0 ? stops : [...stops].reverse(),
    s = list.find((s) => s !== l && !before(s, l, dir) && dir * (s.at - c) >= -EPS);
  return s ? { type: 'land', i: s.i, to: s.at } : { type: 'end' };
}
export function stride({ mode = 'mixed', ...a }: StrideInput): StrideStep {
  if (mode === 'comic') return cruise(a);
  if (mode === 'media') return seek(a);
  return walk(a);
}
/** 正在离开的媒体页在中线完全越过之前保持豁免，防止刚起步又被吸回居中。 */
export const leaving = (stops: readonly MediaStop[], leave: number | null | undefined, c: number): boolean => {
  const s = leave == null ? null : stops.find((s) => s.i === leave);
  return !!s && entry(s, 1) - EPS <= c && c <= entry(s, -1) + EPS;
};
