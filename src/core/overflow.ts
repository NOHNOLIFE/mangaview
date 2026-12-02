// 一行放不下时把次要的项依次收进「⋯」的纯规则（顶部工具栏用；总控栏的控制行两半边各自收起，规则在 core/control.ts 的 rowPlan；界面按结果搬动按钮，tests/core/overflow.test.mjs 覆盖）。
// widths：各项的宽度（按栏上的顺序）；order：收起的先后（项的序号，先收的在前；不在其中的项从不收起）；
// avail：这一行可用的宽度；gap：相邻两项的间距；more：「⋯」按钮的宽度（有项被收起时才占位）。
// 返回被收起的项的序号（Set）：全放得下时为空；否则按 order 依次收起，直到剩下的项加上「⋯」放得下（order 用完仍放不下就到此为止）。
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
