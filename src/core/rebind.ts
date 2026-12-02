// 记录与文件夹内容对上：按最新文件列表更新页表（applyNames），重新关联文件夹时把句柄与本次会话的 File 绑回各页（reconnect）。
import type { Book, BookBase, DirRef, FolderPage, LoosePage, Page, PageName, Source } from '../types/model.ts';
import type { DirContent, ScanSub } from '../types/provider.ts';
import { fileOf, natural, pairPbf, pairSubs } from './model.ts';
import { allPages, keyOf, makePage } from './sources.ts';
import { pairSource, pairSubsSource, bindPbf, addSubs, subEntries } from './sidecars.ts';
import { live, pbfLive, subLive } from './live.ts';
import { looseMatch, addLooseSubs } from './loose.ts';

export interface ApplyNamesResult {
  added: number;
  removed: number;
  subs: boolean;
}
export type LooseSubEntry = ScanSub;
export interface ReconnectGroup {
  dir?: DirRef;
  pages: Page[];
  subs?: LooseSubEntry[];
}

// 按某个源的最新文件列表更新页表：保留仍存在的页（尺寸等），追加新图，去掉已不存在的图。
// names：listDir 的结果（DirContent：内容文件名 + .pbf 与字幕文件名）或只有内容文件名的数组。
// reset：重新关联文件夹时清掉旧的修改时间，按需重新读取。pbf：目录里的 .pbf 文件名（省略时用 DirContent 带着的），给出时重新配对；
// 字幕文件名（DirContent.subs）同样重新配对，返回值的 subs 表示页上的字幕有没有变化（增删字幕不改变页表，调用方据此保存）。
export function applyNames(
  book: Book,
  s: Source,
  listing: string[] | DirContent,
  reset = false,
  pbfFiles?: string[],
): ApplyNamesResult {
  const names: string[] = Array.isArray(listing) ? listing : listing.names,
    pbf: string[] | undefined = pbfFiles ?? (Array.isArray(listing) ? undefined : listing.pbf),
    subFiles: string[] | undefined = Array.isArray(listing) ? undefined : listing.subs;
  const now = new Set(names),
    old = new Set<string>(),
    total: number = allPages(book).length;
  const keep = (p: Page): boolean => {
    if (keyOf(p) !== s.key) return true;
    const f: string = fileOf(p);
    if (!now.has(f) || old.has(f)) return false;
    old.add(f);
    if (reset) delete p.lastModified;
    return true;
  };
  (book as BookBase).pages = (book as BookBase).pages.filter(keep);
  if (book.parked) (book as BookBase).parked = (book.parked as Page[]).filter(keep);
  const fresh: FolderPage[] = [...now]
    .filter((n) => !old.has(n))
    .sort(natural)
    .map((n) => makePage(s.key, n));
  (book as BookBase).pages.push(...fresh);
  if (pbf) pairSource(book, s, pairPbf(names, pbf));
  const subs: boolean = !!subFiles && pairSubsSource(book, s, pairSubs(names, subFiles));
  return { added: fresh.length, removed: total + fresh.length - allPages(book).length, subs };
}
// s：要重新绑定的源（散图图集为 undefined，按 looseMatch 匹配）。
export function reconnect(book: Book, group: ReconnectGroup, s: Source | undefined = book.sources?.[0]): number {
  // 只重绑定同名条目，不用选错的目录覆盖原来的历史或随机顺序。
  const byName = new Map<PageName, Page>(group.pages.map((p): [PageName, Page] => [p.name, p]));
  const pairs: [Page, Page][] = s
    ? (allPages(book) as Page[])
        .filter((p) => keyOf(p) === s.key)
        .map((p): [Page, Page | undefined] => [p, byName.get(fileOf(p))])
        .filter((x): x is [Page, Page] => !!x[1])
    : (looseMatch(allPages(book), group.pages) as [Page, Page][]);
  for (const [p, fresh] of pairs) {
    const file = live.get(fresh);
    if (file) live.set(p, file);
    else live.delete(p);
    if (fresh.handle) (p as LoosePage).handle = fresh.handle;
    else delete p.handle;
    const pbf = pbfLive.get(fresh);
    if (pbf) pbfLive.set(p, pbf);
    if (fresh.pbf?.handle) bindPbf(p, 'handle', fresh.pbf.handle);
    const subs = subLive.get(fresh);
    if (subs) subLive.set(p, subs);
    if (!s && fresh.subs) addSubs(p, subEntries(fresh)); // 散图：接回字幕的句柄
    p.lastModified = fresh.lastModified;
  }
  if (!s) addLooseSubs(book, group.subs);
  if (pairs.length && group.dir && s) {
    s.dir = group.dir;
    delete s.missing;
  }
  return pairs.length;
}
