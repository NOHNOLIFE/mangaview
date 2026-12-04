// 播放列表（后台播放的列表，ctx.media.queue）与收藏列表。规则在 core/playlist.ts。
// - 列表：有序的项（书 + 文件，可以跨多本书），一个窗口一份，只在内存里（临时列表）。只收视频、音频，记为播不了的不显示、不接续。
// - 替换（列表换成某本书的全部可播放视频、音频，按页序）：以任何方式开始播放一个不在列表里的文件（ensure：driver.ts 在阅读区点击、
//   文件栏的播放键、空格，play 一个不在列表里的项）；跨书接续或切换进入一本不在列表里的书；载入收藏列表（换成收藏的内容）。
//   开始播放已在列表里的文件、切换循环范围、过滤、暂停 / 继续、列表内切换都不改列表；自动滚动播放的媒体不读写列表，自动播放的视频只在播完接续时并入（不在列表里就换成它所在的书）。
// - 追加：addBook(书) 把这本书可播放的视频、音频按页序接到列表末尾，已在列表里的不重复；不播放、不改变当前曲目。
// - 书被删除（单本、批量、清空、别的窗口删除）：列表与收藏列表里这本书的项一并去掉；正在播放它的内容（含虚拟书里来自它的页）时停止并释放。
// - 移除：remove(项) 从列表删掉它；移除的是当前曲目时切到它后面最近的可接续项（后面没有时从头找；保持播放或暂停），
//   没有可接续项时停止播放并取消当前曲目（文件栏回到阅读焦点所在的页）。
// - 整理顺序与置顶 / 置底（一次性，同书架的「整理顺序」；之后顺序保持）在 queuesort.ts：整理书的顺序、整理文件顺序（按时间的先读盘）、置顶 / 置底，
//   都只改顺序：当前曲目与播放状态不变，算作在列表基础上的改动（当前收藏标「已修改」）。
// - 空白列表（clear）：清空列表、脱离当前收藏；后台播放的当前曲目停止并取消（文件栏回到阅读焦点所在的页）。
// - 过滤：类型（音频、视频，可多选，全不选即不限）与「只含书签」（文件上至少有一个书签）。被过滤的项留在列表里、标记为已过滤：
//   接续、上一个 / 下一个跳过它们，仍然可以直接点它播放、移除、定位。
// - 时间范围：项的页带 a / b 时（页记录，core/timeline.ts clipOf）只播这一段：从头（head）与单文件重播都从 a 起，播到 b 即播完、接续（sections.ts），
//   起播的位置落在范围内（S.resume）。播放列表里带范围的项在文件名后显示范围（decklist.ts）。
// - 接续（proceed，order.ts finished 对后台播放的当前曲目调用）：按循环范围（afterEnd）：单文件重播（合并进度条开着且它在某个合并段里时
//   改为循环当前合并段：接着段内的下一项，段尾回到段首，merge.ts S.mergeNext）；列表播完末项回到第一项；
//   跨书在列表播完后取阅读列表（ctx.readingList，与上一本 / 下一本一致）里末项所在书的下一本有可接续媒体的书（最后一本之后回到第一本）：
//   它的项已在列表里时跳到列表里它的第一个可接续项，列表不变；否则列表换成那本书。下一项从头（带时间范围的从范围的起点）播放，
//   画面留在原来的显示位置；原曲目正在眼前时正文跟到下一项（follow.ts），否则不滚动、不跳转；下一项不在正文里时播放器不经正文建出、停放（track.ts）。窗口转入后台时照常接续。
// - 上一个 / 下一个（step）：在列表里按顺序移动、跳过被过滤的项，保持播放或暂停，从头（带时间范围的从范围的起点）开始。在列表两端：单文件、列表范围首尾相接；
//   跨书范围进入阅读列表里首项所在书的上一本（它的最后一个可接续项）/ 末项所在书的下一本（第一个），已在列表里就不替换（同接续）。
//   当前曲目不在列表里（如自动滚动播放的）时先把列表换成它所在的书。
// - 运行时类偏好（ctx.prefs.runtime：各窗口独立，「还原默认设置」重置）：循环范围 'playScope'（'file' 单文件 | 'list' 列表〔默认〕| 'books' 跨书，
//   都循环）、类型 'playTypes'（'audio' / 'video' 的子集，空为不限，默认不限）、只含书签 'playMarked'（默认关）。
//   它们的按钮和列表本身在播放器面板里。
// - 收藏列表（queuefav.ts）：存在 localStorage 的 'playlists'，与书架预设、搜索预设是同一种交互（开发文档 guide/ui/interaction.md「预设行为一致」）；
//   列表被整体替换（换成某本书、跨书换书、载入另一个收藏）或清空（空白列表）时脱离当前收藏（setItems 的 whole）。
//
// 接口 ctx.media.queue（列表界面只调用它）：
// - items() → [{book, page, kind, current, filtered, join, marks}]：列表的项，按列表顺序（播不了的不在其中）。book 所在的书、page 文件（页对象）、
//   kind 'video' | 'audio'、current 是当前曲目、filtered 被过滤、marks 书签情况：'none' 没有 | 'mark' 有书签，
//   join 与生效列表里前 / 后一项在同一个合并段里（'up' | 'down' | 'both'，合并关着为 null，merge.ts join）。
// 合并进度条（ctx.media.merge，merge.ts，由这里装配）：给它生效的列表 S.routeItems() → [{book, page}]（路线：播得了、没被过滤）
// 与 S.playItem(书, 页, {time, play, hop})（播放某一项，不在列表里时替换列表）；playAt 优先用它预备好的播放器（S.takeWarm）。
// - track() → 当前曲目 {book, page, kind, playing, by}（by：'user' 后台播放 | 'scroll' 自动滚动 | 'auto' 自动播放）或 null；playing() → 是否在播放（含等着播放）。
// - play(item, {time?}?)：后台播放该项（item 为 {book, page}，可以是别的书里的；不跳转、不滚动；不在列表里时替换列表）。从 time 秒开始，
//   省略时从记住的位置开始；成为当前曲目，画面留在原来的显示位置。toggle()：当前曲目的播放 / 暂停。
// - step(d) / prev() / next()：上一个 / 下一个（见上）；canStep(d) 有没有可切换的项（跨书范围在列表一端时，阅读列表里有别的书即为真，不逐本查找）。
// - remove(item)：从列表移除（见上）。addBook(book) → 追加的项数（见上；都已在列表里时为 0）。
// - remap(书 id, Map(旧页名 → 新页名 | null))：启用新文件包后的页名换算：列表与收藏列表里这本书的项换成新页名，换算为 null 的去掉，表里没有的不变；
//   正在播的是这本书的文件时，播放器换到新页上照常播放。
// - toEdge(item, 'top' | 'bottom')：置顶 / 置底（在它所在的一段之内）；bookToEdge(item, 'top' | 'bottom')：item 所在的一段整个移到列表最前 / 最后。
// - arrangeBooks('nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'shelf')、arrangeFiles('nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'pages')：
//   整理顺序（见上）。以上都返回是否改了顺序（arrangeBooks / arrangeFiles 返回 Promise：按时间的先读盘）。
// - clear()：空白列表（见上），返回是否有变化。
// - locate(item?)：正文跳到该项（默认当前曲目）所在的页并居中、落焦，必要时切书；不播放、不改变当前曲目。界面的「定位」经 ctx.media.follow.locate（播放器模式里先退出）。
// - scope / setScope(v)、types / setTypes(数组)、marked / setMarked(b)：读写偏好；filtering() 有没有过滤生效（类型或只含书签）。
// - favorites：收藏列表的接口（queuefav.ts 文件开头）。
// 事件：ctx.emit('queue', key)：'list' 列表的内容、顺序或项的状态变了（替换、追加、移除、整理顺序、清空、过滤变化、列表里的书的书签或页变化、书被删除）；
// 'scope' / 'types' / 'marked' 偏好变了；'favorites' 收藏列表或当前收藏变了（本窗口或别的窗口）。
// 当前曲目变了是 ctx.emit('media', 'track')，播放 / 暂停 'state'，当前曲目的时间 'time'（当前曲目不一定是文件栏显示的文件，见 core/selection.ts fileTarget），画面的显示位置 'display'。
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
  const Q: { items: QueueEntry[] } = { items: [] }; // 项 {book, name}（name 为页名），按列表顺序
  const emit = (key: QueueEventKey): void => ctx.emit('queue', key);

  // ---- 偏好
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
  const pref = {} as QueuePref; // 下面的循环按各字段的 norm 补齐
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
    if (field !== 'scope') emit('list'); // 过滤变了：各项的「被过滤」随之变化，列表内容不变
  }
  const filter = () => ({ types: pref.types, marked: pref.marked });

  // ---- 项与页：项按页名指称（页对象会随刷新、别的窗口的改动换掉），页序号按书缓存，书的页变了（换了数组或原地重排）即重建。
  interface Slot {
    pages: Page[];
    n: number;
    at: Map<PageName, number>;
  }
  type PageMarkMap = Map<number, { n?: number }>;
  const slots = new WeakMap<Book, Slot>(); // 书 → {pages, n, at: Map(页名 → 页序号)}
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
  // 一本书的全部可播放视频、音频（按页序）。
  const entriesOf = (book: Book): QueueEntry[] =>
    mediaOf(book.pages.map(pageKind), (i) => !playable(book.pages[i])).map((i) => ({ book, name: book.pages[i].name }));
  // 书签汇总（marks/list.ts pageMarks：页序号 → {n, …}），一次调用里每本书只算一次。
  const marksOf = (book: Book, cache: Map<Book, PageMarkMap>): PageMarkMap => {
    let m = cache.get(book);
    if (!m) cache.set(book, (m = ctx.marks.pages(book) as PageMarkMap));
    return m;
  };
  // 每项是否可接续：播得了、没有被过滤。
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
  // 当前曲目在 items 里的位置；不在其中（播不了的不列入）时按页序放在它所在书的项之间（如 1.5：第 1、2 项之间）。
  function place(p: MediaFileRef, items: QueueEntry[] = Q.items): number {
    const k = at(p, items);
    if (k >= 0) return k;
    const i = indexOf(p.book, p.page.name),
      j = items.findIndex((e) => e.book === p.book && indexOf(e.book, e.name) > i);
    return (j < 0 ? items.length : j) - 0.5;
  }
  // 换掉列表的内容：whole 为整体替换（换成某本书、跨书换书；载入收藏另行处理）时脱离当前收藏，否则（追加、移除）是在它基础上改动。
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
  // 从头开始的时间：带时间范围的页是范围的起点，否则 0。
  const head = (page: Page): number => clipOf(page)?.a ?? 0;

  // ---- 播放某个文件（不跳转）：有播放器就用它，否则不经正文建一个（停放，track.ts）。成为当前曲目，保持显示位置。
  function playAt(
    book: Book | null | undefined,
    page: Page | null | undefined,
    { time = null, play = true, hop = false }: { time?: Seconds | null; play?: boolean; hop?: boolean } = {},
  ): MediaPlayer | null {
    if (!book || !page) return null;
    const kind = pageKind(page);
    if (kind !== 'video' && kind !== 'audio') return null;
    // 合并进度条预备好的播放器（merge.ts）：已挂源、定位到起点，直接用。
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
    if (S.track === p && from !== p) S.trail(from); // 换了曲目：原曲目正在眼前、正文没有在滚动时，正文跟到新曲目（follow.ts）
    if (play) start(p);
    else if (S.track === p && p.state === 'ready' && !p.el.paused) S.pause(p);
    return p;
  }
  function go(k: number, play: boolean): MediaPlayer | null {
    const e = Q.items[k],
      page = e && pageOf(e);
    return page ? playAt(e.book, page, { time: head(page), play, hop: play }) : null;
  }

  // ---- 播完之后（order.ts finished，后台播放的当前曲目）
  function proceed(p: MediaPlayer) {
    if (p !== S.track) return;
    if (at(p) < 0) replace(p.book);
    // 合并进度条开着、循环范围为单文件：循环当前合并段（段内的下一项，段尾回到段首；merge.ts）。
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
  // 跨书（d 为 1 下一本、-1 上一本）：从列表末项 / 首项所在的书起，取阅读列表里下一本 / 上一本有可接续媒体的书（两端相接，可能回到它自己）。它的项已在列表里时切到列表里它的第一个 / 最后一个可接续项，列表不变；否则列表换成那本书。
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

  // ---- 上一个 / 下一个。当前曲目不在列表里时按它所在的书的列表算（切换时再替换）。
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

  // ---- 移除、定位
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
  // 没有可接续的项：停止播放、取消当前曲目（自动滚动正在播它时一并停止自动滚动）。
  function end(p: MediaPlayer): void {
    if (ctx.transport.running && p.by === 'scroll') ctx.transport.stop();
    if (on(p)) S.pause(p);
    S.stop();
  }
  function locate(item?: MediaFileRef | null): void {
    const it = item ?? (S.track && { book: S.track.book, page: S.track.page });
    if (!it?.book || !it.page) return;
    const { book, page } = it;
    const away = book !== ctx.current; // 跨书：直接到位
    if (away) ctx.select(book);
    if (ctx.current !== book) return;
    const jump = () => {
      const i = pageList(book).indexOf(page),
        starts = ctx.view.panes[0].starts;
      if (ctx.current !== book || i < 0) return true;
      if (starts.length !== book.pages.length + 1) return false;
      if (S.full) S.leaveFull();
      ctx.motion.to({ i, f: 0.5 }, { focus: i, owner: 'locate', instant: away }); // 单书内滑过去（reader/motion.ts）
      return true;
    };
    if (!jump()) requestAnimationFrame(jump);
  }

  // ---- 整理顺序、置顶 / 置底（queuesort.ts）与收藏列表（queuefav.ts）：都在列表的基础上工作。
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
  // 空白列表：清空列表并脱离当前收藏；后台播放的当前曲目随之停止、取消（自动滚动、自动播放的媒体不读写列表，不受影响）。返回是否有变化。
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

  // ---- 列表里的书变了。
  // 按 fit 换算各项（返回 null 的去掉，换算后重复的只留第一个）；没有变化时返回原数组。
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
  // 当前曲目是不是已删除的书的内容：它所在的书没了，或它是虚拟书里来自一本已删除的书的页。
  const lost = (p: MediaPlayer): boolean =>
    !ctx.books.has(p.book.id) || (!!p.page.ref && !ctx.books.has(p.page.ref.book));
  // 'books'（本窗口删除单本 / 批量 / 清空、别的窗口删除时都会派发，shelf/remove.ts、core/books.ts）：被删除的书的项移除，
  // 同一 id 换了书目对象的项跟上新对象；收藏列表里被删除的书的项一并去掉（queuefav.ts sync）；
  // 当前曲目是被删除的书的内容时停止播放、取消当前曲目（停放的播放器随之释放，track.ts）。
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
  // 页名换算（启用新文件包后，ctx.media.queue.remap）：这本书的项换成新页名（换算为 null 的去掉，表里没有的不变），并跟上同 id 的新书目对象；
  // 收藏列表同样换算。正在播的项：播放器换到新书目里新页名的页上，照常播放（之后正文按新页表重开时由 stage.ts host 接回）。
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
      // 沿用记忆（已有播放器的从它的位置；带时间范围的页，记忆落在范围外时从范围的起点开始，S.resume）。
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
  // 合并进度条（merge.ts）用：生效的列表（路线：播得了、没被过滤，按列表顺序）[{book, page}]；
  // 播放某一项（不跳转；不在列表里时替换列表）。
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
