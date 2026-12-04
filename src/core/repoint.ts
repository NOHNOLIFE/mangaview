// 导出后启用新文件包的纯逻辑（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §8、§8.1）：能否启用（repointCheck）、
// 由导出的位置扫描得到的组建出同 id 的新书目（rebuildRecord：页表来自扫描，书自己的字段由写出的存档 outcome.hib 经 core/hibapply.ts applyHib 套上，
// 库的全局字段沿用原记录）、页名换算表（旧页名 → 计划的相对路径 → 新页名）与对各处引用的换算（别的虚拟书的 page.ref、阅读位置、视频的图的键），
// 以及结果里列出的原位置（placesOf）。流程（扫描、写入、播放列表、多窗口）在 shelf/repoint.ts。不碰 DOM、不读盘。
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

/** 页名换算表：旧页名 → 新书目里的页名；新文件包里对不上的为 null。 */
export type PageTable = Map<PageName, PageName | null>;

/**
 * 一本书的导出结果能否启用新文件包：'ok' 可以；'loose' 散图图集（全局的，照常导出、保持原样）；'partial' 有跳过的页（找不到的文件、引用失效的页）。
 * 导出没有成功（失败、取消）为 null：不启用，也不另列。
 */
export type RepointCheck = 'ok' | 'loose' | 'partial';
export function repointCheck(o: ExportOutcome): RepointCheck | null {
  if (!o.ok || !o.folder || !o.plan || !o.hib) return null;
  if (isLoose(o.book)) return 'loose';
  return o.skipped ? 'partial' : 'ok';
}

/** 新书根：扫描的是什么、页的目录怎样换成相对书根的路径（core/scan.ts hibDir）。 */
export interface RepointRoot {
  /** 'folder'：扫描的是导出的书文件夹；'pack'：扫描的是写出的包。 */
  at: 'folder' | 'pack';
  /** 书根相对扫描根的路径：文件夹为书文件夹名；包为包里组路径的第一段（core/scan.ts ScanHib.root 的同一规则）。 */
  root: string;
  /** 成为合并作品时的书名（文件夹名，或包名去掉扩展名）。 */
  title: string;
  /** 文件夹形式：书文件夹的句柄（合并作品的 roots）。 */
  dir?: DirRef;
  /** 压缩包形式：包所在文件夹的句柄（Source.parent）。 */
  parent?: DirRef;
}

/** 各卷的 key：目录相对书根的路径（书根上直接的内容沿用 mergeKeys 的 key），重名加序号（同 shelf/import.ts 读回随书存档的规则）。 */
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

/** 页名换算表：旧页名 → pathOf（导出后的相对路径）→ pageOf（新书目里的页名）。 */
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

/** 新书目（同 id）、页名换算表与存档里的阅读位置。 */
export interface Rebuilt {
  book: Book;
  table: PageTable;
  pos: ReadingAnchor | null;
}
// 库的全局字段（不在存档里，§8「同一条书目记录」）：沿用原记录。
const KEEP = ['schemaVersion', 'added', 'updatedAt', 'place', 'rank', 'hibSync', 'coverRatio'] as const;

/**
 * 由扫描导出的位置得到的组建出同 id 的新书目（groups 为 core/scan.ts scan / handleGroups 的结果，至少一组）：
 * 只有一组且在书根上 → 单文件夹书 / 压缩包书；否则 → 以书根为根的合并作品（各卷 key 见 volumeKeys）。压缩包形式的源记下 parent。
 * 书自己的字段由 hib 套上（applyHib，切片换算过的时间已在其中）；原来是虚拟书、存档里没有排序设置的按文件名排序（序号前缀即原来的顺序）。
 * 页的尺寸（w / h）按换算表从原页抄过来（省得重新测量）；默认封面取自哪页（fp.pic）随之换算，换不了的去掉封面指纹。
 */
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
  // 页的尺寸：同一个文件，不必重新测量。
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
  // 直接取画面的自定义封面（不来自书签）：图仍在原键下（id 不变），存档没带图时照旧沿用。
  if (!book.customCover && old.customCover && old.customCover.bm == null) book.customCover = { ...old.customCover };
  if (isVirtual(old) && book.sort == null) book.sort = 'nameAsc';
  return { book, table, pos };
}

/** 阅读位置换成新页名（没有或对不上为 null）。 */
export function remapAnchor(at: ReadingAnchor | null | undefined, table: PageTable): ReadingAnchor | null {
  const name = at ? table.get(at.name) : null;
  return at && name != null ? { name, f: at.f } : null;
}

/**
 * 别的虚拟书里引用这本书的页（含 parked）：page.ref 换成新页名；换算不了的不动（之后按现有规则进 parked，不删引用）。返回有改动的虚拟书。
 */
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

/**
 * 视频的图（:vt:）的新键：from 为原来的键（keyOf，即 core/hib.ts vtKey，须在换上新记录之前算），to 为新书目里的键。
 * move：原键属于这本书自己（改键，原键删掉）；否则是虚拟书里整个文件的视频用的原书的键（复制一份，原书的不动）。
 */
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

/**
 * 启用之前这本书的文件所在（结果里列出，供用户自行清理）：文件夹为相对所选根目录的路径（合并作品有书的路径时只列它），压缩包为包文件名；
 * 虚拟书没有自己的文件，为空。
 */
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
