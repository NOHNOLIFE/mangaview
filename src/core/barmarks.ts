// 进度条上书签标记的布局（纯函数，media/marks.ts 调用，tests/core/barmarks.test.mjs 覆盖）：给时间轴（core/timeline.ts）与轴上各文件的书签，
// 算出每个标记、分隔在轴上的位置（百分比）与轨道上要留的缝；不碰 DOM、不读布局，文案（提示）由调用方按 g / k 回到自己的条目上取。
import type { Book, Page, Seconds } from '../types/model.ts';
import type { Timeline } from './timeline.ts';
import { seps, at, length } from './timeline.ts';

export interface BarMarkItem {
  t: Seconds;
  id?: string;
}
export interface BarMarkGroup {
  book?: Book | null;
  page: Page;
  items: readonly BarMarkItem[];
}
export type BarMarkNode =
  | { type: 'sep'; left: number }
  | { type: 'mark'; left: number; t: Seconds; g: number; k: number };
export interface BarMarkLayout {
  L: Seconds;
  gaps: number[];
  nodes: BarMarkNode[];
}

// 合并进度条上不同文件之间留缝的条件：缝两侧的段至少占轴长的这个比例（大量很短的文件挤在一起时不留，轨道不至于被缝占满）。
export const GAP_MIN = 0.012;
const pct = (u: number, L: number): number => Math.min(100, Math.max(0, (u / L) * 100));

// layoutBar(tl, groups) → {L, gaps, nodes}
// - groups：[{book, page, items: [{t, id}]}]：轴上各文件的书签；
// - gaps：轨道上要留缝的位置（百分比）；
// - nodes（按绘制顺序）：{type: 'sep', left}（同一文件的 span 之间的分隔）、{type: 'mark', left, t, g, k}（标记；g、k 为 groups 里的文件序号与条目序号）。
//   落在 span 之外的标记不出。
export function layoutBar(tl: Timeline | null | undefined, groups: readonly BarMarkGroup[]): BarMarkLayout {
  const L = length(tl),
    nodes: BarMarkNode[] = [],
    gaps: number[] = [];
  if (!L) return { L, gaps, nodes };
  const cuts = seps(tl),
    edges = [0, ...cuts.map((s) => s.u), L];
  cuts.forEach((s, k) => {
    if (!s.file) nodes.push({ type: 'sep', left: pct(s.u, L) });
    else if (s.u - edges[k] >= L * GAP_MIN && edges[k + 2] - s.u >= L * GAP_MIN) gaps.push((s.u / L) * 100);
  });
  groups.forEach((g, gi) => {
    g.items.forEach((x, k) => {
      const u = at(tl, g.book, g.page, x.t);
      if (u != null) nodes.push({ type: 'mark', left: pct(u, L), t: x.t, g: gi, k });
    });
  });
  return { L, gaps, nodes };
}
