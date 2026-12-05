export function step<T>(values: readonly T[], v: unknown, d = 1): T {
  const i = values.indexOf(v as T),
    n = values.length;
  if (i < 0) return values[0];
  return values[(i + (d < 0 ? n - 1 : 1)) % n];
}
