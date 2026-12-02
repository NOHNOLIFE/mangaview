// 自动滚动（总控栏的大按钮）的驱动器：图片、混合、影音三种模式都在这里（ctx.transport.drive），推进用步进机（reader/autoscroll.ts 的 walker，
// 与 W / S 同一套，规则在 core/engine.ts 的 stride），位置经运动器（ctx.motion）写入；单文件模式下按页推进。
// - 图片：只匀速向下滚动（ctx.transport.scrollRate，1.0× = 每秒视窗高度的 10%），不停靠、不播放媒体（视频、音频由折叠收起，reader/fold.ts）。
// - 混合：同样滚动；视窗中线到达停靠媒体的上沿即带着当前速度滑到它居中处（书首、书尾夹到尽头）停住、落焦（ctx.media.land），
//   经 ctx.media.run 播放（'scroll'，折叠、播放位置记忆照常），播完接着往下滚；紧挨的下一页也是停靠媒体时播完直接滑到它接着播。
//   开始运行时先播 ctx.media.run.first() 给出的媒体（阅读焦点是能播放的媒体时是它，在播放的接着播），没有则直接滚动；
//   遇到媒体之前不打断后台播放（当前曲目照常播放）。它播放的媒体成为当前曲目（顶掉原来的，画面在页内），但不读写播放列表。
//   运行中暂停 = 暂停滚动或暂停正在播放的媒体；正在播放的媒体被滚出视窗就从新位置继续滚动（媒体作为当前曲目照常播放，播完不再接续）；
//   在视窗里被别处暂停（点击、系统媒体键）即停止运行。与自动滚动无关的后台曲目暂停、播完接续都不影响运行。
// - 影音：不匀速滚动，从阅读焦点（能播放的媒体）或视窗中线往下找下一个停靠媒体滑过去（远的先定位到它前半屏再滑入）、落焦并播放，播完再去下一个。
//   窗口在后台时没有动画帧：播完的事件（ctx.engine.ended，media/driver.ts 转来）照样接着走，运动器直接定位并播放。
//   运行中的上一个 / 下一个媒体（ctx.engine.goto，media/driver.ts）滑到那个媒体播放，之后照常接着走。
// - 图片模式、影音模式下不属于这个模式的页由折叠收起（reader/fold.ts）；被折叠的页不停靠（停靠媒体的规则在 autoscroll.ts）；
//   媒体页带时间范围（a / b）时只播这一段（media/sections.ts）。
// - 循环（ctx.transport.loop，没有"不循环"）：到了尽头（书末，影音模式没有下一个停靠媒体）本书循环回到书首（滑过去，影音模式滑到第一个停靠媒体）；
//   跨书循环进入阅读列表（ctx.readingList，与上一本 / 下一本一致）里之后第一本符合的书（ctx.fold.fits），
//   直接定位到书首（影音模式：第一个停靠媒体），最后一本之后回到第一本；折叠生效而别的书都被整本折叠时提示
//   （ctx.fold.text('none')）并停止；单文件循环反复播放停下来播的那个媒体（带时间范围的反复播这一段），图片按本书循环。
// - 用户手动滚动、翻屏、拖动、别的跳转不停止运行：停 QUIET 毫秒不推进，再从新位置接着走；正文重排的校正不算挪动。
//   窗口在后台时没有动画帧，滚动随之暂停，回到前台从原处继续（媒体照常播放）。用户切到别的书照常运行；切到不符合的书即停止。
// - 单文件模式（ctx.single）：不连续滚动，按页推进（规则在 core/engine.ts 的 pagePlan / pageAfter）：图片模式每页停留
//   pageInterval（1.0× = 5 秒，间隔 = 5 秒 ÷ 滚动速率）后换到下一页，跳过视频、音频页；混合模式图片按间隔，媒体页停下播放、播完再换页；
//   影音模式只经过停靠媒体。手动翻页不打断运行，从新的一页重新计时；暂停后继续从当前页重新计时；
//   停留时间按动画帧累计，窗口在后台时随之暂停。书末的循环与长条相同。运行中进入或退出单文件模式不停止，下一帧按新的方式接着走。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Page } from '../types/model.ts';
import type { PlayMode } from '../types/prefs.ts';
import type { MediaRun, Walker } from './autoscroll.ts';
import { scrollSpeed, MAX_DT, pageInterval, pagePlan, pageAfter, nextBook, WAIT } from '../core/engine.ts';
import { pageKind } from '../core/model.ts';
import { stop as stopFling } from '../ui/dragscroll.ts';
import { walker, docks } from './autoscroll.ts';
import { say } from '../ui/dom.ts';

interface SinglePlaying {
  i: number;
  page: Page;
  since: number;
}

