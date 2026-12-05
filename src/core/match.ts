// 过期书与候选文件夹匹配（浏览器无绝对路径，以「文件夹名 + 封面首图前 64KB 摘要」为主）。
import type { BookFingerprint } from '../types/model.ts';
import { natural, kindOf } from './model.ts';
export const norm = (s: string | null | undefined): string =>
  (s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
// 固定取自然序首张，与当前排序（包括乱序）无关，保证换机可重匹配
export const HEAD_BYTES = 65536;
export async function digestHead(head: ArrayBuffer, size: number): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', head);
  return [...new Uint8Array(buf).slice(0, 12)].map((x) => x.toString(16).padStart(2, '0')).join('') + ':' + size;
}
export async function digest(file: Blob): Promise<string> {
  return digestHead(await file.slice(0, HEAD_BYTES).arrayBuffer(), file.size);
}
// 放 core 供 keyring 等复用（core 不依赖 pack/）
export const packIdentity = (fp: string): string => /^[^:]*:\d+(?=:|$)/.exec(fp)?.[0] ?? fp;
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
// 媒体不做全文件哈希，仅按「文件名 + 精确大小」比较；无已知大小可比时返回 null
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
// level 2 自动恢复、1 需确认、0 不匹配；缺封面摘要时需文件名与媒体大小同时对上才自动恢复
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
// 单文件夹书独占候选文件夹；合并作品允许不同书共享同一卷，但每本至多用一次
export interface AssignPair {
  level: number;
  score: number;
  source?: unknown;
  book: unknown;
  cand: unknown;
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
// 按标签名称散列固定色相，保证跨处配色一致
export function hue(tag: string): number {
  let h = 0;
  for (const ch of norm(tag)) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return h % 360;
}
