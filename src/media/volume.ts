// 统一音量：全应用一套音量和静音（S.volume / S.muted），所有媒体共用；运行时类偏好（各窗口独立），去抖保存。
// 音量按钮与小面板（reader/controlbar-dial.ts volumeDial，经 ctx.media 调用）在总控栏与播放器面板的标题行；按键调音量在 keys.ts（播放器面板里的按键与内容区上的滚轮在 deckview.ts）。
// 变化时派发 ctx.emit('media', 'volume')。
// setVolume(值, 提示)：提示为 true 时在阅读界面的提示浮层显示音量（带音量条），为浮层实例（hud.ts）时显示在那里（播放器面板）。
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaState, VolumeIcon } from './types.ts';

export function install(ctx: Ctx, S: MediaState): void {
  const { get, put } = ctx;
  // ---- 统一音量：全应用一套音量和静音，所有媒体共用；运行时类偏好（各窗口独立），去抖保存。
  const level = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) && v !== null && v !== '' ? Math.min(1, Math.max(0, n)) : 1;
  };
  let saveTimer = 0;
  ctx.prefs.runtime('volume', 1).runtime('muted', false);
  S.volume = level(get('volume'));
  S.muted = !!get('muted');
  function applyVolume() {
    for (const p of S.all()) {
      p.el.volume = S.volume;
      p.el.muted = S.muted;
    }
    ctx.emit('media', 'volume');
  }
  function saveVolume() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      put('volume', S.volume);
      put('muted', S.muted);
    }, 300);
  }
  function setVolume(v: unknown, hud: MediaHud | boolean | null = null): void {
    S.volume = level(v);
    if (S.volume > 0) S.muted = false;
    applyVolume();
    saveVolume();
    const h = hud === true ? S.hud : hud || null;
    if (h) h.show(volIcon(), Math.round(S.volume * 100) + '%', S.volume);
  }
  function setMuted(on: boolean): void {
    S.muted = !!on;
    applyVolume();
    saveVolume();
  }
  const volIcon = (): VolumeIcon => (S.muted || !S.volume ? 'volume-x' : S.volume < 0.5 ? 'volume-low' : 'volume');
  window.addEventListener('pagehide', () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      put('volume', S.volume);
      put('muted', S.muted);
    }
  });
  Object.assign(S, { setVolume, setMuted, volIcon });
}
