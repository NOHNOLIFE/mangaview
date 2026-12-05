import type { Page, Seconds } from '../types/model.ts';
import { clipOf } from './timeline.ts';
import { pageKind, isAv } from './model.ts';

export interface RangePos {
  i: number;
  f?: number;
  t?: Seconds;
}
export interface RangeCut {
  a?: Seconds;
  b?: Seconds;
}
export interface RangeItem extends RangeCut {
  i: number;
}
export interface RangeOptions {
  hidden?: (i: number) => boolean;
  dur?: (page: Page) => Seconds | null | undefined;
}
export interface RangeSummaryItem extends RangeCut {
  page: Page;
}
export interface RangeSummary {
  images: number;
  media: number;
  seconds: Seconds;
  unknown: number;
}

export const SNAP = 3;
const ms = (x: number): Seconds => Math.round(x * 1000) / 1000;
const known = (x: number | null | undefined): Seconds | null => (x != null && x > 0 && Number.isFinite(x) ? x : null);
const early = (p: RangePos, q: RangePos): boolean => (p.i !== q.i ? p.i < q.i : (p.t ?? p.f ?? 0) <= (q.t ?? q.f ?? 0));
function bounds(page: Page, d: Seconds | null | undefined): { s: Seconds; e: Seconds | null } {
  const c = clipOf(page, d);
  return c ? { s: c.a, e: known(c.b) } : { s: 0, e: known(d) };
}
// 离边界不足 SNAP 秒的裁切吸附到起点/终点，整段不足 SNAP 秒则退回整段（空对象）
export function cut(page: Page, d: Seconds | null | undefined, a?: Seconds | null, b?: Seconds | null): RangeCut {
  const { s, e } = bounds(page, d);
  let from = a == null ? null : Math.max(a, s),
    to = b == null ? null : e == null ? b : Math.min(b, e);
  if (from != null && from - s < SNAP) from = null;
  if (to != null && e != null && e - to < SNAP) to = null;
  const end = to ?? e;
  if (end != null && end - (from ?? s) < SNAP) return {};
  const out: RangeCut = {};
  if (from != null) out.a = ms(from);
  if (to != null) out.b = ms(to);
  return out;
}
export function rangeItems(
  pages: readonly Page[],
  p: RangePos,
  q: RangePos,
  { hidden = () => false, dur = (page) => page?.d }: RangeOptions = {},
): RangeItem[] {
  const [lo, hi] = early(p, q) ? [p, q] : [q, p],
    out: RangeItem[] = [];
  for (let i = lo.i; i <= hi.i; i++) {
    const page = pages[i];
    if (!page) continue;
    if (i !== lo.i && i !== hi.i && hidden(i)) continue;
    out.push({
      i,
      ...(isAv(pageKind(page)) ? cut(page, dur(page), i === lo.i ? lo.t : null, i === hi.i ? hi.t : null) : {}),
    });
  }
  return out;
}
export function summarize(
  items: readonly RangeSummaryItem[],
  dur: (page: Page) => Seconds | null | undefined = (page) => page?.d,
): RangeSummary {
  const sum: RangeSummary = { images: 0, media: 0, seconds: 0, unknown: 0 };
  for (const { page, a, b } of items) {
    if (!isAv(pageKind(page))) {
      sum.images++;
      continue;
    }
    sum.media++;
    const d = dur(page),
      { s, e } = bounds(page, d),
      from = Math.max(a ?? s, s),
      to = b == null ? e : e == null ? b : Math.min(b, e);
    if (to == null) sum.unknown++;
    else sum.seconds += Math.max(0, to - from);
  }
  return sum;
}
export function freshTitle(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let n = 2; ; n++) if (!set.has(base + ' ' + n)) return base + ' ' + n;
}
