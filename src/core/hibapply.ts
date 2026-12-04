// 读回随书存档（.hib）的纯逻辑：书里各页相对书根的路径（pathMap）、把存档整份套到书上（applyHib）、组成合并作品时复制书签（copyMarks），
// 记忆图换成新书的键（thumbsFor：存档里的图；copyKeys：库里同一本原书的图，提案 §13「读回」）。
// 存档的解析与字段换算在 core/hib.ts（parseHib / readHib）；扫描时找到存档、划定书的边界在 core/scan.ts（hibOf）；
// 何时新建、何时接回、何时采用存档（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §6、§7.5）在 shelf/import.ts。不碰 DOM、不读盘。
import type { Book, Bookmark, PageName, ReadingAnchor, Source } from '../types/model.ts';
import type { HibFile, HibImage, HibPath } from './hib.ts';
import type { KeepKind } from './thumbkeys.ts';
import { readHib, vtKey } from './hib.ts';
import { allPages, keyOf } from './sources.ts';
import { fileOf, pageKind, pageList } from './model.ts';

/** 书里每页相对书根的路径（'/' 分隔）→ 页名：dirOf(源) 为这一卷的目录相对书根的路径（书根本身为 ''）。 */
export function pathMap(book: Book, dirOf: (s: Source) => string): Map<HibPath, PageName> {
  const dirs = new Map(book.sources.map((s): [string, string] => [s.key, dirOf(s)])),
    out = new Map<HibPath, PageName>();
  for (const p of allPages(book)) {
    const d = dirs.get(keyOf(p));
    if (d == null) continue;
    out.set(d ? d + '/' + fileOf(p) : fileOf(p), p.name);
  }
  return out;
}

export interface ApplyHibOptions {
  /** 相对书根的路径 → 页名（pathMap 的结果）。 */
  pageOf(file: HibPath): PageName | null;
  /**
   * 书已有的自定义封面能否沿用：存档里的封面与书上的是同一个书签时沿用（缩略图仍在）。
   * 不沿用（新建的书、换了书签）时记下存档里的封面（新的对象），缩略图由调用方按书签重新截取（shelf/cover.ts recoverCover）。
   */
  keepCover: boolean;
}
/**
 * 整份套用存档（§7.5：不逐条合并）：存档里有的字段替换书上的；name、rating 存档里没有即清掉（写出时没有才省略）。
 * 显示名：存档的 name（没有取 title）与书的 title（文件夹 / 包名）不同时记为 name，相同则清掉；书的 title 仍是文件夹名，供识别同一文件夹。
 * 返回存档里的阅读位置（写回 mv2:pos:<id>），没有或对不上为 null。
 */
export function applyHib(book: Book, hib: HibFile, opts: ApplyHibOptions): ReadingAnchor | null {
  const { patch, pos } = readHib(hib, { pageOf: opts.pageOf }),
    shown = patch.name ?? patch.title;
  if (shown && shown !== book.title) book.name = shown;
  else delete book.name;
  if (patch.rating != null) book.rating = patch.rating;
  else delete book.rating;
  if (patch.tags) book.tags = patch.tags;
  if (patch.sort !== undefined) book.sort = patch.sort;
  if (patch.bookmarks) book.bookmarks = patch.bookmarks;
  if (patch.mediaPos) book.mediaPos = patch.mediaPos;
  if (patch.subPick) book.subPick = patch.subPick;
  if (patch.ranges) {
    const at = new Map(patch.ranges.map((r) => [r.page, r]));
    for (const p of allPages(book)) {
      const r = at.get(p.name);
      delete p.a;
      delete p.b;
      if (r?.a != null) p.a = r.a;
      if (r?.b != null) p.b = r.b;
    }
  }
  const cc = patch.customCover;
  if (!cc) delete book.customCover;
  else if (!opts.keepCover || book.customCover?.bm !== cc.bm) book.customCover = { ...cc };
  return pos;
}

