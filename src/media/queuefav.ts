// 播放列表的收藏列表（queue.ts 装配，格式的读写规则在 core/playlist.ts）。
// - 存在 localStorage 的 'playlists'（用户数据：不随「还原默认设置」清除，随备份导出、导入时按 id 合并，见 panels/backup.ts），别的窗口改了经 'storage' 事件同步。
//   每个收藏是 {id, name, runs: [{book: 书的 id, pages: [页名…]}]}（连续的同一本书的项一段，书 id 只写一次），保存后不随临时列表变化，
//   可以改名、删除、用当前列表更新。读入时解析一次、记在内存里（本窗口自己写入、别的窗口的 'storage' 事件才作废）；修改前一律重新读存储里的最新值。
// - 与书架预设、搜索预设是同一种交互（开发文档 guide/ui/interaction.md「预设行为一致」）：载入或保存后停留在它上面（当前收藏，只在本窗口内存里）；
//   之后列表被改动（追加、移除、整理顺序、置顶 / 置底）即「已修改」；列表被整体替换（换成某本书、跨书换书、载入另一个收藏）
//   或清空（空白列表）时脱离当前收藏。「已修改」按列表数组的引用比较（列表只会整个换成新数组，从不原地改），引用不同再逐项比，不拼字符串。
// 接口 ctx.media.queue.favorites（列表界面只调用它）：
// - list() → [{id, name, count}]（按保存顺序；count 为保存的项数）；defaultName() → 保存当前列表时的默认名
//   （第一项所在的书名，跨多本书时注明本数，与已有的重名时加序号；列表里没有可保存的项时为 ''）；
//   save(name?) 把当前列表里没有被过滤的项按当前顺序存成一个新收藏（name 为空时用默认名），返回 {id, name, count}，没有可保存的项时为 null；
//   load(id) 用收藏的内容替换列表并从第一个可接续项开始播放，找不到的书（已删除、过期）和文件跳过，一项都找不到时提示、不替换，返回是否载入；
//   rename(id, name)（name 为空时不改）、remove(id)：返回是否改了；update(id = 当前收藏) 用当前列表里没有被过滤的项替换它的内容，返回是否改了；
//   current() → 当前收藏 {id, name, modified（列表相对它已修改）}，没有为 null（载入、保存、更新后停留在它上面，见上）；
//   leave() 退出当前收藏（「退出预设」：之后没有当前收藏，列表与播放状态原样不动），返回是否脱离了（没有当前收藏时为 false）。
// 事件 'favorites'（ctx.emit('queue', 'favorites')）：收藏列表或当前收藏变了（本窗口或别的窗口）。
// - 书被删除、启用新文件包后页名换算（queue.ts 调用 sync）：存储里各收藏的项同样换算（被删除的书的项去掉，core/playlist.ts remapFavorites），
//   因此空了的收藏整个去掉；当前收藏的基准列表随列表一起换算，原来没有修改的仍不算修改。
// favorites(ctx, env) → {api, active(), detach(), sync()}：api 为上面的接口；active() 有没有当前收藏；detach() 列表被整体替换时由 queue.ts 调用，
// 脱离当前收藏，返回是否脱离了；sync(换算列表, to) 见上（to：书 id → null 整本去掉 | Map 页名换算 | undefined 不变；为 null 时只换算基准列表）。env（queue.ts 的内部函数）：items() 当前列表、replace(新列表)（换成它并派发 'list'）、indexOf(书, 页名)、
// playable(页)、oks(列表)、go(序号, 是否播放)、emit(键)、keyOf(项)（项的唯一键，判断是否同一项）。
import type { Book, BookId, FavoritePlaylist, Page, PageName } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { QueueEventKey } from '../types/events.ts';
import type { QueueEntry, QueueFavoritesApi } from './types.ts';
import { extend } from '../core/lang.ts';
import {
  append,
  favoritesOf,
  favoriteItems,
  favoriteRuns,
  favoriteCount,
  defaultName,
  remapFavorites,
} from '../core/playlist.ts';
import { say } from '../ui/dom.ts';

extend({
  qFavBooks: ['{s} and more ({n} books)', '{s} 等 {n} 本', '{s} ほか（{n} 冊）', '{s} 외 ({n}권)'],
  qFavGone: [
    'None of the files in this list can be found',
    '这个收藏列表里的文件都找不到了',
    'このリストのファイルはどれも見つかりません',
    '이 목록의 파일을 하나도 찾을 수 없습니다',
  ],
});
const FAVORITES = 'playlists';
// 两份列表的内容是否相同（同一个数组一定相同，不用逐项比）。
const same = (a: readonly QueueEntry[], b: readonly QueueEntry[]): boolean =>
  a === b || (a.length === b.length && a.every((e, i) => e.book === b[i].book && e.name === b[i].name));

/** queue.ts 传入的内部函数。 */
export interface FavoritesEnv {
  items(): QueueEntry[];
  replace(items: QueueEntry[]): void;
  indexOf(book: Book, name: PageName): number;
  playable(page: Page | null | undefined): boolean;
  oks(items?: QueueEntry[]): boolean[];
  go(k: number, play: boolean): unknown;
  emit(key: QueueEventKey): void;
  keyOf(e: QueueEntry): string;
}
/** 收藏里一本书的项怎么换算：null 整本去掉，Map 按页名换算（换成 null 的去掉、表里没有的不变），undefined 不变。 */
export type FavoriteRemap = (book: BookId) => ReadonlyMap<PageName, PageName | null> | null | undefined;
export interface Favorites {
  api: QueueFavoritesApi;
  active(): boolean;
  detach(): boolean;
  sync(mapList: (list: QueueEntry[]) => QueueEntry[], to: FavoriteRemap | null): void;
}

