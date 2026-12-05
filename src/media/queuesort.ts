import type { Book, Page, PageName } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { QueueBookArrange, QueueEdge, QueueEntry, QueueFileArrange, MediaFileRef } from './types.ts';
import { natural, nameOrder } from '../core/model.ts';
import { moveItem, moveRun, groupBooks, sortWithin, reorderShown, timeOrder } from '../core/playlist.ts';
import { readMissingTimes } from '../core/sources.ts';

const TIMES = ['timeAsc', 'timeDesc'];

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
        await readMissingTimes({ ...book, pages } as Book, active);
        if (!active()) return false;
        if (pages.some((p) => Number.isFinite(p.lastModified)) && ctx.books.has(book.id)) await ctx.persist(book);
      }
    else await ctx.readFolderTimes(books, active);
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
