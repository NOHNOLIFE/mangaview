// 媒体模块唯一入口：装配共享状态 S 并向外提供 ctx.media、ctx.player 与 ctx.view.hooks.media。
import type { Book, MediaKind, Page, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type {
  MediaApi,
  MediaPlayer,
  MediaState,
  PageNode,
  PlayerApiCore,
  PlayerControl,
  PlayerDecorator,
} from './types.ts';
import { isAvPage, pageKind, shownName, stem } from '../core/model.ts';
import { midName } from '../ui/names.ts';
import { mediaTile } from './art.ts';
import { noteDuration } from './durations.ts';
import { createFix } from './audiofix.ts';
import { audioIo } from './audioprobe.ts';
import { install as volume } from './volume.ts';
import { install as sections } from './sections.ts';
import { install as position } from './position.ts';
import { install as hud } from './hud.ts';
import { install as seekbar } from './seekbar.ts';
import { install as shell } from './shell.ts';
import { install as fullscreen } from './fullscreen.ts';
import { install as player } from './player.ts';
import { install as stage } from './stage.ts';
import { install as track } from './track.ts';
import { install as readfocus } from './readfocus.ts';
import { install as autoplay } from './autoplay.ts';
import { install as keys } from './keys.ts';
import { install as surface } from './surface.ts';
import { install as driver } from './driver.ts';
import { install as queue } from './queue.ts';
import { install as subtitles } from './subtitles.ts';
import { install as follow } from './follow.ts';

export function install(ctx: Ctx): void {
  const S = {
    players: new Map<Element, MediaPlayer>(),
    times: new WeakMap<Page, Seconds>(),
    controls: [] as PlayerControl[],
    decorators: [] as PlayerDecorator[],
    failedPages: new WeakSet<Page>(),
    track: null as MediaPlayer | null,
  } as MediaState;
  S.playable = (page) => !!page && isAvPage(page) && !page.bad && !S.failedPages.has(page);
  // 需额外计入停放中、已脱离正文节点映射的当前曲目。
  S.all = () => {
    const out = [...players.values()],
      tr = S.track;
    if (tr && players.get(tr.node) !== tr) out.push(tr);
    return out;
  };
  const find = (book: Book, page: Page): MediaPlayer | null =>
    S.all().find((q) => q.book === book && q.page === page) ?? null;
  S.find = find;
  const { players, controls, decorators } = S;
  const api: PlayerApiCore = {
    play: (p) => S.start(p),
    pause: (p) => {
      p.userPaused = true;
      p.el.pause();
    },
    seek: (p, s) => S.seek(p, s),
    duration: (p) => (Number.isFinite(p.el.duration) ? p.el.duration : (p.page.d ?? null)),
    time: (p) => (p.state === 'ready' ? p.el.currentTime : S.resume(p.book, p.page)),
  };
  S.api = api;
  S.fix = createFix<MediaPlayer>({
    ...audioIo,
    save(p) {
      if (p.book === ctx.current) ctx.view.hooks.measured?.();
      else ctx.safe(ctx.persist)(p.book);
    },
    gain: () => (S.muted ? 0 : S.volume),
    muted: () => S.muted,
  });
  ctx.on('media', (key) => {
    if (key === 'volume') S.fix.volume();
  });
  volume(ctx, S);
  sections(ctx, S);
  position(ctx, S);
  hud(ctx, S);
  seekbar(ctx, S);
  shell(ctx, S);
  fullscreen(ctx, S);
  player(ctx, S);
  stage(ctx, S);
  track(ctx, S);
  readfocus(ctx, S);

  // 当前曲目离开视窗时不卸载源，以保持后台播放。
  ctx.view.hooks.media = (node: PageNode, book: Book, page: Page, kind: MediaKind, k: number, visible: boolean) => {
    if (k) {
      if (!node.firstChild) node.append(ctx.mediaTile(page, book));
      return;
    }
    let p = players.get(node);
    if (!p) {
      const tr = S.track;
      if (tr && players.get(tr.node) !== tr && tr.book === book && tr.page === page) S.host((p = tr), node);
      else p = S.build(node, book, page, kind);
    }
    p.visible = visible;
    S.mark();
    S.focusSoon();
    if (visible) S.claim(p);
    if (visible) {
      if (p.state === 'idle') S.load(p);
    } else if (p !== S.track && (p.state === 'loading' || p.state === 'ready')) S.unload(p);
  };
  autoplay(ctx, S);

  ctx.mediaTile = (page, book = ctx.current) =>
    mediaTile(ctx, page, pageKind(page), book, midName(stem(shownName(page))));
  ctx.media = {
    current: () => S.current(),
    here: () => S.here(),
    track: () => S.track,
    stage: S.stage,
    focus: () => S.focusFile(),
    land: (i, to) => S.land(i, to),
    noteDuration(book, page, d) {
      if (noteDuration(ctx, book, page, d)) S.onDuration();
    },
    hud: (host) => S.makeHud(host),
    goto(book, page, s) {
      if (!Number.isFinite(s)) return;
      S.rest(page, s);
      const p = find(book, page);
      if (p && p.state !== 'failed') S.seek(p, s);
    },
  } as MediaApi;
  keys(ctx, S);
  surface(ctx, S);
  ctx.player = {
    add(c) {
      controls.push(c);
      for (const p of S.all()) S.layoutControls(p);
    },
    controls: () => controls,
    seekBar: (get) => S.makeBar(get),
    timeBox: (get, cls, hud) => S.makeTime(get, cls, hud),
    paintBar: (parts, p, at) => S.paintBar(parts, p, at),
    paintLine: (parts, tl, book, page, t) => S.paintLine(parts, tl, book, page, t),
    decorate(fn) {
      decorators.push(fn);
      for (const p of S.all())
        try {
          fn(p);
        } catch (e) {
          console.warn(e);
        }
    },
    refresh() {
      S.refreshAll();
    },
    list: () => S.all(),
    position(book, page) {
      const p = find(book, page);
      if (p) return { t: api.time(p) || 0, d: api.duration(p), playing: p.state === 'ready' && !p.el.paused };
      return { t: S.resume(book, page), d: page.d ?? null, playing: false };
    },
    api,
  };
  ctx.marks.attachPlayer(ctx.player);
  driver(ctx, S);
  queue(ctx, S);
  follow(ctx, S);
  subtitles(ctx);
  const refreshBook = (book: Book) => {
    for (const p of S.all()) if (p.book === book) S.decorate(p);
  };
  ctx.on('marks', refreshBook);
  ctx.on('synced', (book, keys) => {
    if (keys.includes('bookmarks')) refreshBook(book);
    if (keys.includes('mediaPos'))
      for (const p of S.all())
        if (p.book === book && p.state !== 'ready') {
          S.rest(p.page, S.savedPos(book, p.page));
          S.progress(p);
        }
  });
}
