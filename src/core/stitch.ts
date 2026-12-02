// 合并进度条（播放器面板的「合并进度条」，media/merge.ts）的拼装规则，纯函数，不碰界面和存储（tests/core/stitch.test.mjs 覆盖）。
// 输入是播放列表里当前生效的各项（过滤之后，按列表顺序）各自的时间轴：项 k 为它实际播放的时间段 [{a, b}]（秒，按起点排序、
// 互不重叠：整个文件为 [{a: 0, b: 时长}]，带时间范围的页为 [{a, b}] 这一段），时长未知为 null；目标时长 T（秒）。
// 输出若干「段」，每段是一条合并进度条：{spans: [{index, a, b}], alone}——index 为生效列表里的序号，[a, b] 为该项的实际时间（秒），
// 各 span 首尾相接；alone 为真表示这一段就是某一项自己完整的时间轴（与不合并时相同，进度条照旧）。长度未知的项单独成段，span 为 {index, a: 0, b: null}。
// - 不强制切分：长度 ≥ T 的项、长度未知的项各自单独成段，并把列表断开；两个断点之间的一串短项按顺序分组（相邻的整数个项，不跳项、不重排），
//   组的总长尽量接近 T，允许超过但不超过 OVER × T（一项的组不受此限）：动态规划使各组「与 T 的偏差」之和最小，每组至多 GROUP_MAX 项
//   （复杂度为项数 × GROUP_MAX）。例：T = 30 分钟，25、25、5 → [25]、[25, 5]。
// - 强制切分：长度未知的项单独成段并断开，其余的一串首尾相接成一条时间轴，从头起每 T 切一刀；切点落在某项中间、离它的头或尾不到 SNAP × T 时
//   移到那一项的边界（取近的一端），下一刀从实际的切点起算，于是每段在 0.9T–1.1T 之间；最后一段不足 T 照常成段，不足 SNAP × T 并入前一段。
// 偏好（播放器面板的选项，media/merge.ts 保存）：{on 开关, minutes 目标时长（MINUTES 之一，默认 30）, force 强制切分}，读入时归一化。
import type { Seconds } from '../types/model.ts';
import type { PlayMerge } from '../types/prefs.ts';
import type { TimeRange } from './timeline.ts';

export type MergeMinutes = PlayMerge['minutes'];
export interface StitchSpan {
  index: number;
  a: Seconds;
  b: Seconds | null;
}
export interface StitchSegment {
  spans: StitchSpan[];
  alone: boolean;
}
export type IndexGroup = [from: number, to: number];
export type TimeCut = [start: Seconds, end: Seconds];

export const MINUTES: readonly MergeMinutes[] = [10, 20, 30, 60, 90, 120, 180];
export const mergeOf = (v: unknown): PlayMerge => {
  const o = v && typeof v === 'object' ? (v as { on?: unknown; minutes?: unknown; force?: unknown }) : null;
  return {
    on: o?.on === true,
    minutes: MINUTES.includes(o?.minutes as MergeMinutes) ? (o!.minutes as MergeMinutes) : 30,
    force: o?.force === true,
  };
};
export const OVER = 1.2,
  SNAP = 0.1,
  GROUP_MAX = 256;
// 一项的时间轴总长（秒），未知为 null。
export const lengthOf = (ranges: readonly TimeRange[] | null | undefined): Seconds | null =>
  ranges ? ranges.reduce((s, r) => s + Math.max(0, r.b - r.a), 0) : null;
// 一项时间轴上的一段 [from, to)（从它自己的起点算的秒数）换成实际时间的 span（跨过时间段之间的空隙时为多个）。
export function slice(ranges: readonly TimeRange[], from: Seconds, to: Seconds, index: number): StitchSpan[] {
  const out: StitchSpan[] = [];
  let o = 0;
  for (const r of ranges) {
    const len = Math.max(0, r.b - r.a),
      s = Math.max(from, o),
      e = Math.min(to, o + len);
    if (e > s) out.push({ index, a: s === o ? r.a : r.a + (s - o), b: e === o + len ? r.b : r.a + (e - o) });
    o += len;
    if (o >= to) break;
  }
  return out;
}
const whole = (ranges: readonly TimeRange[] | null | undefined, index: number): StitchSpan[] =>
  ranges ? ranges.filter((r) => r.b > r.a).map((r) => ({ index, a: r.a, b: r.b })) : [{ index, a: 0, b: null }];
