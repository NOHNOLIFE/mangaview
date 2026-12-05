import type { Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaPlayer, MediaState, MediaTimeline } from './types.ts';
import { clock, seekStep, nudge } from '../core/model.ts';
import { volumeKey } from '../core/mediakeys.ts';
import { spaceAction } from '../core/selection.ts';
import { ownLine, toAxis, fromAxis, length, has, within, stepBy, atEdge } from '../core/timeline.ts';
import type { AxisPoint } from '../core/timeline.ts';

interface HeldSeek {
  p: MediaPlayer;
  d: number;
  hud: MediaHud;
  tl: MediaTimeline;
  u: Seconds;
  L: Seconds;
  tracked: boolean;
  t0: number;
  frozen: MediaPlayer | null;
  waiting?: MediaPlayer;
  pending?: boolean;
  timer?: number;
}

export function install(ctx: Ctx, S: MediaState): void {
  const { api } = S;
  function axisOf(p: MediaPlayer): MediaTimeline {
    const merged = p === S.track ? ctx.media.merge.timelineOf(p) : null;
    if (merged && has(merged, p.book, p.page)) return merged;
    const own = ownLine(p.book, p.page, api.duration(p));
    return length(own) ? own : { spans: [{ book: p.book, page: p.page, a: 0, b: Infinity }] };
  }
  const inFile = (r: AxisPoint, p: MediaPlayer): boolean => r.span.page === p.page && r.span.book === p.book;
  function axisGo(tl: MediaTimeline, u: Seconds, p: MediaPlayer): void {
    const r = fromAxis(tl, within(u, length(tl)));
    if (!r) return;
    if (inFile(r, p)) S.seek(p, r.t);
    else ctx.media.merge.seek(r.span, r.t);
  }
  Object.assign(S, { axisOf, axisGo });

  // 按下时锁定时间轴；跨文件时上一文件未就绪仅推进游标避免连开多个；到轴端将 playbackRate 置 0 定住防止播过界。
  let held: HeldSeek | null = null;
  function freeze(p: MediaPlayer | null): void {
    if (!held) return;
    const was = held.frozen;
    if (was === p) return;
    if (was) was.el.playbackRate = ctx.transport.playRate;
    if (p) p.el.playbackRate = 0;
    held.frozen = p;
  }
  // 停在末端的文件若还在加载，就绪后立即定住防止播完跳到下一项。
  function freezeWhenReady(h: HeldSeek, p: MediaPlayer): void {
    if (h.waiting === p) return;
    h.waiting = p;
    const ready = () => held === h && h.p === p && p.state === 'ready' && atEdge(h.u, h.d, h.L) && freeze(p);
    p.el.addEventListener('loadedmetadata', ready, { once: true });
  }
  function tick(): void {
    const h = held,
      track = S.track;
    if (!h) return;
    // 当前曲目自行切换时，仍在同一轴上则跟随，走出即停。
    if (h.tracked && !h.pending && track !== h.p) {
      if (!track || !has(h.tl, track.book, track.page)) return hold.stop();
      freeze(null);
      h.p = track;
      h.u = toAxis(h.tl, track.book, track.page, api.time(track)) ?? h.u;
    }
    const p = h.p,
      ready = p.state === 'ready';
    if (p.state === 'failed' || !S.all().includes(p)) return hold.stop();
    if (ready && !h.pending && !h.frozen) h.u = toAxis(h.tl, p.book, p.page, p.el.currentTime) ?? h.u;
    h.u = stepBy(h.u, h.d * seekStep(performance.now() - h.t0), h.L);
    const aim = within(h.u, h.L),
      r = fromAxis(h.tl, aim),
      edge = atEdge(h.u, h.d, h.L);
    if (!r) return;
    h.pending = false;
    if (inFile(r, p)) {
      const now = ready ? p.el.currentTime : null,
        // 已在目标点或向前到头已走进末端留白时不回拽。
        there = now != null && (Math.abs(now - r.t) < 0.01 || (edge && h.d > 0 && now >= r.t && now <= r.span.b));
      if (!there) S.moveTo(p, r.t);
    } else if (p.state === 'loading') h.pending = true;
    else {
      freeze(null);
      ctx.media.merge.seek(r.span, r.t);
      h.p = S.track ?? p;
    }
    freeze(edge && !h.pending && h.p.state === 'ready' ? h.p : null);
    if (edge && !h.pending && h.p.state !== 'ready') freezeWhenReady(h, h.p);
    h.hud.show(
      h.d > 0 ? 'fast-forward' : 'rewind',
      clock(edge && h.d > 0 && Number.isFinite(h.L) ? h.L : aim),
      null,
      0,
    );
  }
  const hold = {
    start(p: MediaPlayer | null | undefined, d: number, hud: MediaHud = S.hud): boolean {
      hold.stop();
      // 刚经合并进度条切过去且尚在加载的当前曲目也接受快进/快退，读好后从记下的落点开始。
      if (!p || p.state === 'failed' || (p.state !== 'ready' && p !== S.track)) return false;
      const tl = axisOf(p),
        u = toAxis(tl, p.book, p.page, api.time(p)) ?? 0;
      held = { p, d, hud, tl, u, L: length(tl), tracked: p === S.track, t0: performance.now(), frozen: null };
      tick();
      if (held) held.timer = setInterval(() => held && tick(), 250);
      return !!held;
    },
    stop(): void {
      if (!held) return;
      clearInterval(held.timer);
      freeze(null);
      const h = held;
      held = null;
      // 松开时若仍有未切过去的文件，补切到最后落点。
      if (h.pending && S.track === h.p) axisGo(h.tl, h.u, h.p);
      h.hud.hide(700);
    },
  };
  S.hold = hold;
  ctx.pageHold = {
    start: (d, p = S.current(), hud) => hold.start(p, d, hud),
    stop: () => hold.stop(),
  };
  function space(shift: boolean): void {
    const tr = ctx.transport,
      p = S.pick(),
      act = spaceAction({ shift, running: tr.running, playable: !!p, track: !!S.track });
    if (act === 'toggle') tr.toggle();
    else if (act === 'focus' && p) S.press(p, 'bar');
    else if (act === 'track' && S.track) S.press(S.track, 'bar');
    else tr.start();
  }
  // 按 code 识别，因为 Shift+; 的 key 为 ':'。
  ctx.keys.push({
    down(e) {
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) space(e.shiftKey);
        return true;
      }
      if (e.altKey) return false;
      const d = volumeKey(e);
      if (!d) return false;
      e.preventDefault();
      if (e.shiftKey) {
        if (!e.repeat) ctx.media.queue.step(d);
      } else S.setVolume(nudge(S.volume, d), true);
      return true;
    },
  });
}
