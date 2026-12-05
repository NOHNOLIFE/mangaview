// 兜底声音按锚点 {media, ctx, rate} 与 <video> 同步；变速直接随 playbackRate 变调，不做时间拉伸。
export interface Anchor {
  media: number;
  ctx: number;
  rate: number;
}
export interface VideoFacts {
  time: number;
  rate: number;
  paused: boolean;
  seeking: boolean;
  ended: boolean;
  ready: boolean;
}
export interface AudioFacts {
  running: boolean;
  anchor: Anchor | null;
  now: number;
}
export type SyncAction = 'idle' | 'keep' | 'stop' | 'start';

/** 允许的最大时间漂移（秒），超出则重新对齐。 */
export const DRIFT = 0.15;
export const advancing = (v: VideoFacts): boolean => !v.paused && !v.seeking && !v.ended && v.ready;
export const mediaAt = (a: Anchor, now: number): number => a.media + (now - a.ctx) * a.rate;
export function syncAction(v: VideoFacts, a: AudioFacts): SyncAction {
  if (!advancing(v)) return a.running ? 'stop' : 'idle';
  if (!a.running) return 'start';
  if (!a.anchor) return 'keep'; // 刚开始，等 AudioContext 恢复 / 首个缓冲
  if (a.anchor.rate !== v.rate) return 'start';
  return Math.abs(mediaAt(a.anchor, a.now) - v.time) > DRIFT ? 'start' : 'keep';
}

/** 世代令牌：每次换源/卸载递增以作废旧异步任务，await 后用 live(token) 校验。 */
export function gate(): { next(): number; cancel(): void; live(token: number): boolean } {
  let n = 0;
  return {
    next: () => ++n,
    cancel: () => void ++n,
    live: (token) => token === n,
  };
}
