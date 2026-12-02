// 标记范围的纯规则（tests/core/range.test.mjs 覆盖；界面在 marks/range.ts 与 marks/addto.ts）：
// 两个位置之间收录哪些页、两端的媒体怎么按时间裁，以及「添加到虚拟书」对话框用到的摘要、默认书名。
// 位置：{i, f?, t?}——i 是页在当前页序（book.pages）里的序号；图片带页内位置 f（0–1），媒体带实际的文件时间 t（秒，毫秒精度）。
// 规则：
// - 按页序取两个位置之间的页，先后不限（后置在前置之前时对调）；图片与媒体可以混在一段里；中间只收录没被折叠的页（hidden(i)），两端所在的页总是算在内；
// - 图片不裁，整页收录；两端是媒体时按时间裁：前端从它的时间起，后端到它的时间止；中间的媒体整个收录；
// - 吸附：前端离它的起点（带时间范围的页是范围的起点，否则是 0）不到 SNAP 秒算从起点起（不记 a），后端离终点不到 SNAP 秒算到终点（不记 b）；
//   裁出来不足 SNAP 秒的按整个文件（带时间范围的页是它的整个范围）收录；两次触发在同一处即收录这一页 / 这个文件；
// - 在虚拟书里标记：收录的是各页（引用原页）的位置，时间范围取在该页已有的范围之内（ctx.virtual.append 负责，这里只按页已有的范围算吸附）。
// rangeItems(pages, p, q, {hidden?, dur?}) → [{i, a?, b?}]（按页序，a / b 只在要裁时有）；dur(页) → 媒体的时长（秒，未知为 0 / null），省略取页记录上的 d。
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
// 位置的先后：p 不在 q 之后。
const early = (p: RangePos, q: RangePos): boolean => (p.i !== q.i ? p.i < q.i : (p.t ?? p.f ?? 0) <= (q.t ?? q.f ?? 0));
// 一个媒体页自己的范围 {s, e}：带时间范围的页是范围，否则是整个文件（终点未知为 null）。
function bounds(page: Page, d: Seconds | null | undefined): { s: Seconds; e: Seconds | null } {
  const c = clipOf(page, d);
  return c ? { s: c.a, e: known(c.b) } : { s: 0, e: known(d) };
}
// 在页 page 上从 a 到 b（秒，省略为页范围的起点 / 终点）裁出的范围 {a?, b?}：吸附与不足 SNAP 秒的规则见文件开头；空对象表示整个文件。
export function cut(
  page: Page,
  d: Seconds | null | undefined,
  a?: Seconds | null,
  b?: Seconds | null,
): RangeCut {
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
// 要添加的内容的摘要：items 是 [{page, a?, b?}]；返回 {images, media, seconds, unknown}——图片页数、媒体个数、媒体总时长（秒）、时长未知（不计入 seconds）的媒体个数。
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
// 「新建虚拟书」的默认书名：取 base，已有同名的加序号（「书名 2」「书名 3」…）。
export function freshTitle(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let n = 2; ; n++) if (!set.has(base + ' ' + n)) return base + ' ' + n;
}
