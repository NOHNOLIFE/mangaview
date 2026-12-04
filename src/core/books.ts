// 书目（books：id → 书）与保存：persist 只写本窗口改过的字段（多窗口合并见 merge.ts），persistFields 一批书只保存指定的几个字段，
// pull 接收别的窗口写入的改动，load 启动时把存储中的书目读进内存。存取经 BookRepository（core/store.ts 的 storage().books），不直接碰 IndexedDB。
// 虚拟书（core/virtual.ts）的引用查找在 install 里绑定到 books。
// 2.3.0 的存档字段：保存时只要用户意图的字段（SYNC 表）变了，就在这条记录上写 updatedAt 与 schemaVersion；后台任务测得的派生字段
// （页的尺寸 / 时长、文件夹时间、封面指纹、排序结果等）变化不写 updatedAt。书签条目被用户改动（重命名、移动）时，条目上也记 updatedAt。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId, SchemaVersion } from '../types/model.ts';
import type { StoredBook } from '../types/storage.ts';
import { storage } from './store.ts';
import type { Base } from './merge.ts';
import { snap, merge, changes, adopt, refresh, print } from './merge.ts';
import { emit } from './events.ts';
import { normalize, SCHEMA_VERSION } from './normalize.ts';
import { bind } from './virtual.ts';
// 本模块用到的 ctx 成员（切片）。
type BooksCtx = Pick<Ctx, 'sayKey' | 'redrawShelf' | 'on' | 'safe'>;
let ctx: BooksCtx;
export const books = new Map<BookId, Book>();
// 已从 books 中移除（删除、清空、备份替换）的书不再写入：后台任务（封面、文件夹时间、排序）晚到的保存不会把刚删的记录写回。
// 多个窗口：以存储中的最新记录为基础，只写本窗口改过的字段（merge.ts），存储中已变、本窗口没改的字段随之换进内存；
// 已被别的窗口删除的记录不写回，本窗口随之移除这本书。bases：书 → 本窗口所知的存储版本的逐字段指纹，没有表示尚未写入过。
export const bases = new WeakMap<Book, Base>();

// 用户意图的字段（冻结字段表里的 @sync）：这些字段变了才算「用户修改了这本书」，写 updatedAt。
// 不在表里的都不触发：sources（句柄、指纹是本机状态与派生数据）、pages / parked（磁盘推导的页表，虚拟书的页表另算，见 pagesDigest）、
// ordered、shuffleRevision、folderTime、fp、coverRatio、roots，以及 schemaVersion、updatedAt 自己。
const SYNC = new Set([
  'added',
  'place',
  'rank',
  'title',
  'name',
  'path',
  'rating',
  'tags',
  'bookmarks',
  'mediaPos',
  'subPick',
  'sort',
  'customCover',
  'hibSync',
  'order',
  'virtual',
]);
const at = (rec: object, k: string): unknown => (rec as Record<string, unknown>)[k];
const setAt = (rec: object, k: string, v: unknown): void => void ((rec as Record<string, unknown>)[k] = v);
// 虚拟书页表里用户编辑的部分（页名、原页引用、时间范围）的指纹：页的增删与排序同时会改 order，但页上的 a / b 只有这里能看出来。
const seenPages = new WeakMap<Book, number>();
const pagesDigest = (book: Book): number =>
  book.virtual ? print(book.pages.map((p) => [p.name, p.file, p.path, p.a, p.b, p.ref.book, p.ref.page])).l : 0;
const remember = (book: Book) => {
  if (book.virtual) seenPages.set(book, pagesDigest(book));
};

