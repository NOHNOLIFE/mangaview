import type { PasswordError } from '../types/pack.ts';

export class PackPasswordError extends Error implements PasswordError {
  override name = 'PasswordError' as const;
}
export const passwordError = (): PackPasswordError => new PackPasswordError('password required or wrong');
export const notReadable = (message = ''): DOMException => new DOMException(message, 'NotReadableError');
export const notFound = (message = ''): DOMException => new DOMException(message, 'NotFoundError');
export const aborted = (): DOMException => new DOMException('', 'AbortError');
export const missingVolumes = (need: number, have: number): DOMException =>
  notFound('pack volumes missing: ' + have + ' of ' + need);
export const errName = (e: unknown): string | undefined => (e as { name?: string } | null | undefined)?.name;
/** 解码 / 读盘中的其他异常（如 DecompressionStream 的 TypeError）统一成 NotReadableError；中止与已归类的错误保留。 */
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
