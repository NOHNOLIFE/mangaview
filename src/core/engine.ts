// 总控运行引擎与正文运动的纯逻辑，不碰界面和存储（reader/engine.ts、reader/motion.ts、reader/keys.ts、media/ 调用，tests/core/engine.test.mjs 覆盖）：
// 滚动速率换算成每帧位移、正文运动的曲线（glidePlan / slideStep / approach，常量集中在这里）、自动滚动与 W / S 共用的步进（stride：
// 图片模式只匀速滚动，混合在图片上匀速滚动、中线进入媒体页即滑到居中（walk / entering），影音朝方向找下一个停靠媒体（seek））、
// 单文件模式下按页推进、跨书循环的下一本、翻屏时对齐视频。
// 坐标都是正文内容里的像素；「中线」指视窗中线（scrollTop + 视窗高度 / 2），停靠点用中线坐标表示。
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

// ---- 滚动速率：1.0× = 每秒滚过视窗高度的 10%。按帧间实际时间推进，帧间隔超过 MAX_DT 按 MAX_DT 算（卡顿、从后台回来时不跳一大段）。
export const BASE = 0.1,
  MAX_DT = 100;
export const scrollSpeed = (rate: number, viewH: number): number => rate * BASE * viewH; // 像素 / 秒
export const travel = (speed: number, dt: number): number => (speed * Math.min(MAX_DT, Math.max(0, dt || 0))) / 1000;
// W / S 在图片上的匀速滚动：STEP_SPEED 像素 / 秒 × 滚动速率（与自动滚动同一个 scrollRate，按 travel 推进）。
export const STEP_SPEED = 650;
export const stepSpeed = (rate: number): number => STEP_SPEED * (rate > 0 ? rate : 1);
// ---- 正文的运动（reader/motion.ts 的 ctx.motion：W / S 与自动滚动落到媒体、翻屏、书签与缩略图的跳转、回到书首 / 滚到书尾等单书内的跳转）：
// 状态是位置和速度，先匀加速（SLIDE_UP，起步放缓）、再匀减速（SLIDE_DOWN）停在目标上。从静止滑一屏（900 px）约 0.45 秒、两屏约 0.64 秒，不过冲、没有拖尾。
// 速度始终连续：中途换目标（连续翻屏、滑动中再按）不重新起步，接着加速或减速滑过去；从匀速滚动转入滑动时带着原来的速度。
// glidePlan：'jump' 不到 1 像素，直接到位；'hop' 远处（超过 SLIDE_FAR 屏，途经的页都要读盘）：先直接定位到目标前半屏（approach），再减速滑入；
//   far 为 false 时不设这个上限（翻屏）；其余 'slide' 整段滑过去。
// slideStep：位置 y、速度 v（像素 / 毫秒）朝 to 走 dt 毫秒之后的 {y, v}；到位时正好是 {y: to, v: 0}。按分段匀加速精确积分，与帧率无关：
//   正背离目标时先刹住（SLIDE_BRAKE）；离目标还远（按 SLIDE_DOWN 刹得住）就加速；之后按"正好停在目标上"的减速度减速（来得太快时刹得更急，不冲过头）。
export const SLIDE_UP = 0.015, // 加速度（像素 / 毫秒²）
  SLIDE_DOWN = 0.022, // 减速度
  SLIDE_BRAKE = 0.05, // 正背离目标时（反方向换目标）刹住的减速度
  SLIDE_FAR = 2;
export const glidePlan = (dist: number, viewH: number, far = true): GlideKind =>
  !(dist >= 1) || !(viewH > 0) ? 'jump' : far && dist > SLIDE_FAR * viewH ? 'hop' : 'slide';
// 远处的滑入：从目标 to 前半屏（dir：运动方向，1 向下）以正好减速停在 to 上的速度起步。返回 {y, v}。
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

// ---- 下一步
// 停靠点离当前中线不到 EPS 像素即视为已到达。
export const EPS = 1;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
// 媒体停靠点 {i, at, top, bottom}：at 是媒体页的中线夹在 [lo, hi] 内（书首、书尾的媒体无法真正居中，到滚动的尽头即算到达），
// top / bottom 是页的上下沿（中线从上 / 下进入它的位置），按位置排序。
// pages：[{i, top, bottom}]（正文里的页序号与上下沿），lo / hi：视窗中线能到达的最小 / 最大值。
export const stopsOf = (pages: readonly PageSpan[], lo: number, hi: number): FullMediaStop[] =>
  pages
    .map((p) => ({ i: p.i, at: clamp((p.top + p.bottom) / 2, lo, hi), top: p.top, bottom: p.bottom }))
    .sort((a, b) => a.at - b.at || a.i - b.i);