export function favorites(
  ctx: Ctx,
  { items, replace, indexOf, playable, oks, go, emit, keyOf }: FavoritesEnv,
): Favorites {
  const { get, put, t, fmt } = ctx;
  // 当前收藏：{id, base}，base 为载入 / 保存 / 更新那一刻的列表（数组引用）。
  let cur: { id: string; base: QueueEntry[] } | null = null,
    cache: FavoritePlaylist[] | null = null; // 解析好的收藏列表；null 为要重新读
  const all = () => (cache ??= favoritesOf(get(FAVORITES, [])));
  // 修改前重新读存储里的最新值（别的窗口可能刚改过）。
  const fresh = () => ((cache = null), all());
  function write(list: FavoritePlaylist[]): void {
    put(FAVORITES, list);
    cache = null;
    emit('favorites');
  }
  ctx.on('storage', (key: string) => {
    if (key !== FAVORITES) return;
    cache = null;
    emit('favorites');
  });
  // 可保存的项：播得了、没有被过滤的，按当前顺序。
  const saveable = () => {
    const ok = oks(items());
    return items().filter((_, k) => ok[k]);
  };
  const runsOf = (list: QueueEntry[]) => favoriteRuns(list.map((e) => ({ book: e.book.id, page: e.name })));
  function nameFor(list: QueueEntry[], taken: FavoritePlaylist[]): string {
    const books = [...new Set(list.map((e) => e.book))],
      first = ctx.title(books[0]),
      base = books.length > 1 ? fmt('qFavBooks', { s: first, n: books.length }) : first;
    return defaultName(
      base,
      taken.map((f) => f.name),
    );
  }
  const api: QueueFavoritesApi = {
    list: () => all().map((f) => ({ id: f.id, name: f.name, count: favoriteCount(f) })),
    defaultName() {
      const list = saveable();
      return list.length ? nameFor(list, all()) : '';
    },
    save(name) {
      const list = saveable();
      if (!list.length) return null;
      const stored = fresh(),
        f = {
          id: crypto.randomUUID(),
          name: String(name ?? '').trim() || nameFor(list, stored),
          runs: runsOf(list),
        };
      cur = { id: f.id, base: items() };
      write([...stored, f]);
      return { id: f.id, name: f.name, count: favoriteCount(f) };
    },
    load(id) {
      const f = all().find((x) => x.id === id);
      if (!f) return false;
      const found: QueueEntry[] = [];
      for (const x of favoriteItems(f)) {
        const book = ctx.books.get(x.book);
        if (!book || ctx.expired(book)) continue;
        const i = indexOf(book, x.page);
        if (i >= 0 && playable(book.pages[i])) found.push({ book, name: x.page });
      }
      const list = append([], found, keyOf).list;
      if (!list.length) {
        say(t('qFavGone'));
        return false;
      }
      cur = { id, base: list };
      replace(list);
      emit('favorites');
      const k = oks(list).indexOf(true);
      go(k < 0 ? 0 : k, true);
      return true;
    },
    rename(id, name) {
      const s = String(name ?? '').trim(),
        stored = fresh(),
        f = stored.find((x) => x.id === id);
      if (!f || !s || f.name === s) return false;
      f.name = s;
      write(stored);
      return true;
    },
    remove(id) {
      const stored = fresh(),
        rest = stored.filter((x) => x.id !== id);
      if (rest.length === stored.length) return false;
      if (cur?.id === id) cur = null;
      write(rest);
      return true;
    },
    // 用当前列表更新收藏（默认当前收藏）：内容换成当前列表里没有被过滤的项，之后停留在它上面、不再是「已修改」。
    update(id = cur?.id) {
      const list = saveable(),
        stored = fresh(),
        f = stored.find((x) => x.id === id);
      if (!f || !list.length) return false;
      f.runs = runsOf(list);
      cur = { id: f.id, base: items() };
      write(stored);
      return true;
    },
    // 退出当前收藏：只脱离它（之后没有当前收藏），列表与播放状态原样不动；返回是否脱离了。
    leave() {
      if (!cur) return false;
      cur = null;
      emit('favorites');
      return true;
    },
    current() {
      const c = cur;
      if (!c) return null;
      const f = all().find((x) => x.id === c.id);
      if (!f) {
        cur = null;
        return null;
      }
      return { id: f.id, name: f.name, modified: !same(items(), c.base) };
    },
  };
  return {
    api,
    active: () => !!cur,
    detach() {
      if (!cur) return false;
      cur = null;
      return true;
    },
    sync(mapList, to) {
      let note = false;
      if (cur) {
        const base = mapList(cur.base);
        if (base !== cur.base) {
          cur = { id: cur.id, base };
          note = true;
        }
      }
      const next = to ? remapFavorites(fresh(), to) : null;
      if (next) {
        if (cur && !next.some((f) => f.id === cur!.id)) cur = null;
        write(next);
      } else if (note) emit('favorites');
    },
  };
}