// 把存储中读出的记录放进内存（启动时、别的窗口新增的书）。
function admit(rec: StoredBook) {
  const base = snap(rec),
    book = normalize(rec);
  books.set(book.id, book);
  bases.set(book, base);
  remember(book);
}
// 启动时载入存储中的书目；读不出来时提示，坏记录跳过。
export async function load(): Promise<void> {
  try {
    for (const rec of await storage().books.getAll())
      try {
        admit(rec);
      } catch (e) {
        console.warn(e);
      }
  } catch {
    ctx.sayKey('storage');
  }
}
// 本窗口新建、第一次写入的书：带上数据结构版本与创建时间。
function stampNew(book: Book) {
  book.schemaVersion ??= SCHEMA_VERSION;
  book.updatedAt ??= Date.now();
}
// 用户改动了这本书：更新时间写进内存与要写入的记录（不降级：存储里已经是更高版本的，版本号沿用它）。
function stamp(book: Book, base: Base, out: Record<string, unknown>, marks: boolean) {
  const now = Date.now(),
    was = base.get('bookmarks')?.e;
  // 书签条目：本窗口改动过的（重命名、移动）记 updatedAt；新增的不记（created 即创建时间）。
  if (marks && was)
    for (const bm of book.bookmarks) {
      const old = was.get(bm.id);
      if (old && print(bm).s !== old.s) bm.updatedAt = now;
    }
  const version = (out.schemaVersion ?? SCHEMA_VERSION) as SchemaVersion;
  book.updatedAt = out.updatedAt = now;
  book.schemaVersion = out.schemaVersion = version;
}
// 保存的唯一实现（persist / persistFields 都经它）：每 CHUNK 本书共用一个读写事务（依次进行），读出存储中的记录，按 merge 的规则合并后写回。
// keys：只合并这几个字段（不为其余字段算指纹；其余字段未保存的改动留给之后的 persist），没有改动的不写；不给 keys 时合并全部字段并写入。
// 本窗口还没写入过的书整本写入。已被别的窗口删除的不写回并移除，写入通知照常逐条发出。
const CHUNK = 500;
function save(list: Book[], keys?: string[]): Promise<void> {
  const mine = [...new Set(list)].filter((b) => books.get(b.id) === b);
  if (!mine.length) return Promise.resolve();
  const byId = new Map(mine.map((b) => [b.id, b])),
    gone: Book[] = [],
    took: Array<[Book, string[]]> = [];
  const each = (id: BookId, stored: StoredBook | undefined): StoredBook | undefined => {
    const book = byId.get(id)!,
      base = bases.get(book);
    if (books.get(id) !== book) return;
    if (!stored && base) {
      gone.push(book);
      return;
    }
    if (!stored || !base) {
      stampNew(book);
      bases.set(book, snap(book));
      remember(book);
      return book;
    }
    const pages = !book.virtual || (keys && !keys.includes('pages')) ? null : pagesDigest(book),
      r = merge(base, book, stored, keys);
    for (const k of r.take) adopt(book, k, at(stored, k));
    for (const k of r.joined) setAt(book, k, r.out[k]);
    // 用户有没有改过这本书：@sync 字段相对本窗口所知的存储版本变了，或虚拟书页表里用户编辑的部分变了。
    const edited = r.edited.some((k) => SYNC.has(k)) || (pages !== null && pages !== seenPages.get(book));
    if (edited) stamp(book, base, r.out, r.edited.includes('bookmarks'));
    const stampKeys = edited ? ['updatedAt', 'schemaVersion'] : [];
    if (keys) refresh(base, book, [...keys, ...stampKeys]);
    else bases.set(book, snap(book));
    if (r.take.includes('pages') || r.joined.includes('pages') || pages !== null) remember(book);
    if (r.take.length) took.push([book, r.take]);
    return !edited && keys && keys.every((k) => r.out[k] === at(stored, k))
      ? undefined
      : (r.out as unknown as StoredBook); // 合并结果按键处理（Record），形状与存储的记录相同
  };
  return (async () => {
    const ids = [...byId.keys()];
    for (let i = 0; i < ids.length; i += CHUNK) await storage().books.update(ids.slice(i, i + CHUNK), each);
  })().then(
    () => {
      const all = new Set(gone);
      for (const b of gone) vanish(b, all);
      if (gone.length) {
        ctx.redrawShelf();
        emit('books');
      }
      for (const [b, k] of took) followed(b, k);
    },
    () => ctx.sayKey('storage'),
  );
}
export const persist = (book: Book): Promise<void> => save([book]);
export const persistFields = (list: Book[], keys: string[]): Promise<void> => save(list, keys);
// 别的窗口写入了这些书（windows.ts 转来）：按书重读，只换进本窗口没有未保存改动的字段；记录已删除的移除，新增的加入。
export async function pull(ids: string[]): Promise<void> {
  const recs = await Promise.all(
    ids.map((id) =>
      storage()
        .books.get(id)
        .catch(() => null),
    ),
  );
  let any = false;
  // 一起被删除的书（别的窗口批量删除）：当前书在其中时只切换一次。
  const gone = new Set<Book>();
  ids.forEach((id, i) => {
    const book = books.get(id);
    if (recs[i] === undefined && book && bases.has(book)) gone.add(book);
  });
  ids.forEach((id, i) => {
    const rec = recs[i],
      book = books.get(id);
    if (rec === null) return;
    if (!rec) {
      if (book && bases.has(book)) {
        vanish(book, gone);
        any = true;
      }
      return;
    }
    if (!book) {
      admit(rec);
      any = true;
      return;
    }
    const base = bases.get(book);
    if (!base) return; // 本窗口新建、尚未写入
    const keys = changes(base, book, rec);
    if (!keys.length) return;
    for (const k of keys) adopt(book, k, at(rec, k));
    refresh(base, book, keys);
    if (keys.includes('pages')) remember(book);
    followed(book, keys);
    any = true;
  });
  if (any) {
    ctx.redrawShelf();
    emit('books');
  }
}
// 别的窗口改过的字段已换进内存：各模块按 'synced' 事件（书, 字段名）更新受影响的界面（阅读区一侧见 reader/bookevents.ts）。
const followed = (book: Book, keys: string[]) => emit('synced', book, keys);
// 别的窗口删除了这本书：从内存移除（之后不会写回）。移除前派发 'removing'（书, gone：同一批被删除的书），此时书还在 books 里，
// 阅读区据此算好接班书；移除后派发 'removed'（书, gone），阅读区清缓存、切书并提示（reader/bookevents.ts）。
function vanish(book: Book, gone: Set<Book>) {
  if (books.get(book.id) !== book) return;
  emit('removing', book, gone);
  books.delete(book.id);
  emit('removed', book, gone);
}
export function install(c: BooksCtx) {
  ctx = c;
  bind((id: BookId) => books.get(id)); // 虚拟书的引用按 id 找原书（virtual.ts）
  ctx.on('remoteBooks', ctx.safe(pull)); // 别的窗口写入了这些书（windows.ts 转来）
}
