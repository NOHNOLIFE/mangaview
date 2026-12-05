// 步进机：自动滚动与 W / S、↑ / ↓ 共用推进逻辑，经 ctx.motion 驱动位置与焦点。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Page } from '../types/model.ts';
import type { PlayMode } from '../types/prefs.ts';
import type { FullMediaStop, PageSpan } from '../core/engine.ts';
import { avOf } from '../core/model.ts';
import { travel, stopsOf, stride, chained, parked, leaving, DWELL, WAIT } from '../core/engine.ts';

export type MediaRunState = 'wait' | 'playing' | 'done' | 'failed' | 'away' | 'paused';
export interface MediaRun {
  playable(page: Page): boolean;
  first(): Page | null;
  play(page: Page, by?: 'scroll' | 'walk', fresh?: boolean): void;
  busy(): boolean;
  state(page: Page): MediaRunState;
  pause(): void;
}
export interface ScrollGeometry {
  book: Book;
  H: number;
  lo: number;
  hi: number;
  mode: PlayMode;
  stops: FullMediaStop[];
}
export interface WalkerOptions {
  dir?: number;
  auto?: boolean;
  speed: (H: number) => number;
  ended?: () => void;
  stopped?: () => void;
}
export interface Walker {
  tick(now: number): void;
  press(): void;
  ended(page: Page): void;
  go(y: number): void;
  first(instant?: boolean): void;
  goto(i: number): void;
  hold(i: number): void;
  readonly playing: Page | null;
  readonly arriving: number | null;
  reset(): void;
  halt(): void;
}
interface ParkedMedia {
  book: Book;
  i: number;
  page: Page;
  since: number;
  until: number;
  play: boolean;
}

const runOf = (ctx: Ctx): MediaRun => ctx.media.run;

export const QUIET = 250;

export function docks(
  ctx: Ctx,
  book: Book,
  mode: PlayMode = ctx.transport.mode,
  fold = book === ctx.current,
): (i: number) => boolean {
  if (mode === 'comic') return () => false;
  const run = runOf(ctx);
  return (i) => run.playable(book.pages[i]) && !(fold && ctx.fold.hidden(i));
}
export function geometry(
  ctx: Ctx,
  book: Book | null = ctx.current,
  mode: PlayMode = ctx.transport.mode,
): ScrollGeometry | null {
  const starts = ctx.view.panes[0].starts,
    H = ctx.main.clientHeight;
  if (!book || !H || starts.length !== book.pages.length + 1) return null;
  const lo = H / 2,
    hi = Math.max(lo, ctx.view.height - H / 2),
    ok = docks(ctx, book, mode),
    pages: PageSpan[] = [];
  for (const i of avOf(book)) if (ok(i)) pages.push({ i, top: starts[i], bottom: starts[i + 1] });
  return { book, H, lo, hi, mode, stops: stopsOf(pages, lo, hi) };
}

// 跨越两次按键记录上次落点（分辨书首/尾多媒体夹同处），需焦点仍在它上面才算，否则离开再回来会误跳过。
let landed: { book: Book; i: number } | null = null,
  going: { book: Book; i: number; dir: number } | null = null;

