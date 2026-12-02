// 播放列表的整理顺序与置顶 / 置底（queue.ts 装配，规则在 core/playlist.ts）：一次性的，只排这一次，之后顺序保持。
// - 整理书的顺序（arrangeBooks：书名正序 / 反序、文件夹时间正序 / 反序、书架顺序 ctx.orderBooks；同一本书的项归并成连续的一段）、
//   整理文件顺序（arrangeFiles：每本书只在它原来占的位置之间重排：文件名正序 / 反序 core/model.ts nameOrder、修改时间正序 / 反序、书内顺序即页序）；
//   按时间的先读完缺的时间（文件只读列表里的、书的文件夹时间经 ctx.readFolderTimes，都只读元数据）再一次排好，时间未知的排在最后、相同时按名称，
//   读取期间列表不动，再次整理即放弃上一次未完成的；
// - 置顶 / 置底（toEdge）：一项只在它所在的那一段（连续的同一本书的项）之内移到最前 / 最后，整本书的一段移到列表最前 / 最后。
// 都只改顺序：只重排显示出来的项（播得了的；播不了的跟在原来它前面的项之后），当前曲目与播放状态不变，算作在列表基础上的改动（当前收藏「已修改」）。
// 都返回是否改了顺序（按时间的先读盘，返回 Promise）。
// arranger(ctx, env) → {toEdge(项, 'top' | 'bottom', 整本书?), arrangeBooks(种类), arrangeFiles(种类)}；
// env：items() 当前列表、setItems(新列表)、pageOf(项)、playable(页)、indexOf(书, 页名)（queue.ts 的内部函数，不新增全局状态）。
import type { Book, Page, PageName } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { QueueBookArrange, QueueEdge, QueueEntry, QueueFileArrange, MediaFileRef } from './types.ts';
import { natural, nameOrder } from '../core/model.ts';
import { moveItem, moveRun, groupBooks, sortWithin, reorderShown, timeOrder } from '../core/playlist.ts';
import { readMissingTimes } from '../core/sources.ts';

const TIMES = ['timeAsc', 'timeDesc'];

/** queue.ts 传入的内部函数。 */
export interface ArrangerEnv {
  items(): QueueEntry[];
  setItems(items: QueueEntry[]): void;
  pageOf(e: QueueEntry): Page | null;
  playable(page: Page | null | undefined): boolean;
  indexOf(book: Book, name: PageName): number;
}
export interface Arranger {
  toEdge(item: MediaFileRef | null | undefined, edge: QueueEdge, whole?: boolean): boolean;
  arrangeBooks(kind: QueueBookArrange): Promise<boolean>;
  arrangeFiles(kind: QueueFileArrange): Promise<boolean>;
}

export function arranger(ctx: Ctx, { items, setItems, pageOf, playable, indexOf }: ArrangerEnv): Arranger {
  function reorder(f: (vis: QueueEntry[]) => QueueEntry[]): boolean {
    const next = reorderShown(items(), (e) => playable(pageOf(e)), f);
    if (next === items()) return false;
    setItems(next);
    return true;
  }
  const spot = (item: MediaFileRef | null | undefined, list: QueueEntry[]): number =>
    list.findIndex((e) => e.book === item?.book && e.name === item?.page?.name);
  const toEdge = (item: MediaFileRef | null | undefined, edge: QueueEdge, whole?: boolean): boolean =>
    reorder((vis) => {
      const k = spot(item, vis);
      return k < 0 ? vis : (whole ? moveRun : moveItem)(vis, k, edge);
    });
  const byTitle = (a: Book, b: Book): number => natural(ctx.title(a), ctx.title(b));
  let timeJob = 0;
  // 列表里显示的项（播得了的）。
  const visible = () => items().filter((e) => playable(pageOf(e)));
  async function readFor(kind: string, files: boolean): Promise<boolean> {
    const id = ++timeJob,
      active = () => id === timeJob;
    if (!TIMES.includes(kind)) return true;
    const vis = visible(),
      books = [...new Set(vis.map((e) => e.book))].filter((b) => ctx.books.has(b.id) && !ctx.expired(b));
    if (files)
      for (const book of books) {
        const pages = vis
          .filter((e) => e.book === book)
          .map(pageOf)
          .filter((p): p is Page => !!p && !Number.isFinite(p.lastModified));
        if (!pages.length) continue;
        await readMissingTimes({ ...book, pages } as Book, active); // 只读这本书里列表中的文件
        if (!active()) return false;
        if (pages.some((p) => Number.isFinite(p.lastModified)) && ctx.books.has(book.id)) await ctx.persist(book);
      }
    else await ctx.readFolderTimes(books, active); // 书架 shelf/sort.ts 的文件夹时间（记在书上，显示读取进度）
    return active();
  }
  async function arrangeBooks(kind: QueueBookArrange): Promise<boolean> {
    if (!(await readFor(kind, false))) return false;
    return reorder((vis) => {
      let cmp: (a: Book, b: Book) => number = kind === 'nameDesc' ? (a, b) => byTitle(b, a) : byTitle;
      if (TIMES.includes(kind)) cmp = timeOrder((b: Book) => b.folderTime, kind === 'timeDesc', byTitle);
      if (kind === 'shelf') {
        const rank = new Map(
          ctx.orderBooks([...new Set(vis.map((e) => e.book))]).map((b, i): [Book, number] => [b, i]),
        );
        cmp = (a, b) => rank.get(a)! - rank.get(b)!;
      }
      return groupBooks(vis, cmp);
    });
  }
  const byName = nameOrder<Page>();
  async function arrangeFiles(kind: QueueFileArrange): Promise<boolean> {
    if (!(await readFor(kind, true))) return false;
    return reorder((vis) => {
      const cmp: (a: QueueEntry, b: QueueEntry) => number = TIMES.includes(kind)
        ? timeOrder(
            (e: QueueEntry) => pageOf(e)?.lastModified,
            kind === 'timeDesc',
            (a, b) => byName(pageOf(a)!, pageOf(b)!),
          )
        : kind === 'pages'
          ? (a, b) => indexOf(a.book, a.name) - indexOf(b.book, b.name)
          : kind === 'nameDesc'
            ? (a, b) => byName(pageOf(b)!, pageOf(a)!)
            : (a, b) => byName(pageOf(a)!, pageOf(b)!);
      return sortWithin(vis, cmp);
    });
  }
  return { toEdge, arrangeBooks, arrangeFiles };
}
