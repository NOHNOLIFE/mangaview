// 播放列表收藏管理（localStorage 'playlists'）：跨窗口同步与修改状态追踪。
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
// 列表仅整体替换不原地修改，先比数组引用避免拼字符串。
const same = (a: readonly QueueEntry[], b: readonly QueueEntry[]): boolean =>
  a === b || (a.length === b.length && a.every((e, i) => e.book === b[i].book && e.name === b[i].name));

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
  let cur: { id: string; base: QueueEntry[] } | null = null,
    cache: FavoritePlaylist[] | null = null;
  const all = () => (cache ??= favoritesOf(get(FAVORITES, [])));
  // 修改前失效缓存重读最新值，防止覆盖别的窗口刚写的数据。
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
