import type {
  Book,
  BookId,
  DirRef,
  FolderBook,
  FolderPage,
  Page,
  PageName,
  ReadingAnchor,
  Source,
  VirtualBook,
} from '../types/model.ts';
import type { ScanGroup } from '../types/provider.ts';
import type { ExportOutcome } from './exportrun.ts';
import type { BookPlan } from './exportplan.ts';
import type { HibFile, HibPath } from './hib.ts';
import { applyHib, pathMap } from './hibapply.ts';
import { folderSource, newBook } from './normalize.ts';
import { allPages, isLoose, isMerged, mergeKeys } from './sources.ts';
import { isVirtual } from './virtual.ts';
import { pageKind } from './model.ts';
import { hibDir } from './scan.ts';

export type PageTable = Map<PageName, PageName | null>;

export type RepointCheck = 'ok' | 'loose' | 'partial';
export function repointCheck(o: ExportOutcome): RepointCheck | null {
  if (!o.ok || !o.folder || !o.plan || !o.hib) return null;
  if (isLoose(o.book)) return 'loose';
  return o.skipped ? 'partial' : 'ok';
}

export interface RepointRoot {
  at: 'folder' | 'pack';
  root: string;
  title: string;
  dir?: DirRef;
  parent?: DirRef;
}

export function volumeKeys(
  groups: readonly ScanGroup[],
  root: Pick<RepointRoot, 'at' | 'root'>,
): Array<{ group: ScanGroup; key: string }> {
  const seen = new Set<string>();
  return mergeKeys(groups).map(({ group, key }) => {
    const base = hibDir(group, root) || key;
    let k = base;
    for (let n = 2; seen.has(k); n++) k = base + ' (' + n + ')';
    seen.add(k);
    return { group, key: k };
  });
}

export function pageTable(
  names: Iterable<PageName>,
  pathOf: (page: PageName) => HibPath | null,
  pageOf: (file: HibPath) => PageName | null,
): PageTable {
  const out: PageTable = new Map();
  for (const n of names) {
    const file = pathOf(n);
    out.set(n, file == null ? null : pageOf(file));
  }
  return out;
}

export interface Rebuilt {
  book: Book;
  table: PageTable;
  pos: ReadingAnchor | null;
}
// 库的全局字段不在随书存档里，沿用原记录
const KEEP = ['schemaVersion', 'added', 'updatedAt', 'place', 'rank', 'hibSync', 'coverRatio'] as const;

export function rebuildRecord(
  old: Book,
  groups: readonly ScanGroup[],
  root: RepointRoot,
  plan: Pick<BookPlan, 'pathOf'>,
  hib: HibFile,
): Rebuilt {
  if (!groups.length) throw new RangeError('no groups');
  const single = groups.length === 1 && !hibDir(groups[0], root);
  let book: FolderBook;
  if (single) {
    const g = groups[0];
    book = newBook({
      id: old.id,
      title: g.title ?? root.title,
      ...(g.path && { path: g.path }),
      sources: [folderSource(g)],
      pages: g.pages as FolderPage[],
    }) as FolderBook;
  } else {
    const order = volumeKeys(groups, root),
      pages = order.flatMap(({ group, key }) =>
        group.pages.map((p) => {
          const fp = p as FolderPage;
          fp.src = key;
          fp.name = key + '/' + fp.name;
          return fp;
        }),
      );
    book = newBook({
      id: old.id,
      title: root.title,
      ...(root.root && { path: root.root }),
      ...(root.dir && { roots: [root.dir] }),
      sources: order.map(({ group, key }) => folderSource(group, key)) as [Source, ...Source[]],
      pages,
    }) as FolderBook;
  }
  if (root.parent) for (const s of book.sources) s.parent = root.parent;
  const at = book as unknown as Record<string, unknown>,
    was = old as unknown as Record<string, unknown>;
  for (const k of KEEP) if (was[k] !== undefined) at[k] = was[k];
  const paths = pathMap(book, (s) => hibDir(s, root)),
    pageOf = (f: HibPath): PageName | null => paths.get(f) ?? null,
    table = pageTable(
      allPages(old).map((p) => p.name),
      plan.pathOf,
      pageOf,
    );
  // 同一文件，沿用原尺寸免重测
  const fresh = new Map(book.pages.map((p) => [p.name, p]));
  for (const p of allPages(old)) {
    const q = fresh.get(table.get(p.name) ?? '');
    if (!q) continue;
    if (p.w != null) q.w = p.w;
    if (p.h != null) q.h = p.h;
  }
  if (old.fp) {
    const pic = old.fp.pic != null ? table.get(old.fp.pic) : undefined;
    if (old.fp.pic == null || pic != null) book.fp = { ...old.fp, ...(pic != null && { pic }) };
  }
  const pos = applyHib(book, hib, { pageOf, keepCover: true });
  // 非书签取帧的自定义封面仍在原键下（id 不变），存档未带图时沿用
  if (!book.customCover && old.customCover && old.customCover.bm == null) book.customCover = { ...old.customCover };
  if (isVirtual(old) && book.sort == null) book.sort = 'nameAsc';
  return { book, table, pos };
}

export function remapAnchor(at: ReadingAnchor | null | undefined, table: PageTable): ReadingAnchor | null {
  const name = at ? table.get(at.name) : null;
  return at && name != null ? { name, f: at.f } : null;
}

// 换算不了的引用保留原样（后续按现有规则进 parked，不删除）
export function remapRefs(list: readonly VirtualBook[], id: BookId, table: PageTable): VirtualBook[] {
  const out: VirtualBook[] = [];
  for (const v of list) {
    let hit = false;
    for (const p of [...v.pages, ...(v.parked ?? [])]) {
      if (p.ref.book !== id) continue;
      const name = table.get(p.ref.page);
      if (name == null || name === p.ref.page) continue;
      p.ref = { book: id, page: name };
      hit = true;
    }
    if (hit) out.push(v);
  }
  return out;
}

// move：原键属于本书时改键并删原键；引用原书整段视频时仅复制，不动原书
export function frameMoves(
  old: Book,
  table: PageTable,
  keyOf: (book: Book, page: Page) => string,
): Array<{ from: string; to: string; move: boolean }> {
  const out: Array<{ from: string; to: string; move: boolean }> = [];
  for (const p of allPages(old)) {
    if (pageKind(p) !== 'video') continue;
    const name = table.get(p.name);
    if (name == null) continue;
    const from = keyOf(old, p),
      to = old.id + ':vt:' + name;
    if (from !== to) out.push({ from, to, move: from.startsWith(old.id + ':') });
  }
  return out;
}

export function placesOf(book: Book): string[] {
  if (isVirtual(book) || isLoose(book)) return [];
  const out = new Set<string>(),
    merged = isMerged(book);
  for (const s of book.sources) {
    if (s.locator?.provider === 'pack') out.add(s.file?.[0]?.name ?? s.title ?? '');
    else out.add(merged && book.path ? book.path : (s.path ?? s.title ?? ''));
  }
  out.delete('');
  return [...out];
}
