import type { Book, Bookmark, Page, ReadingAnchor, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { Here } from '../core/recent.ts';
import type { HerePos, MarkHideFn, MarkItem, MarkPos, MarkRef, MediaTargetPos } from './types.ts';
import type { MarksShared, MediaPlayer } from './bookmarks.ts';
import { at, point, pageKind, clipEnd } from '../core/model.ts';
import { recent } from '../core/recent.ts';
import { isMedia, key, list, cached } from './list.ts';
import { say, sayKey as _sayKey } from '../ui/dom.ts';

const sayKey = _sayKey as (key: string, ms?: number) => void;

interface MarksReaderView {
  single: boolean;
  panes: Array<{ starts: number[] }>;
  top: number;
  anchor(): ReadingAnchor | null;
  stripH(page: Page): number;
}
interface MarksMotion {
  goal: number | null;
  to(pos: { i: number; f: number }, opts?: { focus?: number; owner?: string }): number | null | undefined;
}
interface PlayerApiMethods {
  time(p: MediaPlayer): number | null | undefined;
}
interface KeyPress {
  code: string;
  d: 1 | -1;
  sec: boolean;
  done: boolean;
  show?: ReturnType<typeof setTimeout>;
  add?: ReturnType<typeof setTimeout>;
}

// 书签的数据操作：按阅读位置添加书签、删除、
// 跳转（F / Enter 短按、长按添加；总控栏的循环不是跨书循环时只在本书内；跳过去即落焦到那一页，ctx.media.land；所在页被折叠的书签跳过），
// 以及最近书签（规则见 core/recent.ts）。「标记范围」（长按 Shift+F / Shift+Enter 与各入口）经 markRange 交给 ctx.range；
// 标记位置（target，同「添加书签」）、跳转（seat）也给 ctx.range 与「在原书中显示」（origin.ts）用。
const SHOW = 150,
  ADD = 550,
  NEAR = 2; // NEAR：同一媒体这么多秒内已有书签即视为已存在
export function install(ctx: Ctx, S: MarksShared): void {
  const { main, view, t, fmt } = ctx;
  const rview = view as unknown as MarksReaderView;
  const motion = (): MarksMotion => ctx.motion as unknown as MarksMotion;
  const playerApi = (): PlayerApiMethods => ctx.player.api as unknown as PlayerApiMethods;
  function starts(): number[] | null {
    const s = rview.panes[0].starts,
      b = ctx.current;
    return b?.pages.length && s.length === b.pages.length + 1 ? s : null;
  }
  // 屏幕中心所在的图与图内位置（view.anchor() 在书首返回 null，这里不能用）。
  // 单文件模式下取 view.anchor()（该页在长条里的位置，h 为长条里的高度），退出单文件模式后书签仍指向同一处。
  function here(): HerePos | null {
    const s = starts(),
      book = ctx.current;
    if (!s || !book) return null;
    if (rview.single) {
      const a = rview.anchor(),
        i = a ? book.pages.findIndex((p) => p.name === a.name) : -1;
      return i < 0 || !a ? null : { i, f: a.f, page: a.name, h: rview.stripH(book.pages[i]) };
    }
    const { i, f } = at(s, rview.top + main.clientHeight / 2);
    return { i, f, page: book.pages[i].name, h: s[i + 1] - s[i] };
  }
  // 添加书签的位置：有书签作用的媒体（ctx.media.here：当前曲目在本书且中线在视窗内时是它，否则阅读焦点所在的媒体；
  // 从壳上的按钮添加时是那个播放器）时为它的当前播放时间；否则阅读焦点是图片时为屏幕中央的图片位置（视窗中线），
  // 焦点是播放不了的媒体、中央不是图片时不添加。
  function target(
    player: MediaPlayer | null = ctx.media.here() as MediaPlayer | null,
  ): HerePos | (MediaTargetPos & { player: MediaPlayer }) | null {
    const book = ctx.current;
    if (!book) return null;
    if (player && player.book === book) {
      const i = (book.pages as Page[]).indexOf(player.page);
      if (i >= 0)
        return { i, page: player.page.name, t: Math.round((playerApi().time(player) || 0) * 1000) / 1000, player };
    }
    const h = here(),
      f = ctx.media.focus();
    return h && pageKind(book.pages[h.i]) === 'image' && (!f || f.kind === 'image') ? h : null;
  }
  // 书签作用的媒体所在的页与播放时间（媒体书签按时间比较前后）。
  function mediaNow(): { i: number; t: Seconds } | null {
    const p = ctx.media.here() as MediaPlayer | null,
      b = ctx.current;
    if (!p || !b || p.book !== b) return null;
    const i = (b.pages as Page[]).indexOf(p.page);
    return i < 0 ? null : { i, t: playerApi().time(p) || 0 };
  }
  // 书签相对阅读位置的前后：返回比较函数，>0 在后，<0 在前，0 视为就在这里。当前媒体里的书签按播放时间比较，其余按画面位置（媒体页取其中线）。
  function cursor(): ((x: MarkItem) => number) | null {
    const s = starts();
    if (!s) return null;
    const y = (motion().goal ?? rview.top) + main.clientHeight / 2, // 正在滑向书签时按目标算
      m = mediaNow(),
      page = at(s, y).i;
    return (x) => {
      if (m && x.i === m.i && isMedia(x.bm)) return x.bm.t > m.t + 0.5 ? 1 : x.bm.t < m.t - 0.5 ? -1 : 0;
      if (rview.single) return Math.sign(x.i - page); // 单文件模式：同一页的书签都算"就在这里"
      const py = point(s, { i: x.i, f: isMedia(x.bm) ? 0.5 : x.bm.f });
      return py > y + 2 ? 1 : py < y - 2 ? -1 : 0;
    };
  }
  S.last = null; // 最近一次跳到的书签：滚动位置被夹住（书首 / 书尾）时仍能接着跳下一个。
  // 跳到书签并落焦到那一页。媒体书签：把该媒体滚到视窗中央，定位到书签时间，不改变播放状态（见 media/media.ts goto）。
  // 经运动器滑过去（ctx.motion，先落焦再滑动；跨书时直接到位），返回目标的视窗顶部。
  function seat(i: number, m: MarkPos | Bookmark): number {
    const book = ctx.current,
      y = motion().to(isMedia(m) ? { i, f: 0.5 } : { i, f: m.f }, { focus: i, owner: 'mark' }) ?? rview.top;
    if (isMedia(m) && book) ctx.media.goto(book, book.pages[i], m.t);
    return y;
  }
  function go(x: MarkItem): void {
    const y = seat(x.i, x.bm);
    S.last = { id: x.bm.id, top: y, book: ctx.current, t: isMedia(x.bm) ? x.bm.t : null };
    S.markDock();
    S.reveal();
  }
  // 刚跳到的书签：滚动位置没变，媒体书签还要求播放时间仍在它附近（播放了一会儿就按当前时间重新找）。
  const repeat = (book: Book): boolean =>
    !!S.last &&
    S.last.book === book &&
    Math.abs((motion().goal ?? rview.top) - S.last.top) < 2 &&
    (S.last.t == null || Math.abs((mediaNow()?.t ?? S.last.t) - S.last.t) < 1.5);
  // 跳到某本书的某个书签；不是当前书时先打开那本书（select 会先恢复它的阅读位置，同一帧内再跳转）。
  function goTo(book: Book, x: MarkItem): void {
    if (book !== ctx.current) ctx.select(book);
    if (ctx.current === book && starts()) go(x);
  }
  // d=1：下一个书签，到末尾回到第一个；d=-1（Shift）：上一个，到开头回到最后一个。所在页被折叠的书签跳过。
  // order：参与的书，按阅读列表的顺序（书架书签栏常驻且循环为跨书时用；当前书不在其中、或只在本书内跳转时是 [当前书]）；
  // 当前书里位于屏幕中心之后（前）的书签，没有则依次是后面（前面）各书的书签，最后回到开头（末尾）；empty：都没有书签时提示的文案 key。
  function step(order: Book[], d: 1 | -1, empty: string): void {
    const book = ctx.current;
    if (!book) return;
    const rank = new Map((order.includes(book) ? order : [book]).map((b, i) => [b, i])),
      all = [...rank.keys()].flatMap((b) => cached(b).items.map((x) => ({ ...x, book: b }))),
      valid = all.filter((x) => x.i >= 0),
      hides = new Map<Book, MarkHideFn | null>(),
      flat = valid.filter((x) => {
        if (!hides.has(x.book)) hides.set(x.book, S.hides(x.book));
        return !hides.get(x.book)?.(x);
      });
    if (!flat.length) {
      say(t(valid.length ? 'bmAllFolded' : all.length ? 'bmAllGone' : empty));
      return;
    }
    if (!starts()) return;
    let k = repeat(book) && S.last ? flat.findIndex((x) => x.bm.id === S.last!.id) : -1;
    if (k >= 0) k += d;
    else {
      const r = rank.get(book)!,
        c = cursor()!;
      k =
        d > 0
          ? flat.findIndex((x) => rank.get(x.book)! > r || (x.book === book && c(x) > 0))
          : flat.findLastIndex((x) => rank.get(x.book)! < r || (x.book === book && c(x) < 0));
    }
    const wrap = k < 0 || k >= flat.length;
    if (wrap) k = d > 0 ? 0 : flat.length - 1;
    const x = flat[k],
      moved = x.book !== book;
    goTo(x.book, x);
    say(
      wrap
        ? t(d > 0 ? 'bmWrap' : 'bmWrapBack')
        : fmt('bmN', { n: k + 1, m: flat.length }) + (moved ? ' · ' + clipEnd(ctx.title(x.book)) : ''),
    );
  }
  async function add(player?: MediaPlayer): Promise<boolean> {
    const book = ctx.current,
      p = target(player);
    if (!book || !p) return false;
    const close = p.player
      ? (b: Bookmark) => b.page === p.page && isMedia(b) && Math.abs(b.t - p.t) < NEAR
      : (b: Bookmark) => b.page === p.page && !isMedia(b) && Math.abs(b.f - p.f) * p.h < main.clientHeight / 2;
    if (book.bookmarks.some(close)) {
      sayKey('bmExists');
      return false;
    }
    const bm: Bookmark = p.player
        ? { id: crypto.randomUUID(), page: p.page, t: p.t, created: Date.now(), name: S.fresh(book, p.page) }
        : { id: crypto.randomUUID(), page: p.page, f: p.f, created: Date.now() },
      page = book.pages[p.i];
    book.bookmarks = list({ pages: book.pages, bookmarks: [...book.bookmarks, bm] }).map((x) => x.bm);
    await ctx.persist(book);
    sayKey('bmAdded');
    changed(book);
    if (p.player && isMedia(bm)) S.shoot(book, bm, p.player).catch((e) => console.warn(e));
    else if (!p.player && !isMedia(bm))
      S.snap(book, bm, page, p, main.clientWidth, main.clientHeight).catch((e) => console.warn(e)); // 读图失败只缺缩略图，书签照常可用
    return true;
  }
  // 标记范围（长按 Shift+F / Shift+Enter、书签面板、文件行与标题行的按钮、媒体功能面板）：交给 ctx.range.mark(播放器?)（marks/range.ts：前置标记、
  // 后置标记后按 core/range.ts 的规则取出范围并打开「添加到虚拟书」）。返回它的结果，没有标记（取消）时为假。
  const markRange = (player?: MediaPlayer): Promise<boolean> | undefined => ctx.range?.mark?.(player);
  async function drop(book: Book, bm: Bookmark): Promise<void> {
    book.bookmarks = book.bookmarks.filter((b) => b !== bm);
    if (S.last?.id === bm.id) S.last = null;
    await ctx.persist(book);
    await S.dropThumb(key(book, bm));
    changed(book);
  }
  // 书签增删改后：面板、书架书签列表、缩略图栏和全屏界面（ctx.on('marks')）只更新受影响的部分。先派发（折叠等据此重算），再重画两个列表。
  // 别处派发的 'marks'（如页面排序变了，reader/sort.ts）同样重画两个列表。
  let own = false;
  function changed(book: Book): void {
    own = true;
    try {
      ctx.emit('marks', book);
    } finally {
      own = false;
    }
    redraw(book);
  }
  function redraw(book: Book): void {
    if (book === ctx.current && !S.panel.hidden) S.render();
    S.renderDock();
  }
  ctx.on('marks', (book) => {
    if (!own) redraw(book);
  });
  function jumpTo(id: string): void {
    const book = ctx.current,
      x = book && cached(book).items.find((x) => x.bm.id === id);
    if (x && x.i >= 0) go(x);
  }
  // 阅读位置（最近书签用）：视窗中心所在的页与页内位置，这一页是视频、音频时取它的当前播放时间（还没有播放器时为 0）。
  // 容差：图片加 2 像素，媒体加半秒；单文件模式下这一页上的图片书签都算。还没有版面时为 null。
  function reading(): Here | null {
    const s = starts(),
      book = ctx.current;
    if (!s || !book) return null;
    let i: number,
      f = 0,
      h = 1;
    if (rview.single) {
      const a = rview.anchor();
      i = a ? book.pages.findIndex((p) => p.name === a.name) : -1;
      if (i < 0) return null;
    } else {
      ({ i, f } = at(s, rview.top + main.clientHeight / 2));
      h = s[i + 1] - s[i];
    }
    const page = book.pages[i];
    if (pageKind(page) !== 'image') {
      const p = (ctx.player.list() as MediaPlayer[]).find((q) => q.book === book && q.page === page);
      return { i, v: (p ? playerApi().time(p) || 0 : 0) + 0.5 };
    }
    return { i, v: rview.single ? Infinity : f + 2 / Math.max(1, h) };
  }
  // 最近书签（core/recent.ts）：当前阅读位置之前最近的一项，本书前面没有时取阅读列表里前面最近一本有书签的书的最后一项。
  // order：返回参与的书（阅读列表的顺序）的函数，只在本书前面没有时才调用（跟随阅读位置时每 200ms 一次，不必每次都取全部书）；省略时只看本书（书签面板）。
  // 刚跳到的书签被夹在书首 / 书尾（滚动位置没变）时仍是它。返回 {book, id}，没有或还没有版面时为 null。
  const lineOf = (book: Book) => (book.bookmarks?.length ? cached(book).line : []);
  function nearest(order?: () => Book[]): MarkRef | null {
    const book = ctx.current;
    if (!book) return null;
    if (repeat(book) && S.last) return { book, id: S.last.id };
    const here = reading();
    return here && (recent([book], book, lineOf, here) ?? (order ? recent(order(), book, lineOf, here) : null));
  }
  // F / Enter：短按跳到下一个书签（按住 Shift 为上一个）；长按 150ms 后显示进度环，满 550ms 添加书签，按住 Shift 时标记范围。
  let press: KeyPress | null = null;
  const showHold = (state: 'fill' | 'done', sec?: boolean): void =>
    state === 'done'
      ? ctx.ring.done('check', t('bmAdded'))
      : ctx.ring.show(sec ? 'bm-section' : 'bookmark', t(sec ? 'rangeKeep' : 'bmKeep'));
  function cancel(): void {
    if (!press) return;
    clearTimeout(press.show);
    clearTimeout(press.add);
    if (!press.done) ctx.ring.hide();
    press = null;
  }
  ctx.keys.push({
    down(e) {
      if (e.key !== 'Enter' && e.key.toLowerCase() !== 'f') return false;
      e.preventDefault();
      if (e.repeat || press) return true;
      const p: KeyPress = (press = { code: e.code, d: e.shiftKey ? -1 : 1, sec: e.shiftKey, done: false });
      p.show = setTimeout(() => showHold('fill', p.sec), SHOW);
      p.add = setTimeout(() => {
        p.done = true;
        ctx.safe(async () => {
          if (p.sec) {
            ctx.ring.hide(); // 进度环让位给标记范围的提示 / 对话框
            await markRange();
          } else if (await add()) showHold('done');
          else ctx.ring.hide();
        })();
      }, ADD);
      return true;
    },
    up(e) {
      if (!press || e.code !== press.code) return;
      const p = press;
      cancel();
      // 总控栏的循环是跨书循环、且书架书签常驻时跨书跳（dock.ts nextShelf）；其余只在本书的书签之间跳。
      if (p.done) return;
      const shelf = S.pinned() && ctx.transport.loop === 'books';
      step(shelf ? S.shelfBooks() : ctx.current ? [ctx.current] : [], p.d, shelf ? S.emptyKey() : 'bmNone');
    },
    blur() {
      cancel();
    },
  });
  Object.assign(S, {
    goTo,
    add,
    markRange,
    target,
    here,
    seat,
    starts,
    drop,
    changed,
    jumpTo,
    nearest,
    cancel,
  } satisfies Partial<MarksShared>);
}