/**
 * 组成合并作品时复制书签（§6）：list 为来源的书签，to(来源页名) 为新书里的页名（对不上为 null，丢弃）；书签换新 id。
 * 由 .pbf 导入的不复制：新书与 .pbf 的配对照常进行，会自己导入它们。
 */
export function copyMarks(
  list: readonly Bookmark[],
  to: (page: PageName) => PageName | null,
  newId: () => string = () => crypto.randomUUID(),
  seen?: (from: Bookmark, copy: Bookmark) => void,
): Bookmark[] {
  const out: Bookmark[] = [];
  for (const m of list) {
    if (m.t != null && m.from === 'pbf') continue;
    const page = to(m.page);
    if (page == null) continue;
    const copy = { ...m, id: newId(), page };
    out.push(copy);
    seen?.(m, copy);
  }
  return out;
}

/** 读回时写进缩略图库的一张存档里的图：key 为这本书上的键。 */
export interface ThumbTake {
  key: string;
  kind: KeepKind;
  img: HibImage;
}
/**
 * 存档里的记忆图换成这本书的键（套用存档之后调用）：默认封面一律取；自定义封面只在书有自定义封面时；
 * 书签图按书签 id（书上有这个书签的）；视频的图按相对路径（pageOf 对得上的视频页，键同 hib.ts vtKey）。
 */
export function thumbsFor(book: Book, hib: HibFile, pageOf: (file: HibPath) => PageName | null): ThumbTake[] {
  const t = hib.thumbs,
    out: ThumbTake[] = [];
  if (!t) return out;
  if (t.cover) out.push({ key: book.id + ':cover', kind: 'cover', img: t.cover });
  if (t.custom && book.customCover) out.push({ key: book.id + ':custom', kind: 'custom', img: t.custom });
  const ids = new Set(book.bookmarks.map((m) => m.id));
  for (const [id, img] of Object.entries(t.bm ?? {}))
    if (ids.has(id)) out.push({ key: book.id + ':bm:' + id, kind: 'bm', img });
  const pages = new Map(pageList(book).map((p) => [p.name, p]));
  for (const [file, img] of Object.entries(t.vt ?? {})) {
    const name = pageOf(file),
      p = name != null ? pages.get(name) : undefined;
    if (p && pageKind(p) === 'video') out.push({ key: vtKey(book, p), kind: 'vt', img });
  }
  return out;
}

/**
 * 从库里同一本原书（from）复制记忆图到新书（to）的键对：默认封面；自定义封面（两边是同一个：同一个书签，或都不来自书签且设置时间相同）；
 * 两边都有的书签 id 的书签图；视频的图按相对路径对应（pathOf：from 的页 → 相对路径，pageOf：相对路径 → to 的页名）。
 */
export function copyKeys(
  from: Book,
  to: Book,
  opts: { pathOf(page: PageName): HibPath | null; pageOf(file: HibPath): PageName | null },
): Array<{ from: string; to: string; kind: KeepKind }> {
  const out: Array<{ from: string; to: string; kind: KeepKind }> = [
      { from: from.id + ':cover', to: to.id + ':cover', kind: 'cover' },
    ],
    a = from.customCover,
    b = to.customCover;
  if (a && b && (a.bm ?? null) === (b.bm ?? null) && (a.bm != null || a.at === b.at))
    out.push({ from: from.id + ':custom', to: to.id + ':custom', kind: 'custom' });
  const ids = new Set(from.bookmarks.map((m) => m.id));
  for (const m of to.bookmarks)
    if (ids.has(m.id)) out.push({ from: from.id + ':bm:' + m.id, to: to.id + ':bm:' + m.id, kind: 'bm' });
  const pages = new Map(pageList(to).map((p) => [p.name, p]));
  for (const p of pageList(from)) {
    if (pageKind(p) !== 'video') continue;
    const file = opts.pathOf(p.name),
      name = file != null ? opts.pageOf(file) : null,
      q = name != null ? pages.get(name) : undefined;
    if (q) out.push({ from: vtKey(from, p), to: vtKey(to, q), kind: 'vt' });
  }
  return out;
}