export function install(ctx: Ctx): void {
  const M = (): MediaRun => ctx.media.run as unknown as MediaRun;
  let mode: PlayMode | null = null, // 正在运行的驱动器名，未运行为 null
    walk: Walker | null = null, // 长条里的步进（autoscroll.ts walker）
    frame = 0,
    prev: number | null = null,
    own: Book | null = null, // 自己（跨书）切到的书：它的 'select' 不算用户切书
    idle = 0, // 连续几次到了尽头却没有任何进展（回到开头、换书之后马上又到尽头），防止空转
    lastY: number | null = null,
    flat: boolean | null = null, // 上一帧是否在单文件模式（null：刚开始，下一帧重新判断）
    cur: number | null = null, // 单文件模式下正在停留计时的页序号（null：下一帧把所在的页当作自己换到的页）
    elapsed = 0, // 在这一页已停留的时间（毫秒）
    playing: SinglePlaying | null = null; // 单文件模式下停下来播放的 {i, page, since}
  const skip = new Set<number>(); // 单文件模式：已播过的媒体页序号（回到书首、换书时不重播）

  const isImage = (pg: Page): boolean => pageKind(pg) === 'image';
  // 这本书在当前模式下有没有可看的内容（开始、跨书循环、用户切书）：一律看折叠的 fits。
  const fits = (book: Book | null | undefined): boolean => !!book?.pages.length && ctx.fold.fits(book);

  function tick(now: number): void {
    frame = requestAnimationFrame(tick);
    const dt = prev == null ? 0 : now - prev;
    prev = now;
    const book = ctx.current;
    if (!book || !walk) return finish();
    const single = !!ctx.single.active;
    if (single !== flat) {
      // 进入 / 退出单文件模式（或刚开始）：从所在的位置按新的方式接着走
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
  // ---- 单文件模式：按页推进。
  function paged(dt: number, book: Book): void {
    const i = ctx.single.index();
    if (i < 0) return; // 版面还没排好
    if (playing && i === playing.i) return watchPage(book);
    playing = null; // 翻到了别的页：不再等原来的媒体（它作为当前曲目照常播放），从新的一页重新计时
    if (cur !== i) return arrive(book, i, cur == null);
    elapsed += Math.min(MAX_DT, Math.max(0, dt));
    if (elapsed >= pageInterval(ctx.transport.scrollRate)) advance(book);
  }
  // 停在第 i 页：应播的媒体开始播放，其余从零计时。auto：不是用户翻过来的（开始运行、回到书首、换书、切换显示方式），
  // 此时不经过的页直接换到下一个要经过的页，刚播过的媒体不再重播。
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
  // 单文件模式每页的处理：停靠媒体停下播放；图片模式不经过视频、音频，影音模式不经过图片。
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
  // 停下播放时：播完或播不了就换到下一页；在这一页被别处暂停即停止运行（与长条相同）。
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
  // 到了尽头：本书、单文件循环回到书首，跨书循环进入下一本符合的书。回到开头、换书之后马上又到尽头（没有可走的内容）几次即停止，不空转。
  // 跨书时折叠生效而别的书都被整本折叠（只剩自己或一本都没有）：提示 foldNone 并停止，不从头开始、不静默结束。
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
    // 在 'select' 事件（清掉待接手的播放请求）之后；跨书不做动画
    queueMicrotask(() => {
      if (ctx.current !== to || !mode) return;
      if (ctx.single.active) firstPage();
      else if (mode === 'media') walk?.first(true);
      else ctx.motion.to(0, { owner: 'auto', instant: true });
    });
  }
  // 单文件模式：换到本书第一个要经过的页（下一帧从它开始计时或播放）。
  function firstPage(): void {
    const book = ctx.current;
    if (!book) return;
    const r = pageAfter(pagePlan({ n: book.pages.length, ...planOf(book) }), -1);
    cur = null;
    ctx.single.go(r.type === 'end' ? 0 : r.i);
  }
  // 回到书首（循环）：滑过去；影音模式滑到第一个停靠媒体。
  function restart(): void {
    skip.clear();
    stopFling();
    cur = null;
    if (ctx.single.active) return firstPage(); // 单文件模式：直接到第一个要经过的页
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
    // 本书在这个模式下没有可看的内容（如影音模式下没有媒体），跨书循环也找不到别的书：不开始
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
    flat = null; // 单文件模式下从当前页重新计时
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
      if (page) walk.hold((book.pages as Page[]).indexOf(page));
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
  // 自己停下（没有可走的内容、媒体被别处暂停等）：报告给总控，总控栏的「自动滚动」随之回到未运行。
  function finish(): void {
    const m = mode;
    halt();
    if (m) ctx.transport.report(m, false);
  }
  for (const name of ['comic', 'mixed', 'media'] as const)
    ctx.transport.drive(name, { start: () => begin(name), stop: halt });
  // 媒体模块用（media/driver.ts）：ended(页) 自动滚动播放的媒体播完或播不了（窗口在后台时没有动画帧，由它接着走）；
  // goto(i) 运行中的上一个 / 下一个媒体：滑到本书第 i 页的媒体并播放，之后照常接着走。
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

  // 切书：自己切的接着走；用户切的在新书里照常运行（从它的阅读位置开始），不符合就停止。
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
