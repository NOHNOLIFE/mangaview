// .hib 存档读回套用与合并作品书签/记忆图键映射（不碰 DOM、不读盘）。
import type { Book, Bookmark, PageName, ReadingAnchor, Source } from '../types/model.ts';
import type { HibFile, HibImage, HibPath } from './hib.ts';
import type { KeepKind } from './thumbkeys.ts';
import { readHib, vtKey } from './hib.ts';
import { allPages, keyOf } from './sources.ts';
import { fileOf, pageKind, pageList } from './model.ts';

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
  pageOf(file: HibPath): PageName | null;
  /** 存档封面与当前书为同一书签时沿用现有缩略图，否则替换为存档封面交由调用方重截。 */
  keepCover: boolean;
}
/** 整份覆盖存档所含字段；显示名与 book.title 相同时清掉 name（保留原目录/包名供识别）。 */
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

/** 跳过 .pbf 导入的书签（新书会经 .pbf 配对自动重建）。 */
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

export interface ThumbTake {
  key: string;
  kind: KeepKind;
  img: HibImage;
}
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
