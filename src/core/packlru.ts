// 解压缓存容量阈值与 LRU 淘汰筛选（90% 触发淘汰至 70%）。
export const GB = 1024 ** 3;
export const CACHE_SIZES = [1, 2, 5, 10, 20, 50] as const;
export const CACHE_DEFAULT = 10;

export interface PackUse {
  id: string;
  size: number;
  at: number;
}

export function cacheLimits(max: number): { high: number; low: number } {
  const m = Math.max(0, max || 0);
  return { high: m * 0.9, low: m * 0.7 };
}

export const usedBy = (items: readonly PackUse[]): number => items.reduce((n, p) => n + p.size, 0);

/** 同访问时间按 id 稳定排序；skip 跳过正在守护或跨窗口打开中的切片。 */
export function pickEvict(
  items: readonly PackUse[],
  target: number,
  skip: (id: string) => boolean = () => false,
): string[] {
  let used = usedBy(items);
  const out: string[] = [];
  const order = [...items].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const p of order) {
    if (used <= target) break;
    if (skip(p.id)) continue;
    out.push(p.id);
    used -= p.size;
  }
  return out;
}
