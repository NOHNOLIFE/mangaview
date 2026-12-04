// 导出书籍的计划（纯逻辑，提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §2、§4、§5 方案 A、§11）：
// 每本书要写哪些文件、各写到书根下的哪个相对路径（'/' 分隔），以及给 core/hib.ts buildHib 的 pathOf / subOf。
// - 文件夹书 / 压缩包书（单个源）：保持原文件名；合并作品：每个源一个子文件夹，名取源的 title（经 fixName 改写、同级重名加「 (2)」），key 为 '' 的源在根上；
// - 虚拟书：「0001 原文件名」（位数按页数，至少 4 位），在任何软件里按文件名排序都是原次序；带时间范围的媒体每段一个文件（执行时无损剪切成只含范围的片段，
//   剪不了的整文件复制、范围记进存档，见 exportrun.ts），同一个文件切成几段就各写一份；大小按整文件估计；
// - 散图图集：保留页上的相对目录前缀，同一路径重名（不分大小写）的加「 (2)」。
// - 复制页（图片、视频、音频）与配对的字幕：字幕随页改名时保留页名之后的部分（语言后缀），仍按 core/model.ts pairSubs 的规则配上；几页共用的字幕只写一份。
//   .pbf 不导出；暂时找不到的页（parked）与虚拟书里引用失效的页跳过、计数。
// 另有对话框第一步的提醒依据（notesOf：加密、包超过 4GB、大的媒体、带时间范围的虚拟书）与按字节的大小估计。不碰 DOM、不读盘。
import type { Book, Page, PageName } from '../types/model.ts';
import type { NameRules } from './filename.ts';
import { fixName, uniqueName } from './filename.ts';
import { fileOf, isAvPage, pageList, shownName, stem } from './model.ts';
import { isLoose, isMerged, keyOf } from './sources.ts';
import { subsOf } from './sidecars.ts';
import { isVirtual, origin } from './virtual.ts';

/** 导出形式：文件夹，或只存储（不压缩）的压缩包（'cbz' 是沿用的偏好值，写出的包是 .zip，见 PACK_EXT）。 */
export type ExportForm = 'folder' | 'cbz';
/** 导出的压缩包的扩展名（Windows 能直接打开；读入仍认 .cbz）。 */
export const PACK_EXT = '.zip';
/** FAT32 的单文件上限（4GB - 1）：包超过它时提醒。 */
export const FAT32_MAX = 4 * 1024 ** 3 - 1;
/** 「大的媒体」：选压缩包时提醒其他软件解压要同样大的额外空间。 */
export const BIG_MEDIA = 1024 ** 3;
/** 页记录里没有大小时（多为图片）按这个估计，写出时换成实际大小。 */
export const GUESS_SIZE = 2 * 1024 ** 2;

export interface ExportEntry {
  /** 相对书根的路径（'/' 分隔）。 */
  path: string;
  /** 所在的页（虚拟书里是虚拟页，读文件经 ResourceResolver 转到原页）。 */
  page: Page;
  /** 这一条是页配对的字幕（原文件名），不是页本身。 */
  sub?: string;
  /** 页记录里的字节数；不知道为 null（字幕一律 null）。 */
  size: number | null;
}
export interface BookPlan {
  entries: ExportEntry[];
  /** 页名 → 导出后相对书根的路径；没导出的页为 null（buildHib 丢弃引用它的条目）。 */
  pathOf(page: PageName): string | null;
  /** 页配对的字幕导出后的文件名；页没导出为 null。 */
  subOf(page: PageName, sub: string): string | null;
  /** 跳过的页数：暂时找不到的（parked）与虚拟书里引用失效的。 */
  skipped: number;
}
export interface PlanOptions {
  rules: NameRules;
  /** 页还能不能读（缺省：虚拟页的原页还在，即 core/virtual.ts origin 不为 null；其余为 true）。 */
  alive?(page: Page): boolean;
  /** 页配对的字幕文件名（缺省 core/sidecars.ts subsOf，虚拟页沿用原页的）。 */
  subs?(page: Page): string[];
}

