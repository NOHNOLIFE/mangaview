import type { Book, Bookmark, Page, ReadingAnchor, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { Here } from '../core/recent.ts';
import type { HerePos, MarkHideFn, MarkItem, MarkPos, MarkRef, MediaTargetPos } from './types.ts';
import type { MarksShared, MediaPlayer } from './bookmarks.ts';
import { at, point, pageKind, clipEnd, pageList } from '../core/model.ts';
import { recent } from '../core/recent.ts';
import { isMedia, key, list, cached } from './list.ts';
import { say, sayKey } from '../ui/dom.ts';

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

const SHOW = 150,
  ADD = 550,
  NEAR = 2; // 同一媒体这么多秒内已有书签即视为已存在
export function install(ctx: Ctx, S: MarksShared): void {
  const { main, view, t, fmt } = ctx;
  const rview: MarksReaderView = view;
  const motion = (): MarksMotion => ctx.motion;
  const playerApi = (): PlayerApiMethods => ctx.player.api;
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
  function target(
    player: MediaPlayer | null = ctx.media.here() as MediaPlayer | null,
  ): HerePos | (MediaTargetPos & { player: MediaPlayer }) | null {
    const book = ctx.current;
    if (!book) return null;
    if (player && player.book === book) {
      const i = pageList(book).indexOf(player.page);
      if (i >= 0)
        return { i, page: player.page.name, t: Math.round((playerApi().time(player) || 0) * 1000) / 1000, player };
    }
    const h = here(),
      f = ctx.media.focus();
    return h && pageKind(book.pages[h.i]) === 'image' && (!f || f.kind === 'image') ? h : null;
  }
  function mediaNow(): { i: number; t: Seconds } | null {
    const p = ctx.media.here() as MediaPlayer | null,
      b = ctx.current;
    if (!p || !b || p.book !== b) return null;
    const i = pageList(b).indexOf(p.page);
    return i < 0 ? null : { i, t: playerApi().time(p) || 0 };
  }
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
  S.last = null; // 最近一次跳到的书签：滚动位置被夹住（书首 / 书尾）时仍能接着跳下一个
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
  // 播放了一会儿后按当前时间重新找，不沿用刚跳到的书签
  const repeat = (book: Book): boolean =>
    !!S.last &&
    S.last.book === book &&
    Math.abs((motion().goal ?? rview.top) - S.last.top) < 2 &&
    (S.last.t == null || Math.abs((mediaNow()?.t ?? S.last.t) - S.last.t) < 1.5);
  // 跨书时 select 会先恢复原阅读位置，同一帧内再跳转
  function goTo(book: Book, x: MarkItem): void {
    if (book !== ctx.current) ctx.select(book);
    if (ctx.current === book && starts()) go(x);
  }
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
  const markRange = (player?: MediaPlayer): Promise<boolean> | undefined => ctx.range?.mark?.(player);
  async function drop(book: Book, bm: Bookmark): Promise<void> {
    book.bookmarks = book.bookmarks.filter((b) => b !== bm);
    if (S.last?.id === bm.id) S.last = null;
    await ctx.persist(book);
    await S.dropThumb(key(book, bm));
    changed(book);
  }
  // 先派发事件让折叠等重算后再重画；own 防止自发事件触发二次重画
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
  // 容差（图片 +2px、媒体 +0.5s）；单文件模式下整页图片书签都视为已读到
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
  // order 延迟求值：跟随位置每 200ms 触发一次，仅在本书前面无书签时才取全部书
  const lineOf = (book: Book) => (book.bookmarks?.length ? cached(book).line : []);
  function nearest(order?: () => Book[]): MarkRef | null {
    const book = ctx.current;
    if (!book) return null;
    if (repeat(book) && S.last) return { book, id: S.last.id };
    const here = reading();
    return here && (recent([book], book, lineOf, here) ?? (order ? recent(order(), book, lineOf, here) : null));
  }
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
