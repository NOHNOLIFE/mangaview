// 解压缓存的容量规则（纯函数，Node 里可单测）：上限的可选值与默认值、上限换算、单个条目的上限、按最近访问选出要淘汰的包、放得下某个条目所需的上限。
// 规则见 {HiBako_H}/pwa/docs/guide/engineering/performance.md「压缩包」：超过上限的 90% 按最近访问淘汰到 70%，打开中的包不淘汰；单个条目至多上限的一半。
// 实现（读写目录、锁）在 platform/web/packcache.ts；设置项在 panels/datadir.ts；播放失败时建议调到多少（limitFor）在 media/player.ts。

export const GB = 1024 ** 3;
/** 解压缓存上限的可选值（GB）与默认值。 */
export const CACHE_SIZES = [1, 2, 5, 10, 20, 50] as const;
export const CACHE_DEFAULT = 10;

/** 一个包在缓存里的占用：id 为包指纹，size 为已缓存条目的字节数之和，at 为最近访问时间（ms）。 */
export interface PackUse {
  id: string;
  size: number;
  at: number;
}

/** 总上限 max（字节）下的三个界：high 触发淘汰（90%），low 淘汰到（70%），entry 单个条目的上限（一半）。 */
export function cacheLimits(max: number): { high: number; low: number; entry: number } {
  const m = Math.max(0, max || 0);
  return { high: m * 0.9, low: m * 0.7, entry: Math.floor(m / 2) };
}

/** 能缓存 size 字节的单个条目所需的最小上限（GB，取自 CACHE_SIZES）；最大的上限也放不下为 null。 */
export function limitFor(size: number): number | null {
  return CACHE_SIZES.find((n) => cacheLimits(n * GB).entry >= size) ?? null;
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
