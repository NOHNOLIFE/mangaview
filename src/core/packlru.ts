// 解压缓存的容量规则（纯函数，Node 里可单测）：上限的可选值与默认值、上限换算、按最近访问选出要淘汰的切片。
// 规则见 {HiBako_H}/pwa/docs/guide/engineering/performance.md「压缩包」：超过上限的 90% 按最近访问淘汰到 70%（以切片为单位，单个文件不设上限），
// 守护中的切片与别的窗口打开中的包不淘汰。实现（读写目录、锁）在 platform/web/packcache.ts；设置项在 panels/datadir.ts。

export const GB = 1024 ** 3;
/** 解压缓存上限的可选值（GB）与默认值。 */
export const CACHE_SIZES = [1, 2, 5, 10, 20, 50] as const;
export const CACHE_DEFAULT = 10;

/** 缓存里的一项（切片）：id 为它的键，size 为字节数，at 为最近访问时间（ms）。 */
export interface PackUse {
  id: string;
  size: number;
  at: number;
}

/** 总上限 max（字节）下的两个界：high 触发淘汰（90%），low 淘汰到（70%）。 */
export function cacheLimits(max: number): { high: number; low: number } {
  const m = Math.max(0, max || 0);
  return { high: m * 0.9, low: m * 0.7 };
}

/** 总占用。 */
export const usedBy = (items: readonly PackUse[]): number => items.reduce((n, p) => n + p.size, 0);

/**
 * 从最久没访问的一项开始，选出要删的，直到总占用不超过 target；skip(id) 为真的（守护中、别的窗口打开中）跳过。
 * 都删了也到不了 target 时返回能删的全部。同一访问时间按 id 排，结果稳定。
 */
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
