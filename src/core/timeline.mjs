// 进度条的时间轴（纯函数，media/seekbar.mjs、media/marks.mjs（布局在 core/barmarks.mjs）、media/trackbar.mjs、media/peek.mjs、media/filecard.mjs 调用，
// tests/core/timeline.test.mjs 覆盖）：进度条显示的是一条时间轴 {spans: [{book, page, a, b}]}，每个 span 是某个媒体页的一段实际时间 [a, b]（秒），
// 各 span 首尾相接；轴上的位置 u（秒）↔（文件, 时间 t）互相换算，总长 = Σ(b − a)。
// 三种情况都用它表示：整个文件（whole，一个 span；一个文件自己的轴由 ownLine 在整个文件与区段并集之间选）、开着影音折叠模式且文件有自己的区段（ofRanges，区段并集，多个 span、同一页）、
// 合并进度条（ctx.media.merge.timelineOf，多个文件的 span，media/merge.mjs 产出）。
// 同一个文件用页对象认（span.page === page；书给出时也要相同）。一个文件在一条轴上的各 span 按时间先后排列（区段并集、合并段都是这样）。
// 定位落点（snap）：开着影音折叠模式时落在区段书签范围外的定位目标取到范围内（media/sections.mjs secAim；快进 / 快退的偏移按 toAxis 显示，media/keys.mjs）。
import { EPS } from './playlist.mjs';

export const EMPTY = Object.freeze({ spans: Object.freeze([]) });
const of = (s, book, page) => s.page === page && (!book || !s.book || s.book === book);
// 整个文件：时长未知（≤ 0、非数）时为空轴。
export const whole = (book, page, d) => (d > 0 && Number.isFinite(d) ? { spans: [{ book, page, a: 0, b: d }] } : EMPTY);
// 区段并集（[{a, b}]，按起点排序、互不重叠，core/sections.mjs 的 union）首尾相接。
export const ofRanges = (book, page, rs) => ({ spans: rs.map((r) => ({ book, page, a: r.a, b: r.b })) });
// 一个文件自己的时间轴：它有区段（rs 为区段并集，非空）时是区段的并集，否则是整个文件（时长 d 未知为空轴）。
// 进度条、书签标记、文件详情框、快进 / 快退都按这条轴换算，规则只在这里。
export const ownLine = (book, page, d, rs = []) => (rs.length ? ofRanges(book, page, rs) : whole(book, page, d));
export const length = (tl) => (tl?.spans ?? []).reduce((n, s) => n + Math.max(0, s.b - s.a), 0);
// 轴上有没有这个文件。
export const has = (tl, book, page) => !!tl?.spans?.some((s) => of(s, book, page));
// 文件的时间 t → 轴上的位置，夹到这个文件的 span 上：落在它的 span 之间的空隙、之前、之后的取相邻的边界（播放位置用）。
// 轴上没有这个文件时为 null。
export function toAxis(tl, book, page, t) {
  let u = 0,
    seen = false,
    end = null;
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
export function at(tl, book, page, t) {
  let u = 0;
  for (const s of tl?.spans ?? []) {
    if (of(s, book, page) && t >= s.a && t <= s.b) return u + t - s.a;
    u += Math.max(0, s.b - s.a);
  }
  return null;
}
// 轴上的位置 u → {k: span 序号, span, t: 实际时间}；正好在两个 span 交界处的取后一个的起点，超出总长取最后一个的终点，
// 小于 0 取第一个的起点。空轴为 null。
export function fromAxis(tl, u) {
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
export function snap(tl, book, page, from, to) {
  const own = { spans: (tl?.spans ?? []).filter((s) => of(s, book, page)) },
    rs = own.spans;
  if (!rs.length || !Number.isFinite(to) || rs.some((r) => r.a <= to && to <= r.b)) return to;
  const next = rs.find((r) => r.a > to);
  if (to >= from) return next ? next.a : rs.at(-1).b;
  if (!next) return rs.at(-1).b;
  // 越过的部分至少退 2 × EPS：落在上一段末尾不到 EPS 处会被当作播完那一段（core/playlist.mjs sectionStep）。
  return fromAxis(own, Math.max(0, toAxis(own, book, page, next.a) - Math.max(next.a - to, 2 * EPS))).t;
}
// 相邻 span 之间的分隔：[{u, file}]，file 为真表示前后是不同的文件（画得更明显）。
export function seps(tl) {
  const out = [],
    spans = tl?.spans ?? [];
  let u = 0;
  for (let k = 0; k < spans.length; k++) {
    if (k) out.push({ u, file: !of(spans[k], spans[k - 1].book, spans[k - 1].page) });
    u += Math.max(0, spans[k].b - spans[k].a);
  }
  return out;
}
// 轴上的文件（按首次出现的顺序，不重复）：[{book, page}]。
export function files(tl) {
  const out = [];
  for (const s of tl?.spans ?? [])
    if (!out.some((f) => of(s, f.book, f.page))) out.push({ book: s.book, page: s.page });
  return out;
}
// 签名：轴的内容相同即相同（重画书签标记、时间宽度时比较）。
export const sig = (tl) =>
  (tl?.spans ?? []).map((s) => [s.book?.id ?? '', s.page?.name ?? '', s.a, s.b].join('\t')).join('\n');
// 悬停预览的档（media/peek.mjs）：一条轴至多约 SLOTS 档，档宽 = max(1 秒, 总长 / SLOTS)；返回 u 所在的档 {k, w, u: 档中点（夹在轴内）}。
export const SLOTS = 100;
export function slot(tl, u) {
  const L = length(tl),
    w = Math.max(1, L / SLOTS),
    k = Math.max(0, Math.floor(Math.min(u, L) / w));
  return { k, w, u: Math.max(0, Math.min(L, (k + 0.5) * w)) };
}