const lower = (s: string): string => s.toLowerCase();
const join = (dir: string, name: string): string => (dir ? dir + '/' + name : name);
const splitPath = (path: string): [dir: string, name: string] => {
  const i = path.lastIndexOf('/');
  return i < 0 ? ['', path] : [path.slice(0, i), path.slice(i + 1)];
};
const extOf = (name: string): string => name.slice(stem(name).length);

/** 字幕跟着页改名：以页的主文件名加「.」开头的（片名.zh.srt）换成新的主文件名（0001 片名.zh.srt），其余原样。 */
export function renameSub(sub: string, oldPage: string, newPage: string): string {
  const s = stem(oldPage);
  return lower(sub).startsWith(lower(s) + '.') ? stem(newPage) + sub.slice(s.length) : sub;
}

/** 虚拟书的序号前缀：位数按页数，至少 4 位。 */
export const seqName = (i: number, count: number, file: string): string =>
  String(i + 1).padStart(Math.max(4, String(count).length), '0') + ' ' + file;

/** 一本书的导出计划。 */
export function planBook(book: Book, opts: PlanOptions): BookPlan {
  const alive = opts.alive ?? ((p: Page) => !p.ref || origin(p) != null),
    subsFor = opts.subs ?? subsOf;
  const all = pageList(book),
    pages = all.filter((p) => alive(p)),
    skipped = all.length - pages.length + (book.parked?.length ?? 0);
  const taken = new Set<string>(), // 已用的路径（不分大小写）
    paths = new Map<PageName, string>(),
    subNames = new Map<PageName, Map<string, string>>(),
    entries: ExportEntry[] = [];
  // 合并作品：源 key → 子文件夹名（同级不分大小写去重）。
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
  // 字幕排在全部页之后：页的路径先占好，字幕与页重名时让给页。
  for (const p of pages) {
    const path = paths.get(p.name)!,
      [dir, name] = splitPath(path),
      map = new Map<string, string>();
    for (const sub of subsFor(p)) {
      const next = renameSub(sub, fileOf(p), name),
        at = join(dir, next);
      map.set(sub, next);
      if (taken.has(lower(at))) continue; // 几页共用的字幕已写过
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

/** 计划的估计大小（字节）：页记录里没有大小的按 GUESS_SIZE，字幕不计。 */
export const planSize = (plan: BookPlan): number =>
  plan.entries.reduce((n, e) => n + (e.sub != null ? 0 : (e.size ?? GUESS_SIZE)), 0);

/** 书的页实际来自哪些书：虚拟书为它引用的原书（去重），其余为它自己。解锁加密包、判断加密用。 */
export function originBooks(book: Book): Book[] {
  if (!isVirtual(book)) return [book];
  const out = new Map<string, Book>();
  for (const p of book.pages) {
    const o = origin(p);
    if (o) out.set(o.book.id, o.book);
  }
  return [...out.values()];
}

/** 对话框第一步按书列出的提醒依据。 */
export interface BookNotes {
  /** 页来自加密的压缩包：导出的副本没有密码保护。 */
  encrypted: boolean;
  /** 选压缩包时包会超过 4GB（估计）。 */
  over4g: boolean;
  /** 含大的媒体文件（选压缩包时提醒解压要额外空间）。 */
  bigMedia: boolean;
  /** 虚拟书里有带时间范围的媒体（无损剪切；格式不支持等剪不了的整文件复制）。 */
  ranged: boolean;
  /** 跳过的页数。 */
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

/** 字节数的简短写法（进度用）：KB / MB / GB，一位小数。 */
export function sizeText(n: number): string {
  if (n < 1024 ** 2) return Math.max(n > 0 ? 1 : 0, Math.round(n / 1024)) + ' KB';
  if (n < 1024 ** 3) return (n / 1024 ** 2).toFixed(1) + ' MB';
  return (n / 1024 ** 3).toFixed(1) + ' GB';
}
