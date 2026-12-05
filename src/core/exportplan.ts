// 导出书籍路径规划（不碰 DOM、不读盘）；.pbf 不导出，parked 与失效虚拟页跳过。
import type { Book, Page, PageName } from '../types/model.ts';
import type { NameRules } from './filename.ts';
import { fixName, uniqueName } from './filename.ts';
import { fileOf, isAvPage, pageList, shownName, stem } from './model.ts';
import { isLoose, isMerged, keyOf } from './sources.ts';
import { subsOf } from './sidecars.ts';
import { isVirtual, origin } from './virtual.ts';

/** 'cbz' 为沿用偏好值，实际均写出只存储 .zip。 */
export type ExportForm = 'folder' | 'cbz';
/** 选用 Windows 可直接打开的扩展名（读入仍认 .cbz）。 */
export const PACK_EXT = '.zip';
/** FAT32 单文件上限（4GB - 1）。 */
export const FAT32_MAX = 4 * 1024 ** 3 - 1;
export const BIG_MEDIA = 1024 ** 3;
/** 页未测得 size 时的估计值，写入时按实际字节修正。 */
export const GUESS_SIZE = 2 * 1024 ** 2;

export interface ExportEntry {
  path: string;
  page: Page;
  sub?: string;
  size: number | null;
}
export interface BookPlan {
  entries: ExportEntry[];
  pathOf(page: PageName): string | null;
  subOf(page: PageName, sub: string): string | null;
  skipped: number;
}
export interface PlanOptions {
  rules: NameRules;
  alive?(page: Page): boolean;
  subs?(page: Page): string[];
}

const lower = (s: string): string => s.toLowerCase();
const join = (dir: string, name: string): string => (dir ? dir + '/' + name : name);
const splitPath = (path: string): [dir: string, name: string] => {
  const i = path.lastIndexOf('/');
  return i < 0 ? ['', path] : [path.slice(0, i), path.slice(i + 1)];
};
const extOf = (name: string): string => name.slice(stem(name).length);

/** 保留原页名之后的语言后缀（如 片名.zh.srt → 0001 片名.zh.srt）以继续满足 pairSubs 配对。 */
export function renameSub(sub: string, oldPage: string, newPage: string): string {
  const s = stem(oldPage);
  return lower(sub).startsWith(lower(s) + '.') ? stem(newPage) + sub.slice(s.length) : sub;
}

/** 至少 4 位零填充，保证外部软件按文件名排序与虚拟书页序一致。 */
export const seqName = (i: number, count: number, file: string): string =>
  String(i + 1).padStart(Math.max(4, String(count).length), '0') + ' ' + file;

export function planBook(book: Book, opts: PlanOptions): BookPlan {
  const alive = opts.alive ?? ((p: Page) => !p.ref || origin(p) != null),
    subsFor = opts.subs ?? subsOf;
  const all = pageList(book),
    pages = all.filter((p) => alive(p)),
    skipped = all.length - pages.length + (book.parked?.length ?? 0);
  const taken = new Set<string>(),
    paths = new Map<PageName, string>(),
    subNames = new Map<PageName, Map<string, string>>(),
    entries: ExportEntry[] = [];
  const dirs = new Map<string, string>();
  if (!isVirtual(book) && !isLoose(book) && isMerged(book)) {
    const used = new Set<string>();
    for (const s of book.sources) {
      if (!s.key) {
        dirs.set('', '');
        continue;
      }
      const base = fixName(s.title ?? s.key.split('/').pop() ?? s.key, opts.rules).name,
        name = uniqueName(base, (n) => used.has(lower(n)));
      used.add(lower(name));
      dirs.set(s.key, name);
    }
  }
  const pathFor = (p: Page, i: number): string => {
    if (isVirtual(book)) return seqName(i, pages.length, fileOf(p));
    if (isLoose(book)) {
      const [dir, name] = splitPath(shownName(p));
      return join(
        dir,
        uniqueName(stem(name), (n) => taken.has(lower(join(dir, n))), extOf(name)),
      );
    }
    const dir = dirs.get(keyOf(p)) ?? '';
    return join(dir, fileOf(p));
  };
  pages.forEach((p, i) => {
    const path = pathFor(p, i);
    taken.add(lower(path));
    paths.set(p.name, path);
    entries.push({ path, page: p, size: p.size ?? null });
  });
  // 页路径先占位，确保字幕与页重名时让给页
  for (const p of pages) {
    const path = paths.get(p.name)!,
      [dir, name] = splitPath(path),
      map = new Map<string, string>();
    for (const sub of subsFor(p)) {
      const next = renameSub(sub, fileOf(p), name),
        at = join(dir, next);
      map.set(sub, next);
      if (taken.has(lower(at))) continue; // 多页共用同一字幕时只写一份
      taken.add(lower(at));
      entries.push({ path: at, page: p, sub, size: null });
    }
    if (map.size) subNames.set(p.name, map);
  }
  return {
    entries,
    skipped,
    pathOf: (page) => paths.get(page) ?? null,
    subOf: (page, sub) => (paths.has(page) ? (subNames.get(page)?.get(sub) ?? sub) : null),
  };
}

export const planSize = (plan: BookPlan): number =>
  plan.entries.reduce((n, e) => n + (e.sub != null ? 0 : (e.size ?? GUESS_SIZE)), 0);

export function originBooks(book: Book): Book[] {
  if (!isVirtual(book)) return [book];
  const out = new Map<string, Book>();
  for (const p of book.pages) {
    const o = origin(p);
    if (o) out.set(o.book.id, o.book);
  }
  return [...out.values()];
}

export interface BookNotes {
  encrypted: boolean;
  over4g: boolean;
  bigMedia: boolean;
  ranged: boolean;
  skipped: number;
}
export function notesOf(book: Book, plan: BookPlan): BookNotes {
  return {
    encrypted: originBooks(book).some((b) => b.sources.some((s) => s.enc)),
    over4g: planSize(plan) > FAT32_MAX,
    bigMedia: plan.entries.some((e) => e.sub == null && (e.size ?? 0) >= BIG_MEDIA && isAvPage(e.page)),
    ranged: isVirtual(book) && book.pages.some((p) => p.a != null || p.b != null),
    skipped: plan.skipped,
  };
}

export function sizeText(n: number): string {
  if (n < 1024 ** 2) return Math.max(n > 0 ? 1 : 0, Math.round(n / 1024)) + ' KB';
  if (n < 1024 ** 3) return (n / 1024 ** 2).toFixed(1) + ' MB';
  return (n / 1024 ** 3).toFixed(1) + ' GB';
}
