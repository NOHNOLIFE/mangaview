// 步进机：自动滚动（reader/engine.ts，自动滚动等于替用户按住 S）与 W / S、↑ / ↓（reader/keys.ts）共用同一套推进，规则是 core/engine.ts 的 stride，
// 位置都经运动器（ctx.motion，reader/motion.ts）写入。差别只在参数：方向、速度（自动滚动按滚动速率，W / S 按 stepSpeed）、是否等媒体播完、
// 书末的处理（自动滚动交给调用方循环、跨书，W / S 停住）、别人挪动后的短暂停顿（只有自动滚动）。
// - 图片模式只匀速滚动；混合模式在图片上匀速滚动，中线进入停靠媒体即滑到它居中处（带着当前速度，不停顿），先落焦、到位后播放；
//   影音模式不匀速滚动，朝方向找下一个停靠媒体滑过去、落焦并播放。
// - 停靠媒体（stopsOf 的页）：能播放，且没有被折叠（ctx.fold.hidden）。
// - 自动滚动停在媒体上等它播完（'scroll'）：播完、播不了或被滚出视窗就接着走（紧挨的停靠媒体直接滑过去，影音模式去下一个），在视窗里被别处暂停即停止运行；
//   单文件循环重播它。窗口在后台时（没有动画帧）播完由 ended(页) 接着走（media/driver.ts 转来），运动器直接定位。
// - W / S 停在媒体上：滑动到位即播放（'walk'，有后台曲目在播放时只落焦），停留 DWELL 后仍按住就接着走，不等播完；松开后播完不自动切。
//   按下时已停在媒体上则不停留、直接接着走；滑动中再按：当作已经到了正在滑向的媒体（紧挨的滑过去，同方向的到位后不停留，反方向的放弃这次滑动往回走）；
//   滑动中松开也滑完、到位后照常播放。
// - 别人挪动了位置（用户的滚动、别的跳转）：自动滚动停 QUIET 毫秒再从新位置接着走（不与滚轮的平滑滚动、拖动、惯性叠加）；
//   正文重排的校正由运动器平移，不算挪动。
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

const runOf = (ctx: Ctx): MediaRun => ctx.media.run as unknown as MediaRun;

export const QUIET = 250;

// 第 i 页（媒体）是不是停靠媒体（见文件开头）；mode 为图片模式时没有停靠媒体。fold：看不看折叠（只有当前书有折叠结果）。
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
// 这一帧的几何（书坐标的中线）：中线范围 lo..hi 与停靠媒体的停靠点；版面还没排好时为 null。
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

// W / S 上次落到的 {book, i}（书首、书尾几个媒体夹在同一处时分辨停在哪一个；阅读焦点仍在它上面才算，视窗动过即不算，
// 否则离开后再回到书首、书尾会被当作仍停在它上面而跳过它）与正在滑向的媒体 {book, i, dir}，跨越先后两次按键。
let landed: { book: Book; i: number } | null = null,
  going: { book: Book; i: number; dir: number } | null = null;

// 一个步进：dir 方向（1 向下）；auto 为自动滚动（否则 W / S）；speed() 每秒的像素；
// ended()：自动滚动到了尽头（书末，影音模式没有下一个停靠媒体）；stopped()：自动滚动要停止运行（媒体在视窗里被别处暂停）。
// 返回 {tick(now)（每帧调用）, ended(页)（媒体播完的事件）, playing（停下来播放的页，没有为 null）, reset()（从当前位置重新开始）, halt()}。
export function walker(
  ctx: Ctx,
  { dir = 1, auto = false, speed, ended = () => {}, stopped = () => {} }: WalkerOptions,
): Walker {
  const own = auto ? 'auto' : 'walk', // 运动器的 owner
    by: 'scroll' | 'walk' = auto ? 'scroll' : 'walk', // 播放器的 by
    motion = ctx.motion,
    run = (): MediaRun => runOf(ctx);
  let prev: number | null = null,
    quiet = 0,
    moves: number | null = null,
    leave: number | null = null,
    on: ParkedMedia | null = null, // 停在媒体上 {book, i, page, since, until, play}（play：自动滚动在等它播完）
    arriving: number | null = null, // 正在滑向的媒体页序号
    eager = false, // W / S 滑动中按下的：到位后不停留
    shifted = false; // W / S 停留中被别人挪过位置
  const last = (geo: ScrollGeometry): number | null =>
    landed?.book === geo.book && ctx.media.focus()?.i === landed.i ? landed.i : null;
  // 落到第 r.i 页的媒体：先落焦再滑到它居中处（运动器；不需要滑时直接到位）。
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
    // 运动器可能已经直接到位（settle 已调用）
    if (live && motion.sliding && motion.owner === own) {
      arriving = r.i;
      if (g) going = g;
    }
  }
  // 滑到位：开始播放（自动滚动、W / S 在混合、影音模式），W / S 开始停留。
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
    if (play) run().play(page, by, true); // 新落到的：有折叠规则时从头（带时间范围的从范围的起点）开始
  }
  // 从停着的第 i 页接着走：紧挨的停靠媒体（影音模式：方向上的下一个停靠媒体）就滑过去，否则从这里滚出去（离开它的页之前不吸回）。
  function depart(geo: ScrollGeometry, i: number, now: number): void {
    on = null;
    leave = i;
    const c = motion.here().y + geo.H / 2,
      r =
        geo.mode === 'media'
          ? stride({ mode: 'media', c, dir, stops: geo.stops, leave: i })
          : chained(geo.stops, i, undefined, dir);
    if (r && r.type !== 'end' && r.type !== 'scroll') return reach(geo, r, now); // chained 给出的是 {type:'play'}
    if (r?.type === 'end' && auto) ended();
  }
  // 自动滚动停着的媒体：播完、播不了、被滚出视窗就接着走，在视窗里被别处暂停即停止运行，单文件循环重播。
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
    if (s === 'away' || book !== ctx.current) return; // 被滚出视窗（用户挪动）：从新位置接着走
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
      // 停留完：没被挪过就从停着的媒体接着走，被挪过（滚轮、拖动）则按新位置判断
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
  // W / S 按下：滑动中再按（going 还在）当作已经到了正在滑向的媒体；按下时已停在媒体上则不停留、直接接着走。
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
        // 同方向：接过这次滑动（速度不断开），到位后不停留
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
    // 媒体播完（窗口在后台时没有动画帧，由事件接着走）。
    ended(page) {
      if (!on?.play || on.page !== page) return;
      after(run().state(page) === 'failed' ? 'failed' : 'done', performance.now(), ctx.current);
    },
    // 滑到 y（书坐标的视窗顶部，循环回书首），滑动期间不推进。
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
    // 影音模式：去本书第一个停靠媒体（循环回书首；instant：直接定位，跨书）。没有停靠媒体时为到了尽头。
    first(instant = false) {
      const geo = geometry(ctx);
      if (!geo) return;
      const r = stride({ mode: 'media', c: -Infinity, dir: 1, stops: geo.stops });
      if (r.type !== 'land') return ended();
      if (instant) motion.to(r.to - geo.H / 2, { owner: own, instant: true });
      reach(geo, r);
    },
    // 滑到本书第 i 页的媒体并播放（运行中的上一个 / 下一个媒体）。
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
    // 开始运行时先播这一页（已在视窗中央，阅读焦点）：停在它上面等播完。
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
    // 从当前位置重新开始（切书、循环、进出单文件模式）。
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
