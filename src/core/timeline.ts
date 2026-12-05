import type { Book, Page, Seconds } from '../types/model.ts';

export interface TimeRange {
  a: Seconds;
  b: Seconds;
}
export interface TimelineSpan {
  book?: Book | null;
  page: Page;
  a: Seconds;
  b: Seconds;
}
export interface Timeline {
  readonly spans: readonly TimelineSpan[];
}
export interface AxisPoint {
  k: number;
  span: TimelineSpan;
  t: Seconds;
}
export interface TimelineSep {
  u: Seconds;
  file: boolean;
}
export interface TimelineFile {
  book?: Book | null;
  page: Page;
}
export interface TimelineSlot {
  k: number;
  w: Seconds;
  u: Seconds;
}

// 时间差小于 EPS 秒视为同一点（定位与范围末尾判定）
export const EPS = 0.05;
export const EMPTY: Timeline = Object.freeze({ spans: Object.freeze([]) });
const of = (s: TimelineSpan, book: Book | null | undefined, page: Page): boolean =>
  s.page === page && (!book || !s.book || s.book === book);
export const whole = (book: Book | null | undefined, page: Page, d: Seconds | null | undefined): Timeline =>
  d != null && d > 0 && Number.isFinite(d) ? { spans: [{ book, page, a: 0, b: d }] } : EMPTY;
export function clipOf(
  page: Pick<Page, 'a' | 'b' | 'd'> | null | undefined,
  d: Seconds | null | undefined = page?.d,
): TimeRange | null {
  const dur = d != null && d > 0 && Number.isFinite(d) ? d : 0,
    a = page?.a != null && page.a > 0 && Number.isFinite(page.a) ? page.a : 0,
    pb = page?.b,
    hasB = pb != null && pb > a && Number.isFinite(pb);
  if (!a && !hasB) return null;
  if (dur && a >= dur - EPS) return null;
  const b = hasB ? (dur ? Math.min(pb!, dur) : pb!) : dur || Infinity;
  if (!(b > a) || (!a && dur && b >= dur - EPS)) return null;
  return { a, b };
}
export const startIn = (clip: TimeRange | null | undefined, t: Seconds): Seconds =>
  !clip || (t >= clip.a - EPS && t < clip.b - EPS) ? t : clip.a;
export const ofRanges = (book: Book | null | undefined, page: Page, rs: readonly TimeRange[]): Timeline => ({
  spans: rs.map((r) => ({ book, page, a: r.a, b: r.b })),
});
export function ownLine(book: Book | null | undefined, page: Page, d?: Seconds | null): Timeline {
  const c = clipOf(page, d);
  if (!c) return whole(book, page, d);
  return Number.isFinite(c.b) ? ofRanges(book, page, [c]) : EMPTY;
}
export const length = (tl: Timeline | null | undefined): Seconds =>
  (tl?.spans ?? []).reduce((n, s) => n + Math.max(0, s.b - s.a), 0);
export const has = (tl: Timeline | null | undefined, book: Book | null | undefined, page: Page): boolean =>
  !!tl?.spans?.some((s) => of(s, book, page));
export function toAxis(
  tl: Timeline | null | undefined,
  book: Book | null | undefined,
  page: Page,
  t: Seconds,
): Seconds | null {
  let u = 0,
    seen = false,
    end: Seconds | null = null;
  for (const s of tl?.spans ?? []) {
    const len = Math.max(0, s.b - s.a);
    if (of(s, book, page)) {
      if (t < s.a) return seen ? end : u;
      if (t <= s.b) return u + t - s.a;
      seen = true;
      end = u + len;
    }
    u += len;
  }
  return seen ? end : null;
}
export function at(
  tl: Timeline | null | undefined,
  book: Book | null | undefined,
  page: Page,
  t: Seconds,
): Seconds | null {
  let u = 0;
  for (const s of tl?.spans ?? []) {
    if (of(s, book, page) && t >= s.a && t <= s.b) return u + t - s.a;
    u += Math.max(0, s.b - s.a);
  }
  return null;
}
export function fromAxis(tl: Timeline | null | undefined, u: Seconds): AxisPoint | null {
  const spans = tl?.spans ?? [];
  if (!spans.length) return null;
  let left = Math.max(0, u);
  for (let k = 0; k < spans.length; k++) {
    const s = spans[k],
      len = Math.max(0, s.b - s.a);
    if (left < len) return { k, span: s, t: s.a + left };
    left -= len;
  }
  const k = spans.length - 1;
  return { k, span: spans[k], t: spans[k].b };
}
export function snap(
  tl: Timeline | null | undefined,
  book: Book | null | undefined,
  page: Page,
  from: Seconds,
  to: Seconds,
): Seconds {
  const own: Timeline = { spans: (tl?.spans ?? []).filter((s) => of(s, book, page)) },
    rs = own.spans;
  if (!rs.length || !Number.isFinite(to) || rs.some((r) => r.a <= to && to <= r.b)) return to;
  const next = rs.find((r) => r.a > to);
  if (to >= from) return next ? next.a : rs.at(-1)!.b;
  if (!next) return rs.at(-1)!.b;
  // 至少退 2 * EPS：落在上一段末尾不到 EPS 处会被当作播完那一段
  return fromAxis(own, Math.max(0, toAxis(own, book, page, next.a)! - Math.max(next.a - to, 2 * EPS)))!.t;
}
// EDGE_PAD 防止直接定位到末尾触发播完或落入强制切分的下一段
export const EDGE_PAD = 0.25;
export const within = (u: Seconds, L: Seconds): Seconds => Math.max(0, Math.min(u, L - EDGE_PAD));
export function stepBy(u: Seconds, delta: Seconds, L: Seconds): Seconds {
  const to = within(u + delta, L);
  return delta > 0 ? Math.max(to, u) : Math.min(to, u);
}
export const atEdge = (u: Seconds, d: number, L: Seconds): boolean => (d > 0 ? u >= L - EDGE_PAD - 1e-6 : u <= 1e-6);

export function seps(tl: Timeline | null | undefined): TimelineSep[] {
  const out: TimelineSep[] = [],
    spans = tl?.spans ?? [];
  let u = 0;
  for (let k = 0; k < spans.length; k++) {
    if (k) out.push({ u, file: !of(spans[k], spans[k - 1].book, spans[k - 1].page) });
    u += Math.max(0, spans[k].b - spans[k].a);
  }
  return out;
}
export function files(tl: Timeline | null | undefined): TimelineFile[] {
  const out: TimelineFile[] = [];
  for (const s of tl?.spans ?? [])
    if (!out.some((f) => of(s, f.book, f.page))) out.push({ book: s.book, page: s.page });
  return out;
}
export const sig = (tl: Timeline | null | undefined): string =>
  (tl?.spans ?? []).map((s) => [s.book?.id ?? '', s.page?.name ?? '', s.a, s.b].join('\t')).join('\n');
export const SLOTS = 100;
export function slot(tl: Timeline | null | undefined, u: Seconds): TimelineSlot {
  const L = length(tl),
    w = Math.max(1, L / SLOTS),
    k = Math.max(0, Math.floor(Math.min(u, L) / w));
  return { k, w, u: Math.max(0, Math.min(L, (k + 0.5) * w)) };
}