export function walker(
  ctx: Ctx,
  { dir = 1, auto = false, speed, ended = () => {}, stopped = () => {} }: WalkerOptions,
): Walker {
  const own = auto ? 'auto' : 'walk',
    by: 'scroll' | 'walk' = auto ? 'scroll' : 'walk',
    motion = ctx.motion,
    run = (): MediaRun => runOf(ctx);
  let prev: number | null = null,
    quiet = 0,
    moves: number | null = null,
    leave: number | null = null,
    on: ParkedMedia | null = null,
    arriving: number | null = null,
    eager = false,
    shifted = false;
  const last = (geo: ScrollGeometry): number | null =>
    landed?.book === geo.book && ctx.media.focus()?.i === landed.i ? landed.i : null;
  function reach(geo: ScrollGeometry, r: { i: number; to: number }, now = performance.now()): void {
    const book = geo.book,
      g = auto ? null : { book, i: r.i, dir };
    let live = true;
    motion.to(r.to - geo.H / 2, {
      focus: r.i,
      owner: own,
      now,
      done: () => settle(book, r.i),
      cancel: (why) => {
        live = false;
        if (arriving === r.i) arriving = null;
        if (g && going === g) going = null;
        if (why !== 'taken') quiet = performance.now() + QUIET;
      },
    });
    // 运动器可能已同步到位（settle 已调用）
    if (live && motion.sliding && motion.owner === own) {
      arriving = r.i;
      if (g) going = g;
    }
  }
  function settle(book: Book, i: number): void {
    const now = performance.now();
    arriving = null;
    if (!auto) {
      going = null;
      landed = { book, i };
    }
    if (book !== ctx.current) return;
    const page = book.pages[i],
      play = ctx.transport.mode !== 'comic' && (auto || !run().busy());
    on = { book, i, page, since: now, until: auto || eager ? now : now + DWELL, play: auto && play };
    eager = false;
    shifted = false;
    leave = null;
    if (play) run().play(page, by, true); // 新落入页在折叠规则生效时强制从头播
  }
  function depart(geo: ScrollGeometry, i: number, now: number): void {
    on = null;
    leave = i;
    const c = motion.here().y + geo.H / 2,
      r =
        geo.mode === 'media'
          ? stride({ mode: 'media', c, dir, stops: geo.stops, leave: i })
          : chained(geo.stops, i, undefined, dir);
    if (r && r.type !== 'end' && r.type !== 'scroll') return reach(geo, r, now);
    if (r?.type === 'end' && auto) ended();
  }
  function watch(now: number, book: Book): void {
    if (!on) return;
    const s = run().state(on.page) ?? 'away';
    if (s === 'playing' || (s === 'wait' && now - on.since < WAIT)) return;
    if (s === 'paused') return stopped();
    after(s, now, book);
  }
  function after(s: MediaRunState, now: number, book: Book | null): void {
    if (!on) return;
    if (s === 'done' && ctx.transport.loop === 'file') {
      on.since = now;
      return run().play(on.page, by);
    }
    const i = on.i;
    on = null;
    if (s === 'away' || book !== ctx.current) return; // 被滚出视窗（用户挪动）：由新位置接着走
    const geo = geometry(ctx, book);
    if (geo) depart(geo, i, now);
  }
  function tick(now: number): void {
    const dt = prev == null ? 0 : now - prev;
    prev = now;
    const book = ctx.current;
    if (!book || arriving != null) return;
    const h = motion.here();
    if (moves != null && h.moves !== moves) {
      if (auto) quiet = now + QUIET;
      if (on) shifted = true;
    }
    moves = h.moves;
    if (motion.sliding && motion.owner !== own) {
      if (auto) quiet = now + QUIET; // 别的跳转正在滑：等它滑完
      return;
    }
    if (on?.play) return watch(now, book);
    const geo = geometry(ctx, book);
    if (!geo) return;
    const c = h.y + geo.H / 2;
    if (on) {
      if (now < on.until) return;
      // 被挪过位置时改按新位置判断
      const i = shifted ? parked(geo.stops, c, last(geo)) : on.i;
      on = null;
      if (i != null) return depart(geo, i, now);
    }
    if (auto && now < quiet) return;
    if (leave != null && !leaving(geo.stops, leave, c)) leave = null;
    const r = stride({
      mode: geo.mode,
      c,
      d: travel(speed(geo.H), dt),
      dir,
      lo: geo.lo,
      hi: geo.hi,
      stops: geo.stops,
      leave,
    });
    if (r.type === 'land') return reach(geo, r, now);
    if (r.type === 'scroll') {
      motion.cruise(r.to - geo.H / 2, now, own);
      moves = motion.here().moves;
    } else if (auto) ended();
  }
  function press(): void {
    const geo = geometry(ctx);
    if (!geo) return;
    if (going?.book === geo.book && motion.sliding && motion.owner === 'walk') {
      const g = going,
        r =
          geo.mode === 'media'
            ? stride({
                mode: 'media',
                c: geo.stops.find((s) => s.i === g.i)?.at ?? -Infinity,
                dir,
                stops: geo.stops,
                leave: g.i,
              })
            : chained(geo.stops, g.i, undefined, dir);
      if (r && r.type !== 'end' && r.type !== 'scroll') return reach(geo, r);
      if (g.dir === dir && motion.goal != null) {
        // 同方向接管现有滑动，速度不断开，到位后不停留
        motion.to(motion.goal, {
          focus: g.i,
          owner: own,
          done: () => settle(geo.book, g.i),
          cancel: (why) => {
            if (arriving === g.i) arriving = null;
            if (going === g) going = null;
            if (why !== 'taken') quiet = performance.now() + QUIET;
          },
        });
        arriving = g.i;
        going = g;
        eager = true;
        return;
      }
      leave = g.i;
      going = null;
      motion.stop('walk');
      return;
    }
    const i = parked(geo.stops, motion.here().y + geo.H / 2, last(geo));
    if (i != null) depart(geo, i, performance.now());
  }
  return {
    tick,
    press,
    ended(page) {
      if (!on?.play || on.page !== page) return;
      after(run().state(page) === 'failed' ? 'failed' : 'done', performance.now(), ctx.current);
    },
    go(y) {
      let live = true;
      const off = (): void => {
        live = false;
        if (arriving === -1) arriving = null;
      };
      motion.to(y, {
        owner: own,
        done: off,
        cancel: (why) => {
          off();
          if (why !== 'taken') quiet = performance.now() + QUIET;
        },
      });
      if (live && motion.sliding) arriving = -1;
    },
    first(instant = false) {
      const geo = geometry(ctx);
      if (!geo) return;
      const r = stride({ mode: 'media', c: -Infinity, dir: 1, stops: geo.stops });
      if (r.type !== 'land') return ended();
      if (instant) motion.to(r.to - geo.H / 2, { owner: own, instant: true });
      reach(geo, r);
    },
    goto(i) {
      const geo = geometry(ctx);
      if (!geo) return;
      const s = geo.stops.find((s) => s.i === i),
        to =
          s?.at ??
          Math.min(geo.hi, Math.max(geo.lo, (ctx.view.panes[0].starts[i] + ctx.view.panes[0].starts[i + 1]) / 2));
      on = null;
      leave = null;
      reach(geo, { i, to });
    },
    hold(i) {
      const book = ctx.current;
      if (!book) return;
      on = { book, i, page: book.pages[i], since: performance.now(), until: 0, play: true };
      run().play(on.page, by);
    },
    get playing() {
      return on?.play ? on.page : null;
    },
    get arriving() {
      return arriving;
    },
    reset() {
      on = null;
      arriving = null;
      leave = null;
      moves = null;
      prev = null;
      quiet = 0;
    },
    halt() {
      if (arriving != null) motion.stop(own);
      arriving = null;
      on = null;
    },
  };
}
