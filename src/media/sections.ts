// 媒体页的时间范围（媒体一侧）：页记录上的 a / b（秒，省略为文件开头 / 结尾，core/timeline.ts clipOf）。带范围的页，它自己的时间轴就是 [a, b]，
// 始终生效、没有开关：
// - 进度条只显示这一段（seekbar.ts 经 ownLine），时间显示为「范围内已播 / 范围总长」；定位（点击、拖动、快进 / 快退、跳字幕、书签）落在范围外时
//   取到范围内（clipAim，core/timeline.ts 的 snap）。
// - 起播、播放位置记忆、单文件循环都在范围内（clipStart：不在范围内从 a 起，player.ts start、position.ts resume）；
//   播到 b 即算这个媒体播完（clipTick：暂停并照常接续；b 就是文件末尾时由 ended 事件接续），在范围之前的拉回 a。
// 另：当前曲目所在的页被折叠（'fold'，reader/fold.ts）时，自动滚动、W / S、自动播放开始的媒体暂停并取消。
import type { Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState, MediaTimeRange } from './types.ts';
import { clipOf, startIn, snap, ownLine, EPS } from '../core/timeline.ts';
import { pageList } from '../core/model.ts';

export function install(ctx: Ctx, S: MediaState): void {
  // 当前曲目所在的页被折叠：后台播放的（by 'user'）照常播放（与滚出视窗相同，页节点回收时它停放）；
  // 其余（自动滚动、W / S、自动播放开始的）暂停并取消。
  ctx.on('fold', () => {
    const p = S.track;
    if (!p || p.by === 'user' || p.book !== ctx.current || !ctx.fold.hidden(pageList(p.book).indexOf(p.page)))
      return;
    if (p.state === 'ready' && !p.el.paused) p.el.pause();
    p.wantPlay = false;
    S.release(p);
  });
  // 这个播放器的媒体的时间范围 {a, b}（没有为 null；时长以元素读到的为准，没读到用页记录上的）。
  const clip = (p: MediaPlayer | null | undefined): MediaTimeRange | null =>
    p?.page ? clipOf(p.page, p.el ? S.api.duration(p) : p.page.d) : null;
  // 起播或恢复的位置：t 在范围内就是它，否则从范围开头起。
  const clipStart = (p: MediaPlayer, t: Seconds): Seconds => startIn(clip(p), t);
  // 播放中每次进度更新时调用：播到 b 即播完（暂停、清记忆、照常接续）；落在范围之前的拉回起点。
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
  // 从 from 定位到 to：有时间范围时返回范围内的落点（core/timeline.ts snap），否则为 null。
  function clipAim(p: MediaPlayer, from: Seconds, to: Seconds): Seconds | null {
    const c = clip(p);
    if (!c) return null;
    if (!Number.isFinite(c.b)) return Math.max(c.a, to); // 终点未知（时长还没读到）：只保证不早于起点
    return snap(ownLine(p.book, p.page, p.el ? S.api.duration(p) : p.page.d), p.book, p.page, from, to);
  }
  Object.assign(S, { clipOf: clip, clipStart, clipTick, clipAim });
}
