// 媒体与总控（reader/transport.ts 的 ctx.transport）、文件栏、总控栏的衔接：
// - 后台播放（press，用于点击画面 / 卡片、它自己的播放键、文件栏的播放键、空格）：只播放 / 暂停这个文件，不滚动、不跳转，不启动自动滚动；
//   在阅读区点击的（from 'page'）同时落焦到它（readfocus.ts land，播不了的也落焦）；
//   开始播放时它成为当前曲目（p.by = 'user'）；它不在播放列表里时列表换成它所在的书（queue.ts ensure），已在列表里的不改列表。
//   自动滚动运行中：点的是自动滚动正在播的那个，则暂停它并停止自动滚动；是别的媒体（不是当前曲目），则停止自动滚动并后台播放它；
//   是与自动滚动无关的当前曲目（图片模式下，或混合模式尚未遇到媒体时）则只播放 / 暂停它，不影响自动滚动。
//   新的曲目的画面显示在哪里按上一次的明确选择（stage.ts）；当前曲目只播放 / 暂停，显示位置不变（页内占位自己负责收回）。
// - 自动滚动（三种模式的驱动器都在 reader/engine.ts）与 W / S（reader/keys.ts）经 ctx.media.run 播放、暂停媒体并查看它的状态
//   （run.first：阅读焦点是能播放的媒体时为它的页；run.play(页, by)：by 为 'scroll' 自动滚动或 'walk' W / S；run.busy：有后台曲目在播放）；
//   它们播放的媒体成为当前曲目，不读写播放列表（自动播放的视频播完时才按列表接续，见 finished）；自动滚动的播完由它自己决定下一步（finished → ctx.engine.ended），
//   W / S 的规则同自动播放（autoplay.ts）。翻屏对齐经 ctx.media.align（align）。
// - 当前文件（track.ts target）变化时派发 ctx.emit('media', 'current')；当前曲目变了另派发 'track'（track.ts），播放 / 暂停派发 'state'，
//   当前文件或当前曲目的时间变化派发 'time'（媒体元素自己的事件经 S.notify 转来，元素停放或在外部容器里时照样派发）。
// - 上一个 / 下一个媒体（总控栏）：自动滚动运行中由自动滚动切换（ctx.engine.goto：滑到居中播放）；否则有当前曲目时在播放列表里切换（不跳转，保持播放或暂停，queue.ts）；
//   都不是时在本书里按页序滑到上一个 / 下一个媒体居中、落焦（ctx.motion，两端相接，被折叠的跳过），不播放、不选中。
// - 播放速率 ctx.transport.playRate 作用于所有媒体元素（含之后加载的），变速不变调（preservesPitch 保持默认）。
// - 总控栏、文件栏经 ctx.media 读写音量，读当前文件（target）；变化时派发 ctx.emit('media', 字段名)。
import type { Book, Page, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaPlayer, MediaRunApi, MediaState, PlayOrigin, PressFrom, ReaderViewLike } from './types.ts';
import { avOf, pageKind } from '../core/model.ts';
import { turnTo } from '../core/engine.ts';
import { stepIn } from '../core/sections.ts';
import { clipOf } from '../core/timeline.ts';

interface QueuedPlay {
  page: Page;
  time: Seconds;
  play: boolean;
  hop: boolean;
  by?: PlayOrigin;
  fresh?: boolean;
}

