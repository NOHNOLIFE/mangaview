// 包指纹：文件名 + 精确大小 + 头部 64KB 摘要（与封面指纹同一算法，core/match.ts digest），用作 locator.fingerprint 与解压缓存的键。
// 分卷包的名称取 volumes.ts 的 name（X.zip），大小为各卷之和，头部取拼接后的开头。只读 64KB，不做全文件哈希。
import { digest } from '../core/match.ts';

/** 各卷拼成一个逻辑文件（不复制）；单卷原样返回。 */
export const joinParts = (parts: readonly Blob[]): Blob => (parts.length === 1 ? parts[0] : new Blob([...parts]));
/** `${摘要前 12 字节 hex}:${大小}:${名称}`。 */
export const packFingerprint = async (name: string, data: Blob): Promise<string> => (await digest(data)) + ':' + name;
