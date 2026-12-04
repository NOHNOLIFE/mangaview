// 包指纹：头部 64KB 摘要 + 精确大小 + 文件名（摘要与封面指纹同一算法，core/match.ts digest），记在 locator.fingerprint。
// 身份只看「摘要 + 大小」（packIdentity / samePack）：添加时与已有书的比对、恢复时找回包、解压缓存的键都按它，改了名的包仍是同一个包；
// 文件名只用于多个候选都对上时择一（pickPack）与显示。已存的指纹格式不变，比较时忽略名称部分即可，不转换旧数据。
// 分卷包的名称取 volumes.ts 的 name（X.zip），大小为各卷之和，头部取拼接后的开头。只读 64KB，不做全文件哈希。
import { digest, packIdentity, samePack } from '../core/match.ts';

export { packIdentity, samePack };
/** 各卷拼成一个逻辑文件（不复制）；单卷原样返回。 */
export const joinParts = (parts: readonly Blob[]): Blob => (parts.length === 1 ? parts[0] : new Blob([...parts]));
/** `${摘要前 12 字节 hex}:${大小}:${名称}`。 */
export const packFingerprint = async (name: string, data: Blob): Promise<string> => (await digest(data)) + ':' + name;
/** 包指纹里的大小（恢复时先按它筛，对上了才读头部算摘要）；格式不对为 null。 */
export const packSize = (fp: string): number | null => {
  const m = /^[^:]*:(\d+)(?::|$)/.exec(fp);
  return m ? +m[1] : null;
};
/** 包指纹里的文件名（恢复时用来核对同名损坏包）；格式不对为 null。 */
export const packName = (fp: string): string | null => /^[^:]*:\d+:(.+)$/.exec(fp)?.[1] ?? null;
/** 在 list 里找与 fp 同一个包的（samePack）：多个都对上时取包指纹完全相同（文件名也相同）的，再不行取第一个。 */
export function pickPack<T>(fp: string, list: readonly T[], fpOf: (x: T) => string): T | undefined {
  const hits = list.filter((x) => samePack(fpOf(x), fp));
  return hits.find((x) => fpOf(x) === fp) ?? hits[0];
}
