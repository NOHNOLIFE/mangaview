// 媒体播放驱动与总控（transport / engine / filebar）状态衔接。
import type { Book, Page, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaPlayer, MediaRunApi, MediaState, PlayOrigin, PressFrom } from './types.ts';
import { avOf, pageKind, pageList } from '../core/model.ts';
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
  const viewOf = (): Ctx['view'] => ctx.view;
  const head = (page: Page): Seconds => clipOf(page)?.a ?? 0;
  let queued: QueuedPlay | null = null,
    lastFinish: { p: MediaPlayer; at: number } | null = null;
  const candidates = (book: Book): number[] => avOf(book).filter((i) => S.playable(book.pages[i]));
  function finished(p: MediaPlayer): void {
    const now = performance.now();
    if (lastFinish?.p === p && now - lastFinish.at < 800) return;
    lastFinish = { p, at: now }; // 范围末尾播完与 ended 可能先后到达，短时间内去重
    if (p.by === 'user' || p.by === 'auto') return S.proceed(p);
    if (p.by === 'scroll' && p.book === ctx.current) ctx.engine.ended(p.page);
  }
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
  // 重新点开时清掉去重记录，避免 0.8s 内播完的短文件无法接续。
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

  function pauseScroll(): void {
    if (queued?.play && queued.by === 'scroll') queued = null;
    for (const p of S.all()) if (p.by === 'scroll' && on(p)) pause(p);
  }
  S.changed = () => later();

  function press(p: MediaPlayer, from: PressFrom = 'bar'): void {
    if (from === 'page' && p.book === ctx.current && S.hosted(p)) {
      const i = pageList(p.book).indexOf(p.page);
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

  const playerAt = (page: Page): MediaPlayer | undefined =>
    [...players.values()].find((p) => p.page === page && p.book === ctx.current);
  const run: MediaRunApi = {
    playable: (page) => S.playable(page),
    first() {
      const p = S.pick();
      return p && !(p === S.track && p.done) ? p.page : null;
    },
    // fresh && ctx.fold.on（图片/影音模式）时强制从头播，混合模式沿用位置记忆。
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
    busy: () => !!S.track && S.track.by === 'user' && on(S.track),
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
  main.addEventListener('scroll', later, { passive: true });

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

  const rate = (): number => ctx.transport.playRate;
  function applyRate(p: MediaPlayer): void {
    p.el.defaultPlaybackRate = rate();
    p.el.playbackRate = rate();
  }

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
  ctx.on('select', () => later());

  function target(d: number): number | null {
    const book = ctx.current;
    if (!book) return null;
    const list = candidates(book).filter((i) => !ctx.fold.hidden(i)),
      p = S.current(),
      cur = p && p.book === book ? pageList(book).indexOf(p.page) : (S.focusFile()?.i ?? viewOf().position()?.i ?? 0); // 滑动中取正在滑向的目标页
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

  // 按属性描述符并入，保留 getter。
  const bar = {
    press: (x: MediaPlayer | Element | null | undefined, from: PressFrom = 'bar'): void => {
      const p = x && 'el' in x && x.el instanceof HTMLMediaElement ? x : playerOf(x instanceof Element ? x : null);
      if (p) press(p, from);
    },
    target: () => S.target(),
    fullscreen: (p: MediaPlayer) => S.fullscreen(p),
    isFull: (p: MediaPlayer | null | undefined) => !!p && S.full === p,
    get volume() {
      return S.volume;
    },
    get muted() {
      return S.muted;
    },
    setVolume: (v: unknown, hud: MediaHud | boolean | null = null) => S.setVolume(v, hud),
    setMuted: (b: boolean) => S.setMuted(b),
    volIcon: () => S.volIcon(),
    step,
    canStep: (d: number) => (queueMode() ? ctx.media.queue.canStep(d) : target(d) != null),
    hasMedia: (book: Book | null | undefined) => !!book && avOf(book).length > 0,
    hasTrack: () => !!S.track,
    run,
    align,
  };
  Object.defineProperties(ctx.media, Object.getOwnPropertyDescriptors(bar));
  Object.assign(S, { press, mark: later, markNow: mark, on, pause, finished, claim });
}
