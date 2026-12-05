import type { Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState, MediaTimeRange } from './types.ts';
import { clipOf, startIn, snap, ownLine, EPS } from '../core/timeline.ts';
import { pageList } from '../core/model.ts';

export function install(ctx: Ctx, S: MediaState): void {
  // 后台播放（by 'user'）被折叠时保持播放并停放，仅停掉自动滚动 / walk / 自动播放的媒体。
  ctx.on('fold', () => {
    const p = S.track;
    if (!p || p.by === 'user' || p.book !== ctx.current || !ctx.fold.hidden(pageList(p.book).indexOf(p.page))) return;
    if (p.state === 'ready' && !p.el.paused) p.el.pause();
    p.wantPlay = false;
    S.release(p);
  });
  const clip = (p: MediaPlayer | null | undefined): MediaTimeRange | null =>
    p?.page ? clipOf(p.page, p.el ? S.api.duration(p) : p.page.d) : null;
  const clipStart = (p: MediaPlayer, t: Seconds): Seconds => startIn(clip(p), t);
  function clipTick(p: MediaPlayer): void {
    if (p.el.paused || p.el.seeking || p.state !== 'ready') return;
    const c = clip(p);
    if (!c) return;
    const t = p.el.currentTime;
    if (t >= c.b - EPS) {
      p.done = true;
      S.forget(p.page);
      p.el.pause();
      S.remember(p, 0);
      S.render(p);
      S.finished(p);
    } else if (t < c.a - EPS) S.selfSeek(p, c.a);
  }
  function clipAim(p: MediaPlayer, from: Seconds, to: Seconds): Seconds | null {
    const c = clip(p);
    if (!c) return null;
    if (!Number.isFinite(c.b)) return Math.max(c.a, to); // 终点未知时仅保证不早于起点
    return snap(ownLine(p.book, p.page, p.el ? S.api.duration(p) : p.page.d), p.book, p.page, from, to);
  }
  Object.assign(S, { clipOf: clip, clipStart, clipTick, clipAim });
}
