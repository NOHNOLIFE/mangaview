// 读回随书存档（.hib）的纯逻辑：书里各页相对书根的路径（pathMap）、把存档整份套到书上（applyHib）、组成合并作品时复制书签（copyMarks）。
// 存档的解析与字段换算在 core/hib.ts（parseHib / readHib）；扫描时找到存档、划定书的边界在 core/scan.ts（hibOf）；
// 何时新建、何时接回、何时采用存档（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §6、§7.5）在 shelf/import.ts。不碰 DOM、不读盘。
import type { Book, Bookmark, PageName, ReadingAnchor, Source } from '../types/model.ts';
import type { HibFile, HibPath } from './hib.ts';
import { readHib } from './hib.ts';
import { allPages, keyOf } from './sources.ts';
import { fileOf } from './model.ts';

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
): Bookmark[] {
  const out: Bookmark[] = [];
  for (const m of list) {
    if (m.t != null && m.from === 'pbf') continue;
    const page = to(m.page);
    if (page != null) out.push({ ...m, id: newId(), page });
  }
  return out;
}
