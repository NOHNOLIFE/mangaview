// 把书的源接到文件夹上（导入、刷新、恢复共用）：link / relink / relinkAll，
// 合并作品的查找（findMerged，按句柄或相对路径）与按新的扫描结果重建（rebuild）。
// 压缩包里的组（没有 dir，带 locator 与 file）同样接到源上：同一个包（包指纹相同；只是文件名不同、摘要 + 大小相同（pack/fingerprint.ts samePack）且源记的包文件已不在（改了名）；
// 或包文件句柄相同）里同一个目录（locator.uri）即同一个源。记的包文件还读得到时，内容相同、文件名不同的是另一份拷贝，不算同一个源；
// 接上时写 locator / file / enc，去掉 dir（反之接到文件夹上时去掉压缩包的字段）。
import type { Book, BookBase, DirRef, FileRef, FolderBook, Page, ReadingAnchor, Source } from '../types/model.ts';
import type { ScanGroup } from '../types/provider.ts';
import { fsOf, isStuck, sameEntry, timed } from '../core/handles.ts';
import { applyNames, reconnect } from '../core/rebind.ts';
import { pairFrom } from '../core/sidecars.ts';
import { addLoose } from '../core/loose.ts';
import { settle, isMerged, keyOf, makePage } from '../core/sources.ts';
import { emit } from '../core/events.ts';
import { books } from '../core/books.ts';
import { folderSource } from '../core/normalize.ts';
import { forgetPages } from '../reader/thumbs.ts';
import { current, here } from '../reader/session.ts';
import { arrange } from '../reader/sort.ts';
import { samePack } from '../pack/fingerprint.ts';

const curBook = () => current as Book | null;

export interface LinkEntry {
  cand: ScanGroup;
  source?: Source;
}
export interface LinkBatch {
  add(book: Book, cand: ScanGroup, source?: Source): void;
  flush(): Promise<number>;
}

// 同一个文件夹（句柄）；sameEntry 经 timed 限时，卡住按不同处理。
export const sameDir = async (a: DirRef | null | undefined, b: DirRef | null | undefined): Promise<boolean> =>
  !!a && !!b && sameEntry(a, b);
// 同一组包文件（句柄，按卷序）。
const sameFiles = async (a: readonly FileRef[] | undefined, b: readonly FileRef[] | undefined): Promise<boolean> =>
  !!a?.length &&
  a.length === b?.length &&
  (await Promise.all(a.map((x, i) => x.name === b[i].name && sameEntry(x, b[i])))).every(Boolean);