// 中线往 dir（1 向下、-1 向上）进入停靠点 s 所在的媒体页的位置：向下是上沿、向上是下沿；夹住的停靠点（书首、书尾）
// 在到达入口之前就是尽头时取 at。没有 top / bottom 的停靠点只看 at。
const entry = (s: MediaStop, dir: number): number =>
  dir > 0 ? Math.min(s.top ?? s.at, s.at) : Math.max(s.bottom ?? s.at, s.at);
// 「中线进入媒体页即跳到居中」：中线从 c 往 dir 走 d 时进入的第一个媒体页的停靠点，没有为 null。
// 只看方向上还没越过中心的（中线已在页内、还没到中心的也算：直接跳到中心）；skip 里的页不算。walk（自动滚动与 W / S 的混合模式）用。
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
// ---- 单文件模式：运行时按页推进，不连续滚动。
// 图片模式按间隔换到下一页（1.0× = PAGE_MS 一张，间隔 = PAGE_MS ÷ 滚动速率），跳过视频、音频页；
// 混合模式图片按间隔，媒体页停下播放、播完再换页。
export const PAGE_MS = 5000;
export const pageInterval = (rate: number): number => PAGE_MS / (rate > 0 ? rate : 1);
// 每一页在运行中的处理：'play' 停下播放（stops 里的页：混合模式下应播的媒体），'show' 按间隔显示，
// null 不经过（away 里的页：图片模式下的视频、音频页）。
// n：页数；stops：应播媒体的页序号集合；away：不经过的页序号集合。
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
// 第 i 页之后下一个要经过的页：{type:'play'|'show', i}；没有了（书末）为 {type:'end'}。
export function pageAfter(plan: readonly PageAction[], i: number): PageStep {
  for (let j = Math.max(-1, i) + 1; j < plan.length; j++) {
    const act = plan[j];
    if (act) return { type: act, i: j };
  }
  return { type: 'end' };
}

// ---- 跨书循环：阅读列表 list 里 cur 之后第一本 ok 的书；到列表末尾时 loop 为真则从头接着找（可能回到 cur 自己），否则为 null。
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

// ---- 翻屏：从 top 翻 d 屏（step 像素）后，有视频的中线进入视窗（之前不在），这一次就落在该视频居中处（夹在 [0, max]）；
// 往下翻取最靠前的一个，往上翻取最靠后的一个。videos：[{mid}]，按位置排序。返回新的 scrollTop。
export function turnTo({ top, d, step, viewH, max, videos = [] }: TurnOptions): number {
  const to = clamp(top + d * step, 0, max),
    seen = (m: number, t: number): boolean => m >= t && m <= t + viewH;
  const fresh = videos.filter((v) => seen(v.mid, to) && !seen(v.mid, top));
  if (!fresh.length) return to;
  const v = d > 0 ? fresh[0] : fresh.at(-1)!;
  return clamp(v.mid - viewH / 2, 0, max);
}

// ---- 相邻媒体：第 i 页的媒体之后（dir 方向，默认向下）页序上紧挨的一页也是停靠点（在 stops 里、没有跳过）时，
// 直接定位到它的停靠点（居中）：返回 {type:'play', i, to}；否则为 null（照常滚动，图片与媒体之间不受影响）。
// 混合模式：播完（或播不了）后接着播紧挨的媒体（自动滚动），停留后接着走时滑到紧挨的媒体（W / S）；stops 是停靠媒体（stopsOf，已按规则筛过）。
// 单文件模式按页推进，不用它。
export function chained(
  stops: readonly MediaStop[],
  i: number,
  skip: ReadonlySet<number> = new Set(),
  dir = 1,
): ChainedStep | null {
  const s = stops.find((s) => s.i === i + dir);
  return s && !skip.has(s.i) ? { type: 'play', i: s.i, to: s.at } : null;
}

