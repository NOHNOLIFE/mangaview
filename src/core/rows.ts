// 固定行高的虚拟列表的纯规则（tests/core/rows.test.mjs 覆盖；挂载与回收在 ui/vrows.ts）：渲染范围、滚动位置。
// 渲染范围：n 项、每项 row 像素高，可视区从 top 起 height 高，前后各多渲染 extra 项；返回要渲染的 [from, to)。
export function span(n: number, row: number, top: number, height: number, extra = 4): [from: number, to: number] {
  if (!n || !(row > 0)) return [0, 0];
  const from = Math.max(0, Math.floor(Math.max(0, top) / row) - extra),
    to = Math.min(n, Math.ceil((Math.max(0, top) + Math.max(0, height)) / row) + extra);
  return [Math.min(from, to), to];
}
// 让第 i 项居中的滚动位置（打开窗口时滚到当前曲目），夹在可滚动范围内。
export function centerTop(i: number, n: number, row: number, height: number): number {
  const max = Math.max(0, n * row - height);
  return Math.min(max, Math.max(0, i * row + row / 2 - height / 2));
}
// 让第 i 项完整可见所需的滚动位置（键盘移动选中项时）：已完整可见则不变。
export function revealTop(i: number, row: number, top: number, height: number): number {
  const a = i * row,
    b = a + row;
  if (a < top) return a;
  if (b > top + height) return Math.max(0, b - height);
  return top;
}
