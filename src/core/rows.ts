export function span(n: number, row: number, top: number, height: number, extra = 4): [from: number, to: number] {
  if (!n || !(row > 0)) return [0, 0];
  const from = Math.max(0, Math.floor(Math.max(0, top) / row) - extra),
    to = Math.min(n, Math.ceil((Math.max(0, top) + Math.max(0, height)) / row) + extra);
  return [Math.min(from, to), to];
}
export function centerTop(i: number, n: number, row: number, height: number): number {
  const max = Math.max(0, n * row - height);
  return Math.min(max, Math.max(0, i * row + row / 2 - height / 2));
}
export function revealTop(i: number, row: number, top: number, height: number): number {
  const a = i * row,
    b = a + row;
  if (a < top) return a;
  if (b > top + height) return Math.max(0, b - height);
  return top;
}