// 不强制切分时一串短项的分组：lens 为各项长度（都 < T），返回各组 [from, to)（按顺序、覆盖全部）。
export function groups(lens: readonly Seconds[], T: Seconds, max = GROUP_MAX): IndexGroup[] {
  const n = lens.length,
    best = new Float64Array(n + 1).fill(Infinity),
    from = new Int32Array(n + 1);
  best[0] = 0;
  for (let i = 1; i <= n; i++) {
    let sum = 0;
    for (let j = i - 1; j >= 0 && i - j <= max; j--) {
      sum += lens[j];
      if (i - j > 1 && sum > OVER * T) break;
      const c = best[j] + Math.abs(sum - T);
      if (c < best[i]) {
        best[i] = c;
        from[i] = j;
      }
    }
  }
  const out: IndexGroup[] = [];
  for (let i = n; i > 0; i = from[i]) out.push([from[i], i]);
  return out.reverse();
}
// 强制切分时一串项的切点：lens 为各项长度，返回各段在这条时间轴上的 [s, e)（秒）。
export function cuts(lens: readonly Seconds[], T: Seconds): TimeCut[] {
  const L = lens.reduce((s, x) => s + x, 0),
    out: TimeCut[] = [];
  let s = 0,
    j = 0,
    o = 0; // 第 j 项的起点 o
  while (L - s > T) {
    let c = s + T;
    while (j < lens.length - 1 && o + lens[j] <= c) o += lens[j++];
    const head = c - o,
      tail = o + lens[j] - c;
    if (head > 0 && tail > 0 && Math.min(head, tail) < SNAP * T) c = head <= tail ? o : o + lens[j];
    if (c >= L) break;
    out.push([s, c]);
    s = c;
  }
  if (L - s < SNAP * T && out.length) out.at(-1)![1] = L;
  else out.push([s, L]);
  return out;
}
// 拼装：items 为各项的时间轴（null 为未知），T 为目标时长（秒）。返回段的数组（见文件开头）。
export function stitch(
  items: readonly (readonly TimeRange[] | null)[],
  T: Seconds,
  { force = false }: { force?: boolean } = {},
): StitchSegment[] {
  const segs: StitchSegment[] = [],
    lens = items.map(lengthOf);
  let run: number[] = [];
  const flush = (): void => {
    if (!run.length) return;
    if (force) {
      const offs: number[] = [];
      run.reduce((o, k) => (offs.push(o), o + lens[k]!), 0);
      // 切点递增：j 沿 run 前进，每一刀只看与 [s, e) 相交的项（O(项数 + 段数)）。
      let j = 0;
      for (const [s, e] of cuts(
        run.map((k) => lens[k]!),
        T,
      )) {
        while (j < run.length && offs[j] + lens[run[j]]! <= s) j++;
        const spans: StitchSpan[] = [],
          only: number[] = []; // 与 [s, e) 相交的项在 run 里的序号
        for (let m = j; m < run.length && offs[m] < e; m++) {
          const k = run[m],
            o = offs[m],
            from = Math.max(s, o) - o,
            to = Math.min(e, o + lens[k]!) - o;
          only.push(m);
          if (to > from) spans.push(...slice(items[k]!, from, to, k));
        }
        const m0 = only[0],
          k0 = run[m0];
        if (spans.length) segs.push({ spans, alone: only.length === 1 && s <= offs[m0] && e >= offs[m0] + lens[k0]! });
      }
    } else
      for (const [a, b] of groups(
        run.map((k) => lens[k]!),
        T,
      ))
        segs.push({ spans: run.slice(a, b).flatMap((k) => whole(items[k], k)), alone: b - a === 1 });
    run = [];
  };
  items.forEach((ranges, k) => {
    const len = lens[k];
    if (len == null || (!force && len >= T)) {
      flush();
      segs.push({ spans: whole(ranges, k), alone: true });
    } else run.push(k);
  });
  flush();
  return segs;
}
// 按（项，时间）查所在的段：返回 find(index, t) → 段序号（该项不在任何段里为 -1）。t 落在某个 span 里取它；
// 落在两个 span 之间（空隙）取后面那个；在最后一个之后取最后一个。切点处属于后一段。
export function finder(segs: readonly StitchSegment[]): (index: number, t?: Seconds) => number {
  const by = new Map<number, { n: number; b: number }[]>();
  segs.forEach((seg, n) => {
    for (const s of seg.spans) {
      let l = by.get(s.index);
      if (!l) by.set(s.index, (l = []));
      l.push({ n, b: s.b ?? Infinity });
    }
  });
  return (index, t = 0) => {
    const l = by.get(index);
    if (!l) return -1;
    for (const x of l) if (t < x.b) return x.n;
    return l.at(-1)!.n;
  };
}
