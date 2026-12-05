export function stepIn(list: readonly number[], cur: number, d: number): number | null {
  const others = list.filter((i) => i !== cur);
  if (!others.length) return null;
  return (
    (d > 0 ? others.find((i) => i > cur) : others.findLast((i) => i < cur)) ?? (d > 0 ? others[0] : others.at(-1)!)
  );
}