// ---- 步进（自动滚动与 W / S、↑ / ↓ 共用，reader/engine.ts）：自动滚动等于替用户按住 S。差别只在参数（方向、速度、是否等媒体播完、书末的处理），
// 这一帧怎么走只看滚动模式：
// - 图片（'comic'）：只匀速滚动，不停靠、不播放媒体（cruise）。
// - 混合（'mixed'）：中线在图片上匀速滚动；中线进入停靠媒体（从上或从下）即滑到它的停靠点（居中，书首、书尾夹到尽头）、落焦并播放（walk）。
// - 影音（'media'）：不匀速滚动，朝方向找下一个停靠媒体滑过去（seek）。
// 停靠媒体由调用方给出（能播放、没有被折叠）。停在媒体上之后：W / S 停留 DWELL 毫秒后仍按住就接着走，
// 自动滚动等它播完再走；接着走时紧挨的下一页（dir 方向）也是停靠媒体就滑到它（chained），否则从居中处滚出去，离开它的页之前不再吸回（leave）。
export const DWELL = 600;
// 自动滚动（长条与单文件模式）等媒体开始播放的上限，毫秒（挂源、读元数据另有超时，这里只防万一）。
export const WAIT = 30000;
// 中线停在哪个媒体上：last（上次落到的页序号）的停靠点仍在中线上时是它（书首、书尾几个媒体夹在同一处时分得清），
// 否则是中线所在、停靠点就在中线上的媒体页；都不是为 null。
export function parked(stops: readonly MediaStop[], c: number, last: number | null = null): number | null {
  const on = (s: MediaStop): boolean => Math.abs(s.at - c) <= EPS;
  const l = last == null ? null : stops.find((s) => s.i === last);
  if (l && on(l)) return l.i;
  return stops.find((s) => on(s) && (s.top ?? s.at) <= c + EPS && c - EPS <= (s.bottom ?? s.at))?.i ?? null;
}
// 匀速滚动：中线 c 往 dir 走 d；到了尽头（lo / hi）为 {type:'end'}，否则 {type:'scroll', to}。
export function cruise({ c, d = 0, dir = 1, lo = 0, hi = Infinity }: CruiseInput): CruiseStep {
  const to = clamp(c + dir * d, lo, hi);
  return Math.abs(to - c) < 1e-9 && (dir > 0 ? c >= hi - 0.5 : c <= lo + 0.5)
    ? { type: 'end' }
    : { type: 'scroll', to };
}
// 与 leave 夹在同一处、页序在它之前（按方向）的停靠点：书首、书尾几个媒体夹在同一处时，离开一个之后不回到排在它前面的。
const before = (s: MediaStop, l: MediaStop | null | undefined, dir: number): boolean =>
  !!l && s !== l && Math.abs(s.at - l.at) <= EPS && dir * (s.i - l.i) < 0;
// 混合模式这一帧：中线 c 往 dir 走 d（速度的 travel）。leave：正在离开的媒体页序号（从它的停靠点滚出去，中线离开它的页之前不吸回）。
// 返回 {type:'land', i, to}（滑到中线 to，落到第 i 页并停住）、{type:'scroll', to}，到了尽头（lo / hi）为 {type:'end'}。
// 不进入的：整页已在中线背后的（书首、书尾夹到尽头的媒体只在走向它们时到达）、leave，以及与 leave 夹在同一处、页序在它之前（按方向）的。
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
// 影音模式：从中线 c 朝 dir 的下一个停靠媒体（停靠点在前方，或就在中线上且不是 leave）：{type:'land', i, to}；没有了为 {type:'end'}。
// c 为 ∓Infinity 时取本书按方向的第一个（循环回书首）。
export function seek({ c, dir = 1, stops = [], leave = null }: SeekInput): SeekStep {
  const l = leave == null ? null : stops.find((s) => s.i === leave),
    list = dir > 0 ? stops : [...stops].reverse(),
    s = list.find((s) => s !== l && !before(s, l, dir) && dir * (s.at - c) >= -EPS);
  return s ? { type: 'land', i: s.i, to: s.at } : { type: 'end' };
}
// 这一帧的步进：按滚动模式分派（见本节开头）。参数同 walk；影音模式不用 d。
export function stride({ mode = 'mixed', ...a }: StrideInput): StrideStep {
  if (mode === 'comic') return cruise(a);
  if (mode === 'media') return seek(a);
  return walk(a);
}
// leave 是否还要保留：中线还在那一页里（含上下沿；夹到尽头的停靠点含它本身）。
export const leaving = (stops: readonly MediaStop[], leave: number | null | undefined, c: number): boolean => {
  const s = leave == null ? null : stops.find((s) => s.i === leave);
  return !!s && entry(s, 1) - EPS <= c && c <= entry(s, -1) + EPS;
};
