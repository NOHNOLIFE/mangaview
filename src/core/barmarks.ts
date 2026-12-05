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
  { type: 'sep'; left: number } | { type: 'mark'; left: number; t: Seconds; g: number; k: number };
export interface BarMarkLayout {
  L: Seconds;
  gaps: number[];
  nodes: BarMarkNode[];
}

// 两侧段均至少占轴长此比例才留缝，防止极短文件扎堆时缝隙挤满进度条
export const GAP_MIN = 0.012;
const pct = (u: number, L: number): number => Math.min(100, Math.max(0, (u / L) * 100));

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
