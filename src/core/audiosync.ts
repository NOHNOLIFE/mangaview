// 兜底声音与 <video> 的同步规则：纯函数，不碰 DOM 与 Web Audio，可在 Node 里单测。实现在 media/audiofix.ts（控制）与 media/audioengine.ts（解码与输出）。
// 声音按「锚点」排程：anchor = {media, ctx, rate} 表示媒体时间 media 对应 Web Audio 时钟 ctx，之后每过 1 秒时钟媒体前进 rate 秒；
// 视频的状态变化（播放、暂停、定位、缓冲、变速、播完）或漂移超过 DRIFT 时重新对齐，对齐只有两种动作：停掉、从视频当前时间重新开始。
// 变速用 playbackRate 跟随，声音会随之变调（不做时间拉伸，保持轻量）。
export interface Anchor {
  media: number;
  ctx: number;
  rate: number;
}
/** 视频此刻的事实（从媒体元素读）。ready：数据够继续播放（readyState ≥ 3）。 */
export interface VideoFacts {
  time: number;
  rate: number;
  paused: boolean;
  seeking: boolean;
  ended: boolean;
  ready: boolean;
}
/** 声音此刻的事实：running 已开始（含还在等 AudioContext 恢复或首个缓冲）；anchor 排程已定下来才有；now 是 Web Audio 时钟。 */
export interface AudioFacts {
  running: boolean;
  anchor: Anchor | null;
  now: number;
}
export type SyncAction = 'idle' | 'keep' | 'stop' | 'start';

/** 允许的漂移（秒）：超过就重新对齐。 */
export const DRIFT = 0.15;
/** 视频是否在往前走：这时声音才该出。 */
export const advancing = (v: VideoFacts): boolean => !v.paused && !v.seeking && !v.ended && v.ready;
/** 锚点在 Web Audio 时钟 now 时对应的媒体时间。 */
export const mediaAt = (a: Anchor, now: number): number => a.media + (now - a.ctx) * a.rate;
/** 下一步：视频没在走 → 停（已停则 idle）；在走而声音没开始 → start；速率变了或漂移超限 → start（重新对齐）；否则 keep。 */
export function syncAction(v: VideoFacts, a: AudioFacts): SyncAction {
  if (!advancing(v)) return a.running ? 'stop' : 'idle';
  if (!a.running) return 'start';
  if (!a.anchor) return 'keep'; // 刚开始，等 AudioContext 恢复 / 首个缓冲
  if (a.anchor.rate !== v.rate) return 'start';
  return Math.abs(mediaAt(a.anchor, a.now) - v.time) > DRIFT ? 'start' : 'keep';
}

/** 世代令牌：每次挂源、换源、卸载都作废之前的异步任务（探测、加载模块、打开输入）；任务每个 await 之后用 live 判断自己还有没有用。 */
export function gate(): { next(): number; cancel(): void; live(token: number): boolean } {
  let n = 0;
  return {
    next: () => ++n,
    cancel: () => void ++n,
    live: (token) => token === n,
  };
}
