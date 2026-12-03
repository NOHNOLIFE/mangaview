// 压缩包读取抛出的错误：一律按 name 分支（同 types/provider.ts 的 SourceErrorName，另加 types/pack.ts 的 PasswordError）。
import type { PasswordError } from '../types/pack.ts';

/** 缺密码或密码不对（契约 types/pack.ts PasswordError）。 */
export class PackPasswordError extends Error implements PasswordError {
  override name = 'PasswordError' as const;
}
export const passwordError = (): PackPasswordError => new PackPasswordError('password required or wrong');
/** 读不出：格式坏了、不支持的压缩方法、解码出错、数据比记录的短。 */
export const notReadable = (message = ''): DOMException => new DOMException(message, 'NotReadableError');
export const notFound = (message = ''): DOMException => new DOMException(message, 'NotFoundError');
export const aborted = (): DOMException => new DOMException('', 'AbortError');
/** 分卷不齐：need 为应有的卷数（ZIP 跨卷包从文件尾的记录得知），have 为传入的卷数。 */
export const missingVolumes = (need: number, have: number): DOMException =>
  notFound('pack volumes missing: ' + have + ' of ' + need);
export const errName = (e: unknown): string | undefined => (e as { name?: string } | null | undefined)?.name;
/** 解码 / 读盘中的其他异常（如 DecompressionStream 的 TypeError）统一成 NotReadableError；中止与已归类的错误原样抛出。 */
export function readError(e: unknown): unknown {
  const n = errName(e);
  return n === 'AbortError' ||
    n === 'NotReadableError' ||
    n === 'NotFoundError' ||
    n === 'TimeoutError' ||
    n === 'PasswordError'
    ? e
    : notReadable(e instanceof Error ? e.message : String(e));
}
