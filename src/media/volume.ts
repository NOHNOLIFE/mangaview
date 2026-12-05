import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaState, VolumeIcon } from './types.ts';

export function install(ctx: Ctx, S: MediaState): void {
  const { get, put } = ctx;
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
