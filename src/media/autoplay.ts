import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState } from './types.ts';
import { extend } from '../core/lang.ts';
import { autoplayOk } from '../core/control.ts';

extend({
  mvAutoplayTip: [
    'Autoplay: play a video when scrolling stops on it',
    '自动播放：滚动停在视频上时自动开始播放',
    '自動再生：スクロールが止まったところの動画を再生',
    '자동 재생: 스크롤이 멈춘 곳의 동영상을 재생',
  ],
  mvAutoplayComic: [
    'Autoplay: not available in Image mode, switch the scroll mode first',
    '自动播放：图片模式下不可用，请先切换滚动模式',
    '自動再生：画像モードでは使えません。スクロールモードを切り替えてください',
    '자동 재생: 이미지 모드에서는 사용할 수 없습니다. 스크롤 모드를 먼저 바꾸세요',
  ],
});
const SETTLE = 300;

export function install(ctx: Ctx, S: MediaState): void {
  const { main, get } = ctx,
    { players } = S;
  let armed = false;
  const passing = (p: MediaPlayer | null): p is MediaPlayer => p?.by === 'auto' || p?.by === 'walk';
  function drop(p: MediaPlayer): void {
    p.wantPlay = false;
    if (p.state === 'ready' && !p.el.paused) p.el.pause();
  }
  function watch() {
    const tr = S.track;
    if (passing(tr) && !S.inView(tr) && S.full !== tr) {
      drop(tr);
      S.after({ type: 'view', inView: false, full: false });
    }
    for (const p of players.values()) {
      if (!(p.wantPlay || p.userPaused || p.done)) continue; // 没有要清的标记就不读布局（滚动的每个事件都会来这里）
      if (p === S.track || S.full === p || S.inView(p)) continue;
      p.wantPlay = false;
      p.userPaused = false;
      p.done = false;
    }
  }
  let settleTimer = 0;
  const allowed = () => get('autoplay') === true && autoplayOk(ctx.transport.mode);
  function settled() {
    if (!allowed() || !armed || document.hidden || ctx.transport.running) return;
    if (S.all().some((p) => (p.state === 'ready' && !p.el.paused) || p.wantPlay)) return;
    const p = S.pick();
    if (!p || p.kind !== 'video' || p.userPaused || p.done || p === S.track) return;
    p.by = 'auto';
    S.select(p, 'play');
    S.start(p);
  }
  main.addEventListener(
    'scroll',
    () => {
      watch();
      if (!allowed()) return; // 没开自动播放就不排定时器
      clearTimeout(settleTimer);
      settleTimer = setTimeout(settled, SETTLE);
    },
    { passive: true },
  );
  for (const type of ['keydown', 'pointerdown', 'wheel'] as const)
    window.addEventListener(
      type,
      (e) => {
        if (e.isTrusted) armed = true;
      },
      { capture: true, passive: true },
    );
  ctx.on('select', () => {
    armed = false;
    const tr = S.track;
    if (passing(tr)) drop(tr);
    S.after({ type: 'book' });
  });

  ctx.prefs.runtime('autoplay', false);
  S.autoplayOn = allowed;
}
