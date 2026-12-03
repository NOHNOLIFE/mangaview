// 解压缓存的容量规则（纯函数，Node 里可单测）：上限换算、单个条目的上限、按最近访问选出要淘汰的包。
// 规则见 {HiBako_H}/pwa/docs/guide/engineering/performance.md「压缩包」：超过上限的 90% 按最近访问淘汰到 70%，打开中的包不淘汰；单个条目至多 min(2GB, 上限 / 2)。
// 实现（读写目录、锁）在 platform/web/packcache.ts。

export const GB = 1024 ** 3;
/** 单个条目的绝对上限（2GB）。 */
export const ENTRY_CAP = 2 * GB;

/** 一个包在缓存里的占用：id 为包指纹，size 为已缓存条目的字节数之和，at 为最近访问时间（ms）。 */
export interface PackUse {
  id: string;
  size: number;
  at: number;
}

/** 总上限 max（字节）下的三个界：high 触发淘汰（90%），low 淘汰到（70%），entry 单个条目的上限。 */
export function cacheLimits(max: number): { high: number; low: number; entry: number } {
  const m = Math.max(0, max || 0);
  return { high: m * 0.9, low: m * 0.7, entry: Math.min(ENTRY_CAP, Math.floor(m / 2)) };
}

/** 总占用。 */
export const usedBy = (packs: readonly PackUse[]): number => packs.reduce((n, p) => n + p.size, 0);

/**
 * 从最久没访问的包开始，选出要删的包，直到总占用不超过 target；skip(id) 为真的（打开中、正在写入的）跳过。
 * 都删了也到不了 target 时返回能删的全部。同一访问时间按 id 排，结果稳定。
 */
export function pickEvict(
  packs: readonly PackUse[],
  target: number,
  skip: (id: string) => boolean = () => false,
): string[] {
  let used = usedBy(packs);
  const out: string[] = [];
  const order = [...packs].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const p of order) {
    if (used <= target) break;
    if (skip(p.id)) continue;
    out.push(p.id);
    used -= p.size;
  }
  return out;
}
