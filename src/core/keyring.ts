// 压缩包密码候选排序与跨同包多源共享（known 按 Map 插入顺序追踪最近使用）。
import type { Book, Source } from '../types/model.ts';
import { packIdentity, samePack } from './match.ts';

export type Known = ReadonlyMap<string, string>;

export const isPackSource = (s: Source): boolean => s.locator?.provider === 'pack';
export const isEnc = (s: Source): boolean => isPackSource(s) && (s as Source & { enc?: unknown }).enc === true;
export const packOf = (s: Source): string => s.locator?.fingerprint ?? '';
const sourcesOf = (b: Book): readonly Source[] => (b.virtual ? [] : (b.sources ?? []));
export const encSources = (b: Book): Source[] => sourcesOf(b).filter(isEnc);

/** 既未记住密码且本次运行也未解锁才在书架显示锁。 */
export const locked = (b: Book, known: Known): boolean => encSources(b).some((s) => !s.pass && !known.has(packOf(s)));
/** 打开前校验本次运行是否已验证过密码（已记住的密码也可能失效）。 */
export const pending = (b: Book, known: Known): boolean => encSources(b).some((s) => !known.has(packOf(s)));

/** fp 为读取时实际的包指纹（包重命名/改动后可能与源上记录的 own 不同）。 */
export function candidates(src: Source, books: Iterable<Book>, known: Known, fp = packOf(src)): string[] {
  const out = new Set<string>(),
    add = (pw: unknown): void => {
      if (typeof pw === 'string' && pw) out.add(pw);
    };
  const own = packOf(src);
  add(known.get(own));
  add(known.get(fp));
  add(src.pass);
  const counts = new Map<string, number>(),
    same: string[] = [];
  for (const b of books)
    for (const s of sourcesOf(b)) {
      if (!isPackSource(s) || typeof s.pass !== 'string' || !s.pass) continue;
      if (samePack(packOf(s), own) || samePack(packOf(s), fp)) same.push(s.pass);
      counts.set(s.pass, (counts.get(s.pass) ?? 0) + 1);
    }
  same.forEach(add);
  [...known.values()].reverse().forEach(add);
  [...counts].sort((a, b) => b[1] - a[1]).forEach(([pw]) => add(pw));
  return [...out];
}

export function remember(books: Iterable<Book>, fp: string, pw: string): Book[] {
  const out: Book[] = [];
  for (const b of books) {
    let hit = false;
    for (const s of sourcesOf(b))
      if (isPackSource(s) && samePack(packOf(s), fp) && s.pass !== pw) {
        s.pass = pw;
        hit = true;
      }
    if (hit) out.push(b);
  }
  return out;
}

export const booksOf = (books: Iterable<Book>, fp: string): Book[] =>
  [...books].filter((b) => sourcesOf(b).some((s) => isPackSource(s) && samePack(packOf(s), fp)));

/** 筛出未记住密码且本次未解锁的加密包以清缓存（无对应书的孤儿缓存交由总上限淘汰）。 */
export function stale(cached: readonly string[], books: Iterable<Book>, known: Known): string[] {
  const enc = new Set<string>(),
    kept = new Set<string>();
  for (const b of books)
    for (const s of sourcesOf(b)) {
      if (!isPackSource(s)) continue;
      if (isEnc(s)) enc.add(packIdentity(packOf(s)));
      if (s.pass) kept.add(packIdentity(packOf(s)));
    }
  const open = new Set([...known.keys()].map(packIdentity));
  return cached.filter((fp) => {
    const id = packIdentity(fp);
    return enc.has(id) && !kept.has(id) && !open.has(id);
  });
}
