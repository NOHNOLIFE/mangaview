// 播放列表状态机与接续调度（ctx.media.queue，会话内存临时列表）。
import type { Book, BookId, MediaKind, Page, PageName, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { QueueEventKey } from '../types/events.ts';
import type { PlayScope } from '../types/prefs.ts';
import type { MediaPlayer, MediaState, QueueEntry, MediaFileRef, QueueTrackInfo } from './types.ts';
import { pageKind, pageList } from '../core/model.ts';
import {
  scopeOf,
  typesOf,
  markedOf,
  passes,
  filtering,
  markKind,
  mediaOf,
  append,
  afterEnd,
  stepTo,
  afterRemove,
} from '../core/playlist.ts';
import { clipOf } from '../core/timeline.ts';
import { nextBook } from '../core/engine.ts';
import { install as merge } from './merge.ts';
import { arranger } from './queuesort.ts';
import { favorites } from './queuefav.ts';

export function install(ctx: Ctx, S: MediaState): void {
  const { get, put } = ctx,
    { times, failedPages } = S;
  const start = (p: MediaPlayer): void => S.start(p),
    selfSeek = (p: MediaPlayer, t: number): void => S.selfSeek(p, t),
    on = (p: MediaPlayer): boolean => S.on(p);
  const Q: { items: QueueEntry[] } = { items: [] };
  const emit = (key: QueueEventKey): void => ctx.emit('queue', key);

  interface QueuePref {
    scope: PlayScope;
    types: MediaKind[];
    marked: boolean;
  }
  type PrefField = keyof QueuePref;
  const FIELDS: {
    [F in PrefField]: [key: 'playScope' | 'playTypes' | 'playMarked', norm: (v: unknown) => QueuePref[F]];
  } = {
    scope: ['playScope', scopeOf],
    types: ['playTypes', typesOf],
    marked: ['playMarked', markedOf],
  };
  const pref = {} as QueuePref; // 由下方 load 循环按 FIELDS[field] 补齐
  function load<F extends PrefField>(field: F): void {
    const [key, norm] = FIELDS[field];
    ctx.prefs.runtime(key);
    pref[field] = norm(get(key));
  }
  for (const field of Object.keys(FIELDS) as PrefField[]) load(field);
  function setPref<F extends PrefField>(field: F, value: unknown): void {
    const [key, norm] = FIELDS[field],
      v = norm(value);
    if (JSON.stringify(pref[field]) === JSON.stringify(v)) return;
    pref[field] = v;
    put(key, v);
    emit(field);
    if (field !== 'scope') emit('list'); // 过滤条件变更会改变条目 filtered 状态
  }
  const filter = () => ({ types: pref.types, marked: pref.marked });

  // 按页名引用条目（页对象会随刷新/跨窗口同步替换），页序号按书缓存并在页表变更时失效。
  interface Slot {
    pages: Page[];
    n: number;
    at: Map<PageName, number>;
  }
  type PageMarkMap = Map<number, { n?: number }>;
  const slots = new WeakMap<Book, Slot>();
  const index = (pages: Page[]): Slot => ({ pages, n: pages.length, at: new Map(pages.map((p, i) => [p.name, i])) });
  function indexOf(book: Book, name: PageName): number {
    const pages = pageList(book);
    let s = slots.get(book);
    if (!s || s.pages !== pages || s.n !== pages.length) slots.set(book, (s = index(pages)));
    let i = s.at.get(name);
    if (i != null && pages[i]?.name !== name) {
      slots.set(book, (s = index(pages)));
      i = s.at.get(name);
    }
    return i ?? -1;
  }
  const pageOf = (e: QueueEntry): Page | null => {
    const i = indexOf(e.book, e.name);
    return i < 0 ? null : e.book.pages[i];
  };
  const isAv = (page: Page): boolean => ['video', 'audio'].includes(pageKind(page));
  const playable = (page: Page | null | undefined): page is Page =>
    !!page && isAv(page) && !page.bad && !failedPages.has(page);
  const keyOf = (e: QueueEntry): string => e.book.id + '\n' + e.name;
  const at = (p: MediaFileRef, items: QueueEntry[] = Q.items): number =>
    items.findIndex((e) => e.book === p.book && e.name === p.page.name);
  const entriesOf = (book: Book): QueueEntry[] =>
    mediaOf(book.pages.map(pageKind), (i) => !playable(book.pages[i])).map((i) => ({ book, name: book.pages[i].name }));
  const marksOf = (book: Book, cache: Map<Book, PageMarkMap>): PageMarkMap => {
    let m = cache.get(book);
    if (!m) cache.set(book, (m = ctx.marks.pages(book) as PageMarkMap));
    return m;
  };
  function oks(items: QueueEntry[] = Q.items): boolean[] {
    const F = filter(),
      marks = new Map<Book, PageMarkMap>();
    return items.map((e) => {
      const i = indexOf(e.book, e.name),
        page = i < 0 ? null : e.book.pages[i];
      if (!playable(page)) return false;
      return passes(F, pageKind(page), F.marked ? (marksOf(e.book, marks).get(i)?.n ?? 0) : 0);
    });
  }
  // 不在列表中的当前曲目按页序取小数偏移（如 1.5），以确定接续位置。
  function place(p: MediaFileRef, items: QueueEntry[] = Q.items): number {
    const k = at(p, items);
    if (k >= 0) return k;
    const i = indexOf(p.book, p.page.name),
      j = items.findIndex((e) => e.book === p.book && indexOf(e.book, e.name) > i);
    return (j < 0 ? items.length : j) - 0.5;
  }
  // whole=true 表示整体替换，需脱离当前收藏；追加/移除视作在当前收藏上修改。
  function setItems(items: QueueEntry[], whole = false): void {
    Q.items = items;
    emit('list');
    if (whole && fav.detach()) emit('favorites');
  }
  const replace = (book: Book): void => setItems(entriesOf(book), true);
  const ensure = (p: MediaFileRef): void | boolean => at(p) >= 0 || replace(p.book);
  function addBook(book: Book | null | undefined): number {
    if (!book?.pages) return 0;
    const r = append(Q.items, entriesOf(book), keyOf);
    if (!r.added) return 0;
    setItems(r.list);
    return r.added;
  }
  const head = (page: Page): number => clipOf(page)?.a ?? 0;

  function playAt(
    book: Book | null | undefined,
    page: Page | null | undefined,
    { time = null, play = true, hop = false }: { time?: Seconds | null; play?: boolean; hop?: boolean } = {},
  ): MediaPlayer | null {
    if (!book || !page) return null;
    const kind = pageKind(page);
    if (kind !== 'video' && kind !== 'audio') return null;
    const p = S.find(book, page) ?? S.takeWarm(book, page) ?? S.build(null, book, page, kind);
    if (p.state === 'failed') return null;
    if (time != null) {
      times.set(page, time);
      if (p.state === 'ready' && Math.abs(p.el.currentTime - time) > 0.01) selfSeek(p, time);
    }
    const from = S.track;
    p.by = 'user';
    p.hop = hop;
    p.done = false;
    S.select(p, 'switch', { stay: true });
    if (S.track === p && from !== p) S.trail(from);
    if (play) start(p);
    else if (S.track === p && p.state === 'ready' && !p.el.paused) S.pause(p);
    return p;
  }
  function go(k: number, play: boolean): MediaPlayer | null {
    const e = Q.items[k],
      page = e && pageOf(e);
    return page ? playAt(e.book, page, { time: head(page), play, hop: play }) : null;
  }

  function proceed(p: MediaPlayer) {
    if (p !== S.track) return;
    if (at(p) < 0) replace(p.book);
    const m = pref.scope === 'file' ? S.mergeNext(p) : null;
    if (m) return m.same ? restart(p, m.time) : playAt(m.book, m.page, { time: m.time, play: true, hop: true });
    const r = afterEnd({ scope: pref.scope, ok: oks(), cur: place(p) });
    if (r.type === 'replay') return restart(p);
    if (r.type === 'next') return go(r.next, true);
    if (r.type === 'onward') return cross(1, true);
  }
  function restart(p: MediaPlayer, from: Seconds | null = null): void {
    const s = from ?? head(p.page);
    if (p.state === 'ready') selfSeek(p, s);
    else S.rest(p.page, s);
    p.hop = true;
    start(p);
  }
  function crossPlan(d: number): { items: QueueEntry[]; k: number | undefined } | null {
    const end = d > 0 ? Q.items.at(-1) : Q.items[0],
      from = end?.book ?? S.track?.book;
    if (!from) return null;
    const ok = oks(),
      mine = new Map<Book, number[]>();
    Q.items.forEach((e, k) => {
      if (!mine.has(e.book)) mine.set(e.book, []);
      mine.get(e.book)!.push(k);
    });
    const list = ctx.readingList(),
      order = d > 0 ? list : [...list].reverse();
    const fine = (b: Book): boolean =>
      mine.has(b) ? mine.get(b)!.some((k) => ok[k]) : oks(entriesOf(b)).some(Boolean);
    const to = nextBook(order, from, true, fine);
    if (!to) return null;
    const pick = (ks: number[]): number | undefined => (d > 0 ? ks[0] : ks.at(-1));
    if (mine.has(to)) return { items: Q.items, k: pick(mine.get(to)!.filter((k) => ok[k])) };
    const items = entriesOf(to);
    return { items, k: pick(oks(items).flatMap((x, k) => (x ? [k] : []))) };
  }
  function cross(d: number, play: boolean): void {
    const r = crossPlan(d);
    if (!r || r.k == null) return;
    if (r.items !== Q.items) setItems(r.items, true);
    go(r.k, play);
  }

  function plan(d: number) {
    const p = S.track;
    if (!p) return null;
    const items = at(p) >= 0 ? Q.items : entriesOf(p.book),
      cur = place(p, items),
      ok = oks(items),
      r = stepTo({ scope: pref.scope, ok, cur, d });
    return r && { ...r, items, ok, cur };
  }
  function step(d: number): void {
    const p = S.track,
      r = plan(d);
    if (!p || !r) return;
    const play = on(p);
    if (r.items !== Q.items) setItems(r.items, true);
    if (r.type === 'item') go(r.i, play);
    else cross(d, play);
  }
  function canStep(d: number): boolean {
    const r = plan(d);
    if (!r) return false;
    return r.type === 'item' || ctx.readingList().length > 1 || r.ok.some((x, k) => x && k !== r.cur);
  }

  function remove(item: MediaFileRef | null | undefined): void {
    if (!item?.book || !item.page) return;
    const k = Q.items.findIndex((e) => e.book === item.book && e.name === item.page.name);
    if (k < 0) return;
    const p = S.track,
      cur = !!p && p.book === item.book && p.page.name === item.page.name;
    setItems(Q.items.filter((_, j) => j !== k));
    if (!cur) return;
    const j = afterRemove(oks(), k);
    if (j == null) return end(p);
    go(j, on(p));
  }
  function end(p: MediaPlayer): void {
    if (ctx.transport.running && p.by === 'scroll') ctx.transport.stop();
    if (on(p)) S.pause(p);
    S.stop();
  }
  function locate(item?: MediaFileRef | null): void {
    const it = item ?? (S.track && { book: S.track.book, page: S.track.page });
    if (!it?.book || !it.page) return;
    const { book, page } = it;
    const away = book !== ctx.current; // 跨书切书直接到位，同书内平滑滚动
    if (away) ctx.select(book);
    if (ctx.current !== book) return;
    const jump = () => {
      const i = pageList(book).indexOf(page),
        starts = ctx.view.panes[0].starts;
      if (ctx.current !== book || i < 0) return true;
      if (starts.length !== book.pages.length + 1) return false;
      if (S.full) S.leaveFull();
      ctx.motion.to({ i, f: 0.5 }, { focus: i, owner: 'locate', instant: away });
      return true;
    };
    if (!jump()) requestAnimationFrame(jump);
  }

  const { toEdge, arrangeBooks, arrangeFiles } = arranger(ctx, {
    items: () => Q.items,
    setItems: (items) => setItems(items),
    pageOf,
    playable,
    indexOf,
  });
  const fav = favorites(ctx, {
    items: () => Q.items,
    replace(items) {
      Q.items = items;
      emit('list');
    },
    indexOf,
    playable,
    oks,
    go,
    emit,
    keyOf,
  });
  function clear() {
    const p = S.track,
      had = Q.items.length > 0 || fav.active();
    if (had) setItems([], true);
    if (p && (p.by ?? 'user') === 'user') {
      end(p);
      return true;
    }
    return had;
  }

  function mapItems(items: QueueEntry[], fit: (e: QueueEntry) => QueueEntry | null): QueueEntry[] {
    const seen = new Set<string>(),
      out: QueueEntry[] = [];
    let changed = false;
    for (const e of items) {
      const x = fit(e);
      if (x !== e) changed = true;
      if (!x) continue;
      const k = keyOf(x);
      if (seen.has(k)) {
        changed = true;
        continue;
      }
      seen.add(k);
      out.push(x);
    }
    return changed ? out : items;
  }
  const lost = (p: MediaPlayer): boolean =>
    !ctx.books.has(p.book.id) || (!!p.page.ref && !ctx.books.has(p.page.ref.book));
  let known = new Set(ctx.books.keys());
  ctx.on('books', () => {
    const gone = new Set([...known].filter((id) => !ctx.books.has(id)));
    known = new Set(ctx.books.keys());
    const fit = (e: QueueEntry): QueueEntry | null => {
      const b = ctx.books.get(e.book.id);
      return !b ? null : b === e.book ? e : { book: b, name: e.name };
    };
    fav.sync((list) => mapItems(list, fit), gone.size ? (id) => (gone.has(id) ? null : undefined) : null);
    const items = mapItems(Q.items, fit);
    if (items !== Q.items) setItems(items);
    const p = S.track;
    if (p && lost(p)) end(p);
  });
  // 页名换算时同步更新同 id 的新书目对象引用，并将正在播放的播放器原位切换到新页对象。
  function remap(id: BookId, map: ReadonlyMap<PageName, PageName | null>): void {
    const book = ctx.books.get(id);
    const to = (name: PageName): PageName | null => (map.has(name) ? (map.get(name) ?? null) : name);
    const fit = (e: QueueEntry): QueueEntry | null => {
      if (e.book.id !== id) return e;
      const name = to(e.name),
        b = book ?? e.book;
      return name == null ? null : name === e.name && b === e.book ? e : { book: b, name };
    };
    fav.sync(
      (list) => mapItems(list, fit),
      (b) => (b === id ? map : undefined),
    );
    const items = mapItems(Q.items, fit),
      p = S.track;
    let moved = false;
    if (p && p.book.id === id) {
      const name = to(p.page.name),
        b = book ?? p.book,
        page = name == null ? null : b.pages.find((x) => x.name === name);
      if (page && (page !== p.page || b !== p.book)) {
        p.book = b;
        p.page = page;
        p._line = null;
        moved = true;
      }
    }
    if (items !== Q.items) setItems(items);
    if (moved) ctx.emit('media', 'track');
  }
  const touches = (book: Book): boolean => Q.items.some((e) => e.book === book);
  ctx.on('marks', (book) => touches(book) && emit('list'));
  ctx.on('synced', (book, keys) => {
    if (touches(book) && keys.some((k) => k === 'bookmarks' || k === 'pages')) emit('list');
  });

  const describe = (p: MediaPlayer | null): QueueTrackInfo | null =>
    p ? { book: p.book, page: p.page, kind: p.kind, playing: on(p), by: p.by ?? 'user' } : null;
  ctx.media.queue = {
    items() {
      const p = S.track,
        F = filter(),
        marks = new Map<Book, PageMarkMap>(),
        merging = !!ctx.media.merge.on,
        out = [];
      for (const e of Q.items) {
        const i = indexOf(e.book, e.name),
          page = i < 0 ? null : e.book.pages[i];
        if (!playable(page)) continue;
        const kind = pageKind(page) as MediaKind,
          m = marksOf(e.book, marks).get(i);
        const current = !!p && p.book === e.book && p.page.name === e.name;
        out.push({
          book: e.book,
          page,
          kind,
          current,
          filtered: !passes(F, kind, m?.n ?? 0),
          join: merging ? ctx.media.merge.join(e.book, page) : null,
          marks: markKind(m),
        });
      }
      return out;
    },
    track: () => describe(S.track),
    playing: () => !!S.track && on(S.track),
    play(item, { time } = {}) {
      if (!item?.book || !item.page) return;
      const p0 = S.find(item.book, item.page),
        tm = time ?? (p0 ? null : S.resume(item.book, item.page));
      const p = playAt(item.book, item.page, { time: tm, play: true });
      if (p) ensure(p);
    },
    toggle() {
      const p = S.track;
      if (!p) return;
      if (on(p)) S.pause(p);
      else {
        if (ctx.transport.running && p.by === 'scroll') ctx.transport.stop();
        p.by = 'user';
        start(p);
      }
    },
    step,
    prev: () => step(-1),
    next: () => step(1),
    canStep,
    remove,
    addBook,
    locate,
    toEdge: (item, edge) => toEdge(item, edge, false),
    bookToEdge: (item, edge) => toEdge(item, edge, true),
    arrangeBooks,
    arrangeFiles,
    clear,
    remap,
    get scope() {
      return pref.scope;
    },
    get types() {
      return [...pref.types];
    },
    get marked() {
      return pref.marked;
    },
    filtering: () => filtering(filter()),
    setScope: (v) => setPref('scope', v),
    setTypes: (v) => setPref('types', v),
    setMarked: (b) => setPref('marked', !!b),
    favorites: fav.api,
  };
  function routeItems(): MediaFileRef[] {
    const ok = oks(),
      out: MediaFileRef[] = [];
    Q.items.forEach((e, k) => {
      if (ok[k]) out.push({ book: e.book, page: pageOf(e)! });
    });
    return out;
  }
  function playItem(
    book: Book,
    page: Page,
    opts: { time?: Seconds | null; play?: boolean; hop?: boolean } = {},
  ): MediaPlayer | null {
    const { time = null, play = true, hop = false } = opts;
    const p = playAt(book, page, { time, play, hop });
    if (p) ensure(p);
    return p;
  }
  Object.assign(S, { proceed, ensure, routeItems, playItem });
  merge(ctx, S);
}