/** 扫描到的组是不是压缩包里的（没有 dir，带 locator）。 */
export const isPackGroup = (g: Pick<ScanGroup, 'locator'>): boolean => g.locator?.provider === 'pack';
// 源记的包文件已不在：没有句柄、记为缺失、卡住，或读不到（改了名、移走、删了）。
const packGone = async (s: Pick<Source, 'file' | 'missing'>): Promise<boolean> => {
  if (!s.file?.length || s.missing || s.file.some(isStuck)) return true;
  return Promise.all(s.file.map((r) => timed(r, () => fsOf().getFile(r)))).then(
    () => false,
    () => true,
  );
};
// 记录里的源是否就是这个扫描到的文件夹：标题相同且是同一个目录；压缩包：同一个包里的同一个目录（locator.uri），
// 同一个包指包指纹相同；或摘要 + 大小相同（samePack）、文件名不同且源记的包文件已不在（改了名的包，标题不同也算）；或标题相同且包文件句柄相同（包的内容变了）。
export const sourceMatches = (
  source: Pick<Source, 'title' | 'dir' | 'locator' | 'file' | 'missing'>,
  group: Pick<ScanGroup, 'title' | 'dir' | 'locator' | 'file'>,
): false | Promise<boolean> => {
  if (!isPackGroup(group)) return source.title === group.title && sameDir(source.dir, group.dir);
  const a = source.locator,
    b = group.locator!;
  if (a?.provider !== 'pack' || a.uri !== b.uri) return false;
  if (a.fingerprint && a.fingerprint === b.fingerprint) return Promise.resolve(true);
  if (samePack(a.fingerprint, b.fingerprint)) return packGone(source);
  return source.title === group.title && sameFiles(source.file, group.file);
};
// 源接到扫描到的组上：文件夹写 dir；压缩包写 locator / file / enc（没有 dir）。
function bind(s: Source, cand: ScanGroup): void {
  if (isPackGroup(cand)) {
    delete s.dir;
    s.locator = { ...cand.locator! };
    if (cand.file?.length) s.file = [...cand.file];
    if (cand.encrypted) s.enc = true;
    else delete s.enc;
    return;
  }
  s.dir = cand.dir;
  if (s.locator?.provider === 'pack') {
    delete s.locator;
    delete s.file;
    delete s.enc;
    delete s.pass;
  }
}
// 一批接回项按书分组收集，最后每本书只排序保存一次：add(书, 候选, 源)，flush() 返回涉及的书数。
export function linkBatch(): LinkBatch {
  const per = new Map<Book, LinkEntry[]>();
  return {
    add(book, cand, source) {
      let list = per.get(book);
      if (!list) per.set(book, (list = []));
      list.push({ cand, source });
    },
    async flush() {
      for (const [b, links] of per) if (books.has(b.id)) await relinkAll(b, links);
      return per.size;
    },
  };
}
// 接回后的收尾：文件夹时间待重新计算，整理页序（保持阅读位置），通知书目变了。
async function finish(book: Book, before: ReadingAnchor | null): Promise<void> {
  delete book.folderTime;
  settle(book);
  await arrange(book, false, before);
  emit('books');
}
// 压缩包源按包指纹接回了包文件（恢复，内容不变）：只做收尾，页表与缩略图不动。
export async function regain(book: Book): Promise<void> {
  await finish(book, book === curBook() ? here() : null);
}
// 把书的一个源接到（新的）文件夹上：保留仍存在的页面及其尺寸，追加新图，去掉已不存在的图。
// links：[{cand,source}]，同一本书的多个源一次处理完再排序保存。
function link(book: Book, cand: ScanGroup, s: Source): void {
  applyNames(
    book,
    s,
    cand.pages.map((p) => p.name),
    true,
  );
  const linked = !!cand.dir || isPackGroup(cand);
  if (linked) pairFrom(book, s, cand.pages); // PotPlayer 书签（.pbf）的配对，扫描时已按文件名得出（sources.ts）
  if (!linked) reconnect(book, cand, s); // 回退模式（无目录句柄）：页面绑定到本次会话选中的文件
  bind(s, cand);
  s.title = cand.title;
  if (cand.path) s.path = cand.path;
  delete s.missing;
  if (!s.key) {
    (book as BookBase).title = cand.title;
    if (cand.path) book.path = cand.path;
  }
}
export async function relink(book: Book, cand: ScanGroup, s: Source | undefined = book.sources[0]): Promise<void> {
  return relinkAll(book, [{ cand, source: s }]);
}
// 接到别的文件夹后同名文件可能是不同的图：丢弃这本书在内存里的页面小图（thumbs.ts），下次显示时重新生成。
export async function relinkAll(book: Book, links: readonly LinkEntry[]): Promise<void> {
  const before: ReadingAnchor | null = book === curBook() ? here() : null;
  forgetPages(book.id + ':');
  for (const { cand, source: s } of links) {
    if ((cand.dir || isPackGroup(cand)) && s) link(book, cand, s);
    else await addLoose(book, cand.pages, cand.subs);
  } // 无源：加入散图图集
  await finish(book, before);
}
// 只比较目录句柄；记录里的源没有句柄（备份导入后尚未接回，或回退模式导入）时按相对路径比较。
export async function findMerged(
  roots: readonly DirRef[] | null | undefined,
  folders: readonly Pick<ScanGroup, 'title' | 'dir' | 'path'>[],
): Promise<FolderBook | null> {
  const same = async <A, B>(
    a: readonly A[],
    b: readonly B[],
    name: (x: A | B) => string | null | undefined,
    match: (y: A, x: B) => Promise<boolean> | boolean,
  ): Promise<boolean> =>
    a.length === b.length &&
    (
      await Promise.all(
        b.map(async (x) => {
          for (const y of a) if (name(y) === name(x) && (await match(y, x))) return true;
          return false;
        }),
      )
    ).every(Boolean);
  const volume = async (y: Source, x: Pick<ScanGroup, 'title' | 'dir' | 'path'>) =>
    y.dir ? sameDir(y.dir, x.dir) : !!y.path && y.path === x.path;
  for (const b of books.values()) {
    if (!isMerged(b)) continue;
    const fb = b as FolderBook;
    if (roots?.length && fb.roots?.length && (await same(fb.roots, roots, (x) => x.name, sameDir))) return fb;
    if (await same(fb.sources, folders, (x) => x.title, volume)) return fb;
  }
  return null;
}
// 用新的扫描结果重建合并作品：同一文件夹（或相对路径相同）的卷保留原 key，页名不变，书签和进度随之保留；
// 新文件夹追加为新卷；不在其中的卷连同其页面一起移除。order 为 mergeKeys 的结果，决定各卷的顺序。
// 先在全部卷中按目录句柄（同一个文件夹）配对，剩下的再按 key 配对：key 因同名去重后缀而错位时，不会把一卷接到别的文件夹的内容上。
export async function rebuild(book: Book, order: ReadonlyArray<{ group: ScanGroup; key: string }>): Promise<void> {
  const before: ReadingAnchor | null = book === curBook() ? here() : null,
    old = [...book.sources],
    next: Source[] = [],
    hit = new Map<ScanGroup, Source>();
  forgetPages(book.id + ':');
  for (const { group: g } of order)
    for (const s of old)
      if (![...hit.values()].includes(s) && (await sourceMatches(s, g))) {
        hit.set(g, s);
        break;
      }
  for (const s of hit.values()) old.splice(old.indexOf(s), 1);
  for (const { group: g, key } of order) {
    let s = hit.get(g);
    const i = s ? -1 : old.findIndex((x) => x.key === key);
    if (i >= 0) s = old.splice(i, 1)[0];
    if (s) link(book, g, s);
    else {
      let k = key;
      for (let n = 2; book.sources.some((x) => x.key === k) || next.some((x) => x.key === k); n++)
        k = key + ' (' + n + ')';
      s = folderSource(g, k);
      (book as BookBase).pages.push(...g.pages.map((p) => makePage(k, p.name)));
      pairFrom(book, s, g.pages);
    }
    next.push(s);
  }
  const gone = new Set(old.map((s) => s.key));
  if (gone.size) {
    const keep = (p: Page) => !gone.has(keyOf(p));
    (book as BookBase).pages = (book as BookBase).pages.filter(keep);
    if (book.parked) (book as BookBase).parked = (book.parked as Page[]).filter(keep);
  }
  (book as BookBase).sources = next;
  await finish(book, before);
}
