// 进度条的时间轴（纯函数，media/seekbar.ts、media/marks.ts（布局在 core/barmarks.ts）、media/trackbar.ts、media/peek.ts、media/filecard.ts 调用，
// tests/core/timeline.test.mjs 覆盖）：进度条显示的是一条时间轴 {spans: [{book, page, a, b}]}，每个 span 是某个媒体页的一段实际时间 [a, b]（秒），
// 各 span 首尾相接；轴上的位置 u（秒）↔（文件, 时间 t）互相换算，总长 = Σ(b − a)。
// 两种情况都用它表示：一个文件自己的轴（ownLine：整个文件 whole，一个 span；页记录带时间范围 a / b 时是这一段，clipOf）、
// 合并进度条（ctx.media.merge.timelineOf，多个文件的 span，media/merge.ts 产出；每项按它自己的轴拼装）。
// 时间范围：媒体页的页记录上的 a / b（秒，毫秒精度，省略为文件开头 / 结尾；虚拟书的片段带它）。带范围的页，它自己的时间轴就是 [a, b]，
// 始终生效、没有开关：进度条只显示这一段，定位、起播、播放位置记忆、单文件循环都在范围内，播到 b 即算播完（media/sections.ts）。
// 同一个文件用页对象认（span.page === page；书给出时也要相同）。一个文件在一条轴上的各 span 按时间先后排列（合并段是这样）。
// 定位落点（snap）：落在范围外的定位目标取到范围内（media/sections.ts clipAim；快进 / 快退的偏移按 toAxis 显示，media/keys.ts）。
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

// 时间差小于 EPS 秒视为同一点（定位落点、播到范围末尾的判定）。
export const EPS = 0.05;
export const EMPTY: Timeline = Object.freeze({ spans: Object.freeze([]) });
const of = (s: TimelineSpan, book: Book | null | undefined, page: Page): boolean =>
  s.page === page && (!book || !s.book || s.book === book);
// 整个文件：时长未知（≤ 0、非数）时为空轴。
export const whole = (book: Book | null | undefined, page: Page, d: Seconds | null | undefined): Timeline =>
  d != null && d > 0 && Number.isFinite(d) ? { spans: [{ book, page, a: 0, b: d }] } : EMPTY;
// 页记录上的时间范围 {a, b}（秒）：页没有 a / b（或不合理：b 不在 a 之后、起点已在文件之外）、范围就是整个文件时为 null。
// d 为文件时长（省略取页记录上的 d，未知为 0）；b 省略取 d，d 也未知时 b 为 Infinity（进度条画不出，起播与定位仍按 a 起算）。b 超出文件取到文件末尾。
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
// 起播或恢复的位置：t 在范围 clip 内（离末尾不到 EPS 的不算）就是它，否则从范围开头起；没有范围原样返回。
export const startIn = (clip: TimeRange | null | undefined, t: Seconds): Seconds =>
  !clip || (t >= clip.a - EPS && t < clip.b - EPS) ? t : clip.a;
// 一段范围（[{a, b}]，按起点排序、互不重叠）首尾相接成一条轴；合并进度条与测试用。
export const ofRanges = (book: Book | null | undefined, page: Page, rs: readonly TimeRange[]): Timeline => ({
  spans: rs.map((r) => ({ book, page, a: r.a, b: r.b })),
});
// 一个文件自己的时间轴：页带时间范围时是这一段，否则是整个文件（时长未知为空轴）。
// 进度条、书签标记、文件详情框、快进 / 快退、合并进度条按这条轴换算，规则只在这里。
export function ownLine(book: Book | null | undefined, page: Page, d?: Seconds | null): Timeline {
  const c = clipOf(page, d);
  if (!c) return whole(book, page, d);
  return Number.isFinite(c.b) ? ofRanges(book, page, [c]) : EMPTY;
}
export const length = (tl: Timeline | null | undefined): Seconds =>
  (tl?.spans ?? []).reduce((n, s) => n + Math.max(0, s.b - s.a), 0);
