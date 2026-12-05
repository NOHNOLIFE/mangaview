// 自动滚动驱动器（comic / mixed / media）：协调长条步进、单文件翻页与跨书循环。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Page } from '../types/model.ts';
import type { PlayMode } from '../types/prefs.ts';
import type { MediaRun, Walker } from './autoscroll.ts';
import { scrollSpeed, MAX_DT, pageInterval, pagePlan, pageAfter, nextBook, WAIT } from '../core/engine.ts';
import { pageKind, pageList } from '../core/model.ts';
import { stop as stopFling } from '../ui/dragscroll.ts';
import { walker, docks } from './autoscroll.ts';
import { say } from '../ui/dom.ts';

interface SinglePlaying {
  i: number;
  page: Page;
  since: number;
}

export function install(ctx: Ctx): void {
  const M = (): MediaRun => ctx.media.run;
  let mode: PlayMode | null = null,
    walk: Walker | null = null,
    frame = 0,
    prev: number | null = null,
    own: Book | null = null, // 自己（跨书）切到的书：它的 'select' 不算用户切书
    idle = 0, // 连续到尽头且无进展的次数，防止空转
    lastY: number | null = null,
    flat: boolean | null = null,
    cur: number | null = null,
    elapsed = 0,
    playing: SinglePlaying | null = null;
  const skip = new Set<number>(); // 已播过的媒体页序号（循环回书首或换书前不重播）

  const isImage = (pg: Page): boolean => pageKind(pg) === 'image';
  const fits = (book: Book | null | undefined): boolean => !!book?.pages.length && ctx.fold.fits(book);

  function tick(now: number): void {
    frame = requestAnimationFrame(tick);
    const dt = prev == null ? 0 : now - prev;
    prev = now;
    const book = ctx.current;
    if (!book || !walk) return finish();
    const single = !!ctx.single.active;
    if (single !== flat) {
      if (flat != null) {
        if (single) walk.halt();
        walk.reset();
      }
      flat = single;
      cur = null;
      elapsed = 0;
    }
    if (single) return paged(dt, book);
    const y = ctx.view.top;
    if (lastY != null && Math.abs(y - lastY) > 0.5) idle = 0;
    lastY = y;
    if (walk.playing) idle = 0;
    walk.tick(now);
  }
  function paged(dt: number, book: Book): void {
    const i = ctx.single.index();
    if (i < 0) return; // 版面还没排好
    if (playing && i === playing.i) return watchPage(book);
    playing = null; // 翻到别的页：不再等原媒体结束，让它作为当前曲目继续播
    if (cur !== i) return arrive(book, i, cur == null);
    elapsed += Math.min(MAX_DT, Math.max(0, dt));
    if (elapsed >= pageInterval(ctx.transport.scrollRate)) advance(book);
  }
  function arrive(book: Book, i: number, auto: boolean): void {
    cur = i;
    elapsed = 0;
    const kind = pagePlan({ n: book.pages.length, ...planOf(book) })[i];
    if (kind === 'play' && !(auto && skip.has(i))) return playPage(book, i);
    if (!kind && auto) advance(book);
  }
  function advance(book: Book): void {
    const r = pageAfter(pagePlan({ n: book.pages.length, ...planOf(book) }), cur ?? -1);
    if (r.type === 'end') return ended(book);
    idle = 0;
    ctx.single.go(r.i);
    cur = r.i;
    elapsed = 0;
    if (r.type === 'play') playPage(book, r.i);
  }
  function planOf(book: Book): { stops: Set<number>; away: Set<number> } {
    const ok = docks(ctx, book, mode ?? undefined),
      stops = new Set<number>(),
      away = new Set<number>();
    book.pages.forEach((pg, i) => {
      if (ok(i)) stops.add(i);
      else if (mode === 'comic' ? !isImage(pg) : mode === 'media') away.add(i);
    });
    return { stops, away };
  }
  function playPage(book: Book, i: number): void {
    playing = { i, page: book.pages[i], since: performance.now() };
    M().play(playing.page, 'scroll', true);
  }
  function watchPage(book: Book): void {
    if (!playing) return;
    const s = M().state(playing.page) ?? 'away';
    if (s === 'playing' || (s === 'wait' && performance.now() - playing.since < WAIT)) return;
    if (s === 'paused') return finish();
    if (s === 'done' && ctx.transport.loop === 'file') {
      playing.since = performance.now();
      return M().play(playing.page, 'scroll');
    }
    skip.add(playing.i);
    cur = playing.i;
    playing = null;
    advance(book);
  }
  // 跨书循环时其余书全被折叠则提示并停止；idle 限制防止无可走内容时在开头/换书间空转。
  function ended(book: Book | null): void {
    if (!book || !walk) return finish();
    const tr = ctx.transport,
      cross = tr.loop === 'books';
    if (++idle > 2 + (cross ? ctx.readingList(book).length : 0)) return finish();
    if (!cross) return restart();
    const list = ctx.readingList(book),
      to = nextBook(list, book, true, fits);
    if ((!to || to === book) && ctx.fold.on && list.some((b) => b !== book)) {
      say(ctx.fold.text('none'));
      return finish();
    }
    if (!to) return finish();
    if (to === book) return restart();
    own = to;
    skip.clear();
    walk.reset();
    ctx.select(to, { auto: true });
    // 需在 'select' 事件清掉待接手播放请求之后执行；跨书不播动画
    queueMicrotask(() => {
      if (ctx.current !== to || !mode) return;
      if (ctx.single.active) firstPage();
      else if (mode === 'media') walk?.first(true);
      else ctx.motion.to(0, { owner: 'auto', instant: true });
    });
  }
  function firstPage(): void {
    const book = ctx.current;
    if (!book) return;
    const r = pageAfter(pagePlan({ n: book.pages.length, ...planOf(book) }), -1);
    cur = null;
    ctx.single.go(r.type === 'end' ? 0 : r.i);
  }
  function restart(): void {
    skip.clear();
    stopFling();
    cur = null;
    if (ctx.single.active) return firstPage();
    if (!walk) return;
    walk.reset();
    if (mode === 'media') walk.first();
    else walk.go(0);
  }

  function begin(name: PlayMode): boolean {
    const book = ctx.current;
    if (!book?.pages.length) return false;
    const was = mode;
    mode = name;
    if (!fits(book) && !(ctx.transport.loop === 'books' && nextBook(ctx.readingList(book), book, true, fits))) {
      mode = was;
      return false;
    }
    cancelAnimationFrame(frame);
    stopFling();
    walk?.halt();
    prev = null;
    idle = 0;
    lastY = null;
    playing = null;
    flat = null;
    cur = null;
    walk = walker(ctx, {
      dir: 1,
      auto: true,
      speed: (H) => scrollSpeed(ctx.transport.scrollRate, H),
      ended: () => ended(ctx.current),
      stopped: finish,
    });
    if (name !== 'comic' && !ctx.single.active) {
      const page = M().first();
      if (page) walk.hold(pageList(book).indexOf(page));
    }
    frame = requestAnimationFrame(tick);
    return true;
  }
  function halt(): void {
    cancelAnimationFrame(frame);
    frame = 0;
    if (walk?.playing || playing) M().pause();
    walk?.halt();
    mode = null;
    playing = null;
  }
  function finish(): void {
    const m = mode;
    halt();
    if (m) ctx.transport.report(m, false);
  }
  for (const name of ['comic', 'mixed', 'media'] as const)
    ctx.transport.drive(name, { start: () => begin(name), stop: halt });
  ctx.engine = {
    ended(page) {
      if (mode && !ctx.single.active) walk?.ended(page);
    },
    goto(i) {
      if (!mode) return;
      if (ctx.single.active) ctx.motion.to({ i, f: 0.5 }, { focus: i });
      else walk?.goto(i);
    },
  };

  ctx.on('select', (book) => {
    if (!mode) return;
    if (book === own) {
      own = null;
      return;
    }
    own = null;
    playing = null;
    cur = null;
    skip.clear();
    walk?.halt();
    walk?.reset();
    if (!fits(book)) finish();
  });
  // 回到前台：帧间隔从零算起。
  document.addEventListener('visibilitychange', () => {
    prev = null;
  });
}
