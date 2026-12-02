// 自动播放：
// - 自动播放（偏好 'autoplay'，默认关闭；开关是总控栏控制行里的「自动播放」按钮，reader/controlbar.ts，设置面板里没有这一项）：未在自动滚动、混合 / 影音模式、没有任何媒体在播放（含后台播放的当前曲目）时，
//   滚动停稳后阅读焦点（readfocus.ts）是视频就播放它（音频不自动开始；播不了的、手动暂停过、播完的在它中线离开视窗之前不再自动播放；
//   不碰当前曲目）。启动或切书后，本窗口有过用户操作才自动播放，避免一打开就出声。
// - 由自动播放开始的视频（p.by === 'auto'）与 W / S 落到媒体开始播放的（'walk'，reader/autoscroll.ts）成为当前曲目，
//   但中线离开视窗（全屏中的除外）或切书即暂停并取消（core/selection.ts）。自动播放开始的视频播完与手动开始的一样按播放列表接续
//   （driver.ts finished：它不在列表里时列表换成它所在的书；接下去的是普通的后台播放，原曲目在眼前时正文跟过去，follow.ts），W / S 开始的播完即停；
//   用户手动接管（点它播放 / 暂停，driver.ts press）后按后台播放对待。
// - 翻屏对齐（driver.ts 的 align，A / D / ← / →）与自动播放共用开关 S.autoplayOn（图片模式、自动播放关闭时都不生效）。
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState } from './types.ts';
import { extend } from '../core/lang.ts';
import { autoplayOk } from '../core/control.ts';

// 总控栏的自动播放按钮（reader/controlbar.ts）的提示：开着的说明、图片模式下不可用的原因。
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
// 自动播放：滚动停稳 SETTLE 毫秒后才开始。
const SETTLE = 300;

export function install(ctx: Ctx, S: MediaState): void {
  const { main, get } = ctx,
    { players } = S;
  let armed = false;
  // 自动播放、W / S 开始、用户尚未接手的当前曲目：离开视窗、切书即取消。
  const passing = (p: MediaPlayer | null): p is MediaPlayer => p?.by === 'auto' || p?.by === 'walk';
  // 由自动播放开始、用户尚未接手的当前曲目离开视窗或切书：暂停并取消。
  function drop(p: MediaPlayer): void {
    p.wantPlay = false;
    if (p.state === 'ready' && !p.el.paused) p.el.pause();
  }
  // 滚动、重排后：自动播放的当前曲目中线离开视窗即暂停并取消；其余播放器中线离开视窗后清掉手动暂停、播完的标记（当前曲目除外）。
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

  // ---- 偏好：自动播放（默认关闭，运行时类偏好，各窗口独立，「还原默认设置」重置）。
  ctx.prefs.runtime('autoplay', false);
  S.autoplayOn = allowed;
}