// 轴上有没有这个文件。
export const has = (tl: Timeline | null | undefined, book: Book | null | undefined, page: Page): boolean =>
  !!tl?.spans?.some((s) => of(s, book, page));
// 文件的时间 t → 轴上的位置，夹到这个文件的 span 上：落在它的 span 之间的空隙、之前、之后的取相邻的边界（播放位置用）。
// 轴上没有这个文件时为 null。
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
// 文件的时间 t 正好落在它的某个 span 里（含两端）时轴上的位置，否则为 null（书签标记用：落在 span 之外的不画）。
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
// 轴上的位置 u → {k: span 序号, span, t: 实际时间}；正好在两个 span 交界处的取后一个的起点，超出总长取最后一个的终点，
// 小于 0 取第一个的起点。空轴为 null。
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
// 在一个文件里从 from 定位到 to（快进 / 快退、横向拖动、跳字幕、书签等），只看轴上这个文件的 span：to 在某个 span 内（含两端）时不变；
// 落在 span 之外时——向前（to ≥ from）取前进方向上最近的 span 起点，之后没有时取最后一个的终点（即播完）；向后在轴上接着退：
// 越过的部分从上一个 span 的终点往前退（退到第一个之前即它的起点），与进度条上看到的一致。轴上没有这个文件时不变。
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
  // 越过的部分至少退 2 × EPS：落在上一段末尾不到 EPS 处会被当作播完那一段（media/sections.ts clipTick）。
  return fromAxis(own, Math.max(0, toAxis(own, book, page, next.a)! - Math.max(next.a - to, 2 * EPS)))!.t;
}
// ---- 相对定位（长按快进 / 快退、横向拖动画面、进度条上的拖动与方向键）：只在眼前这条轴上走，到两端即停，不带到下一条轴上。
// 末端留 EDGE_PAD 秒：正好定位到末尾会播完这一项（或落到强制切分的下一段）；之后照常播放才越过去。
export const EDGE_PAD = 0.25;
// 轴上可定位的位置 u 夹到 [0, L − EDGE_PAD]（L 为轴长，可以是 Infinity）。
export const within = (u: Seconds, L: Seconds): Seconds => Math.max(0, Math.min(u, L - EDGE_PAD));
// 从 u 走 delta 秒的落点：夹在可定位范围内，且不会往反方向挪（u 已在末端留白里时向前仍是 u）。
export function stepBy(u: Seconds, delta: Seconds, L: Seconds): Seconds {
  const to = within(u + delta, L);
  return delta > 0 ? Math.max(to, u) : Math.min(to, u);
}
// 朝 d 方向（±1）是否已到头。
export const atEdge = (u: Seconds, d: number, L: Seconds): boolean => (d > 0 ? u >= L - EDGE_PAD - 1e-6 : u <= 1e-6);

// 相邻 span 之间的分隔：[{u, file}]，file 为真表示前后是不同的文件（画得更明显）。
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
// 轴上的文件（按首次出现的顺序，不重复）：[{book, page}]。
export function files(tl: Timeline | null | undefined): TimelineFile[] {
  const out: TimelineFile[] = [];
  for (const s of tl?.spans ?? [])
    if (!out.some((f) => of(s, f.book, f.page))) out.push({ book: s.book, page: s.page });
  return out;
}
// 签名：轴的内容相同即相同（重画书签标记、时间宽度时比较）。
export const sig = (tl: Timeline | null | undefined): string =>
  (tl?.spans ?? []).map((s) => [s.book?.id ?? '', s.page?.name ?? '', s.a, s.b].join('\t')).join('\n');
// 悬停预览的档（media/peek.ts）：一条轴至多约 SLOTS 档，档宽 = max(1 秒, 总长 / SLOTS)；返回 u 所在的档 {k, w, u: 档中点（夹在轴内）}。
export const SLOTS = 100;
export function slot(tl: Timeline | null | undefined, u: Seconds): TimelineSlot {
  const L = length(tl),
    w = Math.max(1, L / SLOTS),
    k = Math.max(0, Math.floor(Math.min(u, L) / w));
  return { k, w, u: Math.max(0, Math.min(L, (k + 0.5) * w)) };
}
