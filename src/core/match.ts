// 过期书与候选文件夹的匹配（含封面摘要 digest）。浏览器拿不到磁盘绝对路径，文件夹又常以 001.jpg 这类通用文件名编号，
// 所以以“文件夹名 + 封面（首张图）内容摘要”为主要依据，文件名重合度只在缺少封面摘要时辅助判断。
import type { BookFingerprint } from '../types/model.ts';
import { natural, kindOf } from './model.ts';
export const norm = (s: string | null | undefined): string =>
  (s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
// 封面固定取文件名自然顺序的第一张，与当前排序（包括乱序）无关，保证换机后仍能对上。
// 封面摘要：首张图前 64KB 的 SHA-256 加文件大小，只读一小段，不读整张大图。
/** 指纹读文件开头的字节数。 */
export const HEAD_BYTES = 65536;
/** 头部的 SHA-256（前 12 字节）+ 文件大小：head 为文件开头至多 HEAD_BYTES 字节，size 为整份文件的大小。 */
export async function digestHead(head: ArrayBuffer, size: number): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', head);
  return [...new Uint8Array(buf).slice(0, 12)].map((x) => x.toString(16).padStart(2, '0')).join('') + ':' + size;
}
export async function digest(file: Blob): Promise<string> {
  return digestHead(await file.slice(0, HEAD_BYTES).arrayBuffer(), file.size);
}
// 包指纹（pack/fingerprint.ts：`${摘要}:${大小}:${名称}`）的身份部分「摘要:大小」，即 digest 的结果；不是这个格式的原样返回。
// 放在 core 是为了 core/keyring.ts 也能用（core 不引用 pack/）；pack/fingerprint.ts 原样导出，其余模块经它用。
export const packIdentity = (fp: string): string => /^[^:]*:\d+(?=:|$)/.exec(fp)?.[0] ?? fp;
/** 是不是同一个包：只比「摘要 + 大小」，不看文件名（改了名的包仍是同一个）；任一方为空不算。 */
export const samePack = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && packIdentity(a) === packIdentity(b);
export const coverName = (names: readonly string[]): string | null =>
  names.reduce<string | null>((a, b) => (a == null || natural(b, a) < 0 ? b : a), null);
export function overlap<T>(a: Iterable<T>, b: Iterable<T>): number {
  const A = new Set(a);
  let n = 0;
  for (const x of new Set(b)) if (A.has(x)) n++;
  return n / Math.max(1, A.size + new Set(b).size - n);
}
// 媒体文件（视频、音频）不做全文件哈希，按「文件名 + 精确大小」比较：pages 为记录里的页（{name,size}，大小由后台读取元数据记下），
// sizes 为候选文件夹里媒体文件的 Map(文件名 → 大小)。只比较记录里已知大小的媒体文件，同名不同大小不算重合；没有可比较的为 null。
export const isMedia = (name: string): boolean => {
  const k = kindOf(name);
  return k === 'video' || k === 'audio';
};
export interface SizedPage {
  name: string;
  size?: number;
}
export function mediaOverlap(
  pages: readonly SizedPage[] | null | undefined,
  sizes: ReadonlyMap<string, number> | null | undefined,
): number | null {
  if (!sizes?.size) return null;
  const mine = (pages || []).filter((p) => Number.isFinite(p?.size) && isMedia(p.name));
  if (!mine.length) return null;
  let n = 0;
  for (const p of mine) if (sizes.get(p.name) === p.size) n++;
  return n / Math.max(1, mine.length + sizes.size - n);
}
// level 2：可自动恢复；1：需要用户确认；0：不匹配。cand：{title,names,hash?,sizes?}
// 含媒体的书：文件夹改名或首个文件对不上时，媒体的「文件名 + 大小」重合度较高（≥ 0.6，首个文件本身可能就是变了的那个）也列出来由用户确认；
// 名称相同、没有封面摘要可比时，文件名重合之外还要求媒体的大小对得上（同名不同大小不自动匹配）。
export interface GradeBook {
  title: string | null;
  fp?: BookFingerprint;
  pages: readonly SizedPage[];
}
export interface GradeCand {
  title: string | null;
  names: readonly string[];
  hash?: string | null;
  sizes?: ReadonlyMap<string, number>;
}
export interface Grade {
  level: 0 | 1 | 2;
  same: boolean;
  cover: boolean | null;
  files: number;
  media: number | null;
  score: number;
}
export function grade(book: GradeBook, cand: GradeCand): Grade {
  const same = norm(book.title) === norm(cand.title),
    mine = book.fp?.cover?.hash;
  const cover: boolean | null = mine && cand.hash ? mine === cand.hash : null;
  const files =
    same && cover === null
      ? overlap(
          book.pages.map((p) => p.name),
          cand.names,
        )
      : 0;
  const media = mediaOverlap(book.pages, cand.sizes);
  const level =
    same && (cover || (files >= 0.9 && (media ?? 1) >= 0.9)) ? 2 : cover || same || (media ?? 0) >= 0.6 ? 1 : 0;
  return {
    level,
    same,
    cover,
    files,
    media,
    score: level * 10 + (cover ? 4 : 0) + (same ? 2 : 0) + files + (media ?? 0) * 2,
  };
}
// 分配：按匹配强度从高到低，每个待恢复的源（p.source，旧调用为整本书）最多用一次。
// 一个文件夹只能作为一本单文件夹书的源，但可以同时是任意多本合并作品（p.merged）中的一卷，每本最多一卷。
export interface AssignPair {
  level: number;
  score: number;
  /** 待恢复的源；旧调用为整本书（省略时用 book）。 */
  source?: unknown;
  book: unknown;
  cand: unknown;
  /** 合并作品的一卷。 */
  merged?: boolean;
}
export function assign<T extends AssignPair>(pairs: Iterable<T>): T[] {
  const slots = new Set<unknown>(),
    singles = new Set<unknown>(),
    used = new Map<unknown, Set<unknown>>(),
    out: T[] = [];
  for (const p of [...pairs].sort((x, y) => y.score - x.score)) {
    const slot = p.source ?? p.book;
    if (!p.level || slots.has(slot)) continue;
    if (p.merged) {
      const mine = used.get(p.book) ?? new Set();
      if (mine.has(p.cand)) continue;
      used.set(p.book, mine.add(p.cand));
    } else {
      if (singles.has(p.cand)) continue;
      singles.add(p.cand);
    }
    slots.add(slot);
    out.push(p);
  }
  return out;
}
// 标签配色：按名称散列出固定色相，同名标签在任何地方颜色一致。
export function hue(tag: string): number {
  let h = 0;
  for (const ch of norm(tag)) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return h % 360;
}
