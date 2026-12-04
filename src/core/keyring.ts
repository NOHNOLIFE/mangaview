// 压缩包密码（纯逻辑，规则见 {HiBako_H}/pwa/docs/guide/engineering/data.md「压缩包」）：哪些源有加密条目、书要不要显示锁 / 打开前要不要先解锁、
// 候选密码的收集与排序、「记住密码」写到哪些源、启动时该清掉哪些包的解压缓存。界面与流程在 shelf/packpass.ts。
// known：本次运行里已解开的包（包指纹 → 密码，不记住的密码只在内存里，经跨窗口通道共享）；Map 的插入顺序即时间顺序（再解开时移到最后）。
// 同一个压缩包可以是多本书的源（包里多个含内容的目录各成一本书），它们的源是同一个包：解开一次、记住一次都作用到全部。
// 「同一个包」按 samePack（摘要 + 大小，不看文件名）；解压缓存的键是包的身份（packIdentity），known 的键仍是完整的包指纹。
import type { Book, Source } from '../types/model.ts';
import { packIdentity, samePack } from './match.ts';

export type Known = ReadonlyMap<string, string>;

export const isPackSource = (s: Source): boolean => s.locator?.provider === 'pack';
/** 源有加密条目（source.enc，@derived，导入 / 刷新时写入）。 */
export const isEnc = (s: Source): boolean => isPackSource(s) && (s as Source & { enc?: unknown }).enc === true;
/** 源所在的包（包指纹）。 */
export const packOf = (s: Source): string => s.locator?.fingerprint ?? '';
const sourcesOf = (b: Book): readonly Source[] => (b.virtual ? [] : (b.sources ?? []));
export const encSources = (b: Book): Source[] => sourcesOf(b).filter(isEnc);

/** 书架格子显示锁：有加密的源既没有记住的密码，本次运行也还没解开。 */
export const locked = (b: Book, known: Known): boolean => encSources(b).some((s) => !s.pass && !known.has(packOf(s)));
/** 打开前要先解锁：有加密的源本次运行还没校验过密码（记住的密码也可能已失效）。 */
export const pending = (b: Book, known: Known): boolean => encSources(b).some((s) => !known.has(packOf(s)));

/**
 * 候选密码（逐个试，去重，不含空串），顺序：本次运行解开这个包用的 → 这个源记住的 → 同一个包的其他源记住的 →
 * 本次运行输入过的（新的在前）→ 所有书记住的（用得多的在前，一样多时先出现的在前）。fp：读取时实际的包指纹（包变了时与源上记的不同）。
 */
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

/** 「记住密码」：把密码写进同一个包（samePack(包指纹, fp)）的全部源，返回改动了的书（由调用方保存）。 */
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

/** 有 fp 这个包里的源的书。 */
export const booksOf = (books: Iterable<Book>, fp: string): Book[] =>
  [...books].filter((b) => sourcesOf(b).some((s) => isPackSource(s) && samePack(packOf(s), fp)));

/**
 * 启动清理：解压缓存里（cached 为其中的包：包的身份「摘要:大小」，旧版缓存为完整包指纹，一律按身份比较）属于「有加密条目且没有记住密码」的包。
 * 同一个包有任一源记住了密码即保留；本次运行已解开的（known）保留；对不上书的包不在此列（由缓存上限淘汰）。
 */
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
