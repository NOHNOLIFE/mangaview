import type { BookBase, FolderPage, LoosePage, Page } from '../types/model.ts';
import type { FsDriver, ScanSub } from '../types/provider.ts';
import { fileOf, kindOf, pairSubs } from './model.ts';
import { timed, sameEntry, fsOf } from './handles.ts';
import { live, pbfLive, subLive } from './live.ts';
import { allPages } from './sources.ts';
import { bindPbf, addSubs, subEntries, liveSubs } from './sidecars.ts';

const pathOf = (p: Page): string | undefined => ('path' in p ? p.path : undefined);
// 相对目录完全相同优先，其次末尾几段匹配
export function addLooseSubs(book: Pick<BookBase, 'pages' | 'parked'>, subs: readonly ScanSub[] = []): number {
  let n = 0;
  const media = allPages(book).filter((p) => isMediaName(fileOf(p)));
  for (const e of subs) {
    const pick = (list: Page[]): Page[] => {
      const map = pairSubs(list.map(fileOf), [e.file]);
      return list.filter((p) => map.has(fileOf(p)));
    };
    let hit = pick(media.filter((p) => (pathOf(p) ?? '') === (e.path ?? '')));
    if (!hit.length) hit = pick(media.filter((p) => related(pathOf(p), e.path)));
    for (const p of hit) addSubs(p, [e]);
    if (hit.length) n++;
  }
  return n;
}
// 仅比对句柄和元数据（不读内容），同名异图加序号保留，同一文件重连新句柄/File
const related = (a = '', b = ''): boolean => !a || !b || a === b || a.endsWith('/' + b) || b.endsWith('/' + a);
interface Meta {
  size?: number;
  lastModified?: number;
}
async function meta(p: Page, io?: FsDriver): Promise<Meta> {
  const h = p.handle;
  const f = live.get(p) ?? (h ? await timed(h, () => fsOf(io).getFile(h)).catch(() => null) : null);
  return f ? { size: f.size, lastModified: f.lastModified } : p;
}
// 散图组（title 为 null）在 ScanGroup.pages 里与文件夹页共用联合类型
const asLoose = (p: FolderPage | LoosePage): LoosePage => p as LoosePage;
export async function addLoose(
  book: BookBase,
  pages: ReadonlyArray<FolderPage | LoosePage>,
  subs: readonly ScanSub[] = [],
  io?: FsDriver,
): Promise<Map<string, string>> {
  const byFile = new Map<string, Page[]>(),
    names = new Set<string>(),
    out = new Map<string, string>();
  const index = (p: Page): void => {
    const k = fileOf(p);
    let list = byFile.get(k);
    if (!list) byFile.set(k, (list = []));
    list.push(p);
    names.add(p.name);
  };
  for (const p of allPages(book)) index(p);
  for (const page of pages) {
    const p = asLoose(page),
      old = p.name,
      file = fileOf(p);
    let same: Page | null = null,
      mine: Meta | null = null;
    for (const q of byFile.get(file) ?? []) {
      if (!related(pathOf(q), p.path)) continue;
      if (q.handle && p.handle) {
        if (await sameEntry(q.handle, p.handle, io)) {
          same = q;
          break;
        }
        continue;
      }
      if ((pathOf(q) ?? '') !== (p.path ?? '')) continue;
      mine ??= await meta(p, io);
      const theirs = await meta(q, io);
      if (
        Number.isFinite(mine.lastModified) &&
        mine.lastModified === theirs.lastModified &&
        (mine.size == null || theirs.size == null || mine.size === theirs.size)
      ) {
        same = q;
        break;
      }
    }
    if (same) {
      if (p.handle) (same as LoosePage).handle = p.handle;
      const f = live.get(p);
      if (f) live.set(same, f);
      if (p.pbf?.handle) bindPbf(same, 'handle', p.pbf.handle);
      const pf = pbfLive.get(p);
      if (pf) pbfLive.set(same, pf);
      if (p.subs) addSubs(same, subEntries(p));
      const sl = subLive.get(p);
      if (sl) liveSubs(same, sl.values());
      out.set(old, same.name);
      continue;
    }
    const base = (p.path ? p.path + '/' : '') + file;
    let name = base;
    for (let n = 2; names.has(name); n++) name = base + ' (' + n + ')';
    if (name !== file) p.file = file;
    p.name = name;
    index(p);
    book.pages.push(p);
    out.set(old, name);
  }
  addLooseSubs(book, subs);
  return out;
}
// 无相对目录散图仅匹配根目录，子目录中仅在修改时间一致或整目录唯一同名时匹配；已知大小媒体须大小一致
const isMediaName = (name: string): boolean => {
  const k = kindOf(name);
  return k === 'video' || k === 'audio';
};
export function looseMatch<P extends Page, C extends Page>(pages: readonly P[], cands: readonly C[]): Array<[P, C]> {
  const byFile = new Map<string, C[]>();
  for (const c of cands) {
    const k = fileOf(c);
    let list = byFile.get(k);
    if (!list) byFile.set(k, (list = []));
    list.push(c);
  }
  const fit = (a = '', b = ''): number =>
      a === b ? 3 : !a ? (b.includes('/') ? 0 : 1) : b.endsWith('/' + a) ? 2 : b && a.endsWith('/' + b) ? 1 : 0,
    pairs: Array<{ p: P; c: C; s: number }> = [];
  for (const p of pages) {
    const same = byFile.get(fileOf(p)) ?? [],
      sized = Number.isFinite(p.size) && isMediaName(fileOf(p));
    for (const c of same) {
      if (sized && c.size !== p.size) continue;
      const time = Number.isFinite(p.lastModified) && p.lastModified === c.lastModified,
        s = fit(pathOf(p), pathOf(c)) || (!pathOf(p) && (time || same.length === 1) ? 0.25 : 0);
      if (s) pairs.push({ p, c, s: s * 2 + Number(time) });
    }
  }
  pairs.sort((x, y) => y.s - x.s);
  const usedP = new Set<P>(),
    usedC = new Set<C>(),
    out: Array<[P, C]> = [];
  for (const { p, c } of pairs)
    if (!usedP.has(p) && !usedC.has(c)) {
      usedP.add(p);
      usedC.add(c);
      out.push([p, c]);
    }
  return out;
}
// 仅读元数据（不读内容）补齐候选大小，供 looseMatch 校验
export async function mediaSizes(
  book: Pick<BookBase, 'pages' | 'parked'>,
  group: { pages?: Page[] } | null | undefined,
  io?: FsDriver,
): Promise<void> {
  const want = new Set(
    allPages(book)
      .filter((p) => Number.isFinite(p.size) && isMediaName(fileOf(p)))
      .map(fileOf),
  );
  for (const c of group?.pages ?? [])
    if (c.size == null && want.has(fileOf(c))) {
      const h = c.handle;
      const f = live.get(c) ?? (h ? await timed(h, () => fsOf(io).getFile(h)).catch(() => null) : null);
      if (f) c.size = f.size;
    }
}
