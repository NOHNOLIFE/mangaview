export interface OverflowOptions {
  widths: readonly number[];
  order: readonly number[];
  avail: number;
  gap?: number;
  more?: number;
}

export function overflow({ widths, order, avail, gap = 0, more = 0 }: OverflowOptions): Set<number> {
  const out = new Set<number>();
  const need = (): number => {
    let n = out.size ? 1 : 0,
      w = out.size ? more : 0;
    for (let i = 0; i < widths.length; i++)
      if (!out.has(i)) {
        w += widths[i];
        n++;
      }
    return w + gap * Math.max(0, n - 1);
  };
  for (const i of order) {
    if (need() <= avail) break;
    out.add(i);
  }
  return out;
}