export function install(ctx: Ctx, S: MediaState): void {
  const { main } = ctx,
    { players } = S;
  const viewOf = (): ReaderViewLike => ctx.view as unknown as ReaderViewLike;
  // 从头开始的时间：带时间范围的页是范围的起点（秒），否则 0。
  const head = (page: Page): Seconds => clipOf(page)?.a ?? 0;
  // ---- 播完后的去向与待接手的播放请求
  // 一个媒体播完（或播不了而跳过）之后（finished）看是谁开始播放它（p.by）：自动滚动的（'scroll'）交给自动滚动（ctx.engine.ended，reader/engine.ts：
  // 三种模式都按它的步进与循环接着走，窗口在后台时也照样接续）；后台播放的（'user'）按播放列表接续（queue.ts S.proceed），不滚动、不跳转。
  // 自动播放（'auto'）开始的视频播完同样按播放列表接续（只是开始的方式不同：之后与手动开始的视频、音频一样接续、跟随）；W / S（'walk'）开始的播完即停。
  // 待接手的播放请求（queued：自动滚动要播放的页 {page,time,play,hop,by,fresh}，该页的播放器出现在视窗里时由 claim 接手）；切书时清掉。
  let queued: QueuedPlay | null = null,
    lastFinish: { p: MediaPlayer; at: number } | null = null;
  // 候选媒体（上一个 / 下一个媒体用）：当前书里能播放的媒体（S.playable），按当前页序。
  const candidates = (book: Book): number[] => avOf(book).filter((i) => S.playable(book.pages[i]));
  function finished(p: MediaPlayer): void {
    const now = performance.now();
    if (lastFinish?.p === p && now - lastFinish.at < 800) return;
    lastFinish = { p, at: now }; // 范围末尾播完与 ended 可能先后到达
    if (p.by === 'user' || p.by === 'auto') return S.proceed(p);
    if (p.by === 'scroll' && p.book === ctx.current) ctx.engine.ended(p.page);
  }
  // 要播放的页的播放器在视窗里时接手：成为当前曲目，定位到指定时间，play 为真则播放，否则只挂上源停在该画面。
  // fresh：后台播放（by 'user'）不在播放列表里时替换列表（queue.ts）。
  function claim(p: MediaPlayer): void {
    if (!queued || queued.page !== p.page || p.book !== ctx.current) return;
    const q = queued;
    queued = null;
    if (p.state === 'failed') return;
    p.by = q.by ?? 'user';
    S.select(p, q.hop ? 'switch' : 'play');
    p.hop = !!q.hop;
    S.seek(p, q.time);
    if (q.play) {
      if (q.fresh) S.ensure(p);
      S.start(p);
    }
  }
  function claimNow() {
    if (!queued) return;
    for (const p of players.values()) if (p.page === queued?.page && S.inView(p)) claim(p);
  }
  ctx.on('select', () => {
    queued = null;
  });
  // 用户重新开始播放这个媒体：之前那次播完不再算重复（短文件刚播完又被点开，0.8 秒内播完的也要接续）。
  const fresh = (p: MediaPlayer): void => {
    if (lastFinish?.p === p) lastFinish = null;
  };

  const on = (p: MediaPlayer): boolean => (p.state === 'ready' && !p.el.paused) || p.wantPlay;
  const playerOf = (el: Element | null | undefined): MediaPlayer | null => S.playerOf(el?.closest?.('.page') ?? null);
  const pause = (p: MediaPlayer): void => {
    if (p.wantPlay) p.wantPlay = false;
    else if (p.state === 'ready' && !p.el.paused) p.el.pause();
    p.userPaused = true;
  };

  // 停止自动滚动：暂停它正在播放和等着播放的媒体（算作手动暂停）；后台播放的不动。
  function pauseScroll(): void {
    if (queued?.play && queued.by === 'scroll') queued = null;
    for (const p of S.all()) if (p.by === 'scroll' && on(p)) pause(p);
  }
  // 播放状态变化后：当前文件可能变了。
  S.changed = () => later();

  // ---- 后台播放：单个媒体自己的播放键、点击画面、文件栏的播放键、空格。from：'page' 在阅读区点击，'bar' 文件栏的播放键、空格。
  function press(p: MediaPlayer, from: PressFrom = 'bar'): void {
    if (from === 'page' && p.book === ctx.current && S.hosted(p)) {
      const i = (p.book.pages as Page[]).indexOf(p.page);
      if (i >= 0) S.land(i);
    }
    if (p.state === 'failed') return;
    const tr = ctx.transport;
    if (tr.running && p === S.track && p.by === 'scroll') {
      if (on(p)) pause(p);
      tr.stop();
      return;
    }
    if (tr.running && p !== S.track) tr.stop();
    if (on(p)) {
      pause(p);
      return;
    }
    p.by = 'user';
    fresh(p);
    S.select(p, 'press');
    S.ensure(p);
    S.start(p);
  }

  // ---- 混合模式的驱动器（reader/engine.ts）用：媒体按页（page 对象）指称，只看当前书、正文里的播放器。
  const playerAt = (page: Page): MediaPlayer | undefined =>
    [...players.values()].find((p) => p.page === page && p.book === ctx.current);
  const run: MediaRunApi = {
    // 能否停下来播放：视频、音频，且没有记为播不了。
    playable: (page) => S.playable(page),
    // 开始运行时先播哪一个：阅读焦点是能播放的媒体就是它（在播放的接着播；刚播完的当前曲目除外）；否则为 null（直接滚动）。
    first() {
      const p = S.pick();
      return p && !(p === S.track && p.done) ? p.page : null;
    },
    // 播放这一页的媒体（已滚到视窗中央）：正在播放的不动；否则从记住的位置播放（带时间范围的从范围内开始，见 player.ts start）。
    // by：'scroll' 自动滚动（播不了即跳过：hop）、'walk' W / S。窗口在后台时没有动画帧，立即接手（运动器已重画）。
    // fresh：滚动路线新落到这一页（不是暂停后继续同一个媒体）：有折叠规则生效（图片 / 影音模式）时一律从头开始（带时间范围的从范围的起点），
    // 不读播放位置记忆；混合模式时沿用记忆。
    play(page, by = 'scroll', fresh = false) {
      const from = fresh && ctx.fold.on ? head(page) : null;
      const p = playerAt(page);
      if (p && (on(p) || (p.state === 'ready' && S.inView(p)))) {
        p.by = by;
        S.select(p, 'play');
        if (on(p)) return;
        if (from != null) S.seek(p, from);
        S.start(p);
        return;
      }
      const time = from ?? S.resume(ctx.current, page);
      queued = { page, time, play: true, hop: by === 'scroll', by };
      claimNow();
      requestAnimationFrame(() => claimNow());
    },
    // 有后台曲目（'user'）正在播放（W / S 落到媒体时只落焦、不播放）。
    busy: () => !!S.track && S.track.by === 'user' && on(S.track),
    // 'wait' 等着挂源 / 播放；'playing' 在播放；'done' 播完（含播到时间范围的末尾）；'failed' 播不了；'away' 已离开视窗；'paused' 在视窗内被暂停。
    state(page) {
      if (queued?.page === page && queued.play) return 'wait';
      const p = playerAt(page);
      if (!p || !S.inView(p)) return 'away';
      if (p.state === 'failed') return 'failed';
      if (on(p)) return 'playing';
      if (p.done || (p.state === 'ready' && p.el.ended)) return 'done'; // 'pause' 先于 'ended' 到达
      return 'paused';
    },
    pause: pauseScroll,
  };

  // ---- 当前文件的变化（选中、滚动、切书后）：派发 'current'；marked 是当前媒体（它的时间变化派发 'time'）。
  let marked: MediaPlayer | null = null,
    markedPage: Page | null = null,
    frame = 0;
  function mark() {
    const tg = S.target(),
      p = S.current() ?? null,
      page = tg?.page ?? null;
    if (p === marked && page === markedPage) return;
    marked = p;
    markedPage = page;
    ctx.emit('media', 'current');
  }
  function later() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        mark();
      });
  }
  // 滚动后当前文件可能变了（视窗中心换了一页）。
  main.addEventListener('scroll', later, { passive: true });

  // ---- 翻屏对齐（reader/nav.ts、keys.ts 的 A / D / ← / → 经 ctx.media.align）：翻 d 屏（step 像素）后有视频进入播放范围时为该视频居中的位置
  // （书坐标，ctx.view.top），否则为 null（照常翻屏）。只在未运行、混合 / 影音模式、自动播放开启时对齐（S.autoplayOn，autoplay.ts）；播不了的视频不算。
  function align(d: number, step: number): number | null {
    const book = ctx.current,
      view = viewOf(),
      starts = view.panes?.[0]?.starts ?? [];
    if (!book || !S.autoplayOn() || ctx.transport.running || starts.length !== book.pages.length + 1) return null;
    const videos: Array<{ mid: number }> = [];
    book.pages.forEach((pg, i) => {
      if (pageKind(pg) === 'video' && S.playable(pg)) videos.push({ mid: (starts[i] + starts[i + 1]) / 2 });
    });
    if (!videos.length) return null;
    const top = view.top,
      max = view.max,
      to = turnTo({ top, d, step, viewH: main.clientHeight, max, videos });
    return Math.abs(to - Math.min(max, Math.max(0, top + d * step))) < 0.5 ? null : to;
  }

  // ---- 播放速率
  const rate = (): number => ctx.transport.playRate;
  function applyRate(p: MediaPlayer): void {
    p.el.defaultPlaybackRate = rate();
    p.el.playbackRate = rate();
  }

  // ---- 媒体元素的事件（player.ts 经 S.notify 转来）
  S.notify = (p, type) => {
    if (type === 'play') {
      S.select(p, 'play', { stay: true });
      later();
      ctx.emit('media', 'state');
    } else if (type === 'pause' || type === 'ended' || type === 'emptied') {
      later();
      ctx.emit('media', 'state');
    } else if (type === 'time' || type === 'durationchange') {
      if (p === marked || p === S.track) ctx.emit('media', 'time');
    } else if (type === 'meta') applyRate(p);
  };
  ctx.on('transport', (key) => {
    if (key === 'playRate') for (const p of S.all()) applyRate(p);
  });
  // 切书：当前文件可能变了（运行中的自动滚动由 reader/engine.ts 自己处理）。
  ctx.on('select', () => later());

  // ---- 上一个 / 下一个媒体
  // 本书里按页序的目标页序号（两端相接；没有别的媒体时为 null）：从当前媒体或阅读焦点所在的页算起。
  function target(d: number): number | null {
    const book = ctx.current;
    if (!book) return null;
    const list = candidates(book).filter((i) => !ctx.fold.hidden(i)), // 被折叠的跳过
      p = S.current(),
      cur =
        p && p.book === book
          ? (book.pages as Page[]).indexOf(p.page)
          : (S.focusFile()?.i ?? viewOf().position()?.i ?? 0); // 滑动中是正在滑向的那一页
    return stepIn(list, cur, d);
  }
  const queueMode = (): boolean => !ctx.transport.running && !!S.track;
  function step(d: number): void {
    if (queueMode()) return ctx.media.queue.step(d);
    const book = ctx.current,
      i = target(d);
    if (i == null || !book) return;
    if (ctx.transport.running) return ctx.engine.goto(i);
    if (S.full) S.leaveFull();
    ctx.motion.to({ i, f: 0.5 }, { focus: i, owner: 'media' });
  }

  // ---- 总控栏读写的接口（ctx.media 由 media.ts 建立；按属性描述符并入，保留取值函数）
  const bar = {
    // 后台播放 / 暂停：x 为播放器（文件栏传 target().player）或正文里媒体页内的元素。
    press: (x: MediaPlayer | Element | null | undefined, from: PressFrom = 'bar'): void => {
      const p = x && 'el' in x && x.el instanceof HTMLMediaElement ? x : playerOf(x instanceof Element ? x : null);
      if (p) press(p, from);
    },
    // 当前文件（文件栏）：{book, page, i, kind, player}，见 track.ts target。
    target: () => S.target(),
    // 视频全屏（文件栏的全屏按钮）：再按一次退出；isFull(p) 是否正在全屏。
    fullscreen: (p: MediaPlayer) => S.fullscreen(p),
    isFull: (p: MediaPlayer | null | undefined) => !!p && S.full === p,
    get volume() {
      return S.volume;
    },
    get muted() {
      return S.muted;
    },
    // hud：提示浮层（hud.ts 的实例，播放器面板的按键传入），省略时不显示提示。
    setVolume: (v: unknown, hud: MediaHud | boolean | null = null) => S.setVolume(v, hud),
    setMuted: (b: boolean) => S.setMuted(b),
    volIcon: () => S.volIcon(),
    step,
    canStep: (d: number) => (queueMode() ? ctx.media.queue.canStep(d) : target(d) != null),
    hasMedia: (book: Book | null | undefined) => !!book && avOf(book).length > 0,
    // 有没有当前曲目（总控栏右区的禁用规则用）。
    hasTrack: () => !!S.track,
    run,
    align,
  };
  Object.defineProperties(ctx.media, Object.getOwnPropertyDescriptors(bar));
  Object.assign(S, { press, mark: later, markNow: mark, on, pause, finished, claim });
}
