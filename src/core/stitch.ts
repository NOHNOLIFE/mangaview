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
// OVER: 不强制切分时每组总长上限倍率；SNAP: 强制切分时邻近边界吸附倍率；GROUP_MAX: 限制单组项数与 DP 复杂度
export const OVER = 1.2,
  SNAP = 0.1,
  GROUP_MAX = 256;
export const lengthOf = (ranges: readonly TimeRange[] | null | undefined): Seconds | null =>
  ranges ? ranges.reduce((s, r) => s + Math.max(0, r.b - r.a), 0) : null;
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
export function cuts(lens: readonly Seconds[], T: Seconds): TimeCut[] {
  const L = lens.reduce((s, x) => s + x, 0),
    out: TimeCut[] = [];
  let s = 0,
    j = 0,
    o = 0;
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
      // 切点递增，j 单调前进（O(项数 + 段数)）
      let j = 0;
      for (const [s, e] of cuts(
        run.map((k) => lens[k]!),
        T,
      )) {
        while (j < run.length && offs[j] + lens[run[j]]! <= s) j++;
        const spans: StitchSpan[] = [],
          only: number[] = [];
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
