// 一行放不下时把次要的项依次收进「⋯」的纯规则（总控栏的控制行、顶部工具栏共用；界面各自按结果搬动按钮，tests/core/overflow.test.mjs 覆盖）。
// widths：各项的宽度（按栏上的顺序）；order：收起的先后（项的序号，先收的在前；不在其中的项从不收起）；
// avail：这一行可用的宽度；gap：相邻两项的间距；more：「⋯」按钮的宽度（有项被收起时才占位）。
// 返回被收起的项的序号（Set）：全放得下时为空；否则按 order 依次收起，直到剩下的项加上「⋯」放得下（order 用完仍放不下就到此为止）。
export function overflow({ widths, order, avail, gap = 0, more = 0 }) {
  const out = new Set();
  const need = () => {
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
