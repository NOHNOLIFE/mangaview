// 进度条上书签标记的布局（纯函数，media/marks.mjs 调用，tests/core/barmarks.test.mjs 覆盖）：给时间轴（core/timeline.mjs）与轴上各文件的书签，
// 算出每个标记、区段、分隔、变暗区在轴上的位置（百分比）与轨道上要留的缝；不碰 DOM、不读布局，文案（提示）由调用方按 g / k 回到自己的条目上取。
import { seps, at, toAxis, length } from './timeline.mjs';

// 合并进度条上不同文件之间留缝的条件：缝两侧的段至少占轴长的这个比例（大量很短的文件挤在一起时不留，轨道不至于被缝占满）。
export const GAP_MIN = 0.012;
const pct = (u, L) => Math.min(100, Math.max(0, (u / L) * 100));

// layoutBar(tl, groups, {dim?}) → {L, gaps, nodes}
// - groups：[{book, page, items: [{t, end, id}]}]：轴上各文件的书签，end 为区段书签的终点（普通书签为 null）；
// - dim：[{a, b}]（区段并集）与时长 d：给出时，并集以外的部分画变暗区（整个文件的轴、没有折叠时；没有区段时不给）；
// - gaps：轨道上要留缝的位置（百分比）；
// - nodes（按绘制顺序）：{type: 'sep', left}（同一文件的 span 之间的分隔）、{type: 'dim', left, width}、{type: 'span', left, width, sec}（区段）、
//   {type: 'mark', kind: 'mark' | 'start' | 'end', left, t, sec?, g, k}（标记；g、k 为 groups 里的文件序号与条目序号）。落在 span 之外的标记不出。
export function layoutBar(tl, groups, { dim = null, d = 0 } = {}) {
  const L = length(tl),
    nodes = [],
    gaps = [];
  if (!L) return { L, gaps, nodes };
  const cuts = seps(tl),
    edges = [0, ...cuts.map((s) => s.u), L];
  cuts.forEach((s, k) => {
    if (!s.file) nodes.push({ type: 'sep', left: pct(s.u, L) });
    else if (s.u - edges[k] >= L * GAP_MIN && edges[k + 2] - s.u >= L * GAP_MIN) gaps.push((s.u / L) * 100);
  });
  if (dim?.length) {
    const block = (a, b) => nodes.push({ type: 'dim', left: pct(a, L), width: ((b - a) / L) * 100 });
    let from = 0;
    for (const s of dim) {
      if (s.a > from) block(from, s.a);
      from = s.b;
    }
    if (from < d) block(from, d);
  }
  groups.forEach((g, gi) => {
    const pos = (s) => at(tl, g.book, g.page, s);
    g.items.forEach((x, k) => {
      if (x.end == null) {
        const u = pos(x.t);
        if (u != null) nodes.push({ type: 'mark', kind: 'mark', left: pct(u, L), t: x.t, g: gi, k });
        return;
      }
      const ua = pos(x.t),
        ub = pos(x.end);
      if (ua == null && ub == null) return;
      const a = ua ?? toAxis(tl, g.book, g.page, x.t),
        b = ub ?? toAxis(tl, g.book, g.page, x.end);
      nodes.push({ type: 'span', left: pct(a, L), width: (Math.max(0, b - a) / L) * 100, sec: x.id });
      if (ua != null) nodes.push({ type: 'mark', kind: 'start', left: pct(ua, L), t: x.t, sec: x.id, g: gi, k });
      if (ub != null) nodes.push({ type: 'mark', kind: 'end', left: pct(ub, L), t: x.end, sec: x.id, g: gi, k });
    });
  });
  return { L, gaps, nodes };
}
