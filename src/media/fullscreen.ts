// 视频页面全屏（.mv-full）：接管滚轮拦截与切歌/退出定位恢复。
import type { ReadingAnchor } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState } from './types.ts';
import { extend } from '../core/lang.ts';
import { pageList } from '../core/model.ts';

extend({
  mvFull: ['Fullscreen', '全屏', '全画面', '전체 화면'],
  mvExitFull: ['Exit fullscreen', '退出全屏', '全画面を終了', '전체 화면 종료'],
});

export function install(ctx: Ctx, S: MediaState): void {
  const viewOf = (): Ctx['view'] => ctx.view;
  // own 记录页面全屏是否由本模块请求，避免退出时误退出外部开启的全屏。
  let own = false,
    back: ReadingAnchor | null = null,
    first: MediaPlayer | null = null;
  function fullscreen(p: MediaPlayer): void {
    if (S.full === p) return leaveFull();
    if (ctx.deck?.on) return;
    const was = !!S.full;
    if (was) drop();
    if (p.kind !== 'video' || p.state === 'failed') return;
    if (!was) first = S.inFront(p) ? p : null;
    back = viewOf().anchor();
    S.select(p, 'press', { page: true });
    enter(p);
    document.body.classList.add('mv-fullvideo');
    own = !document.fullscreenElement;
    if (own)
      document.documentElement.requestFullscreen?.().catch(() => {
        own = false;
        if (S.full === p) leaveFull();
      });
    changedFull();
  }
  // 先在正文居中该页，防止全屏导致窗口尺寸变化重排时该页被虚拟列表卸载。
  function enter(p: MediaPlayer): void {
    S.full = p;
    const i = p.book === ctx.current ? pageList(p.book).indexOf(p.page) : -1;
    if (i >= 0) viewOf().jump({ i, f: 0.5 });
    if (!S.hosted(p)) S.lift(p);
    p.node.classList.add('mv-full');
  }
  function follow(old: MediaPlayer | null, p: MediaPlayer | null): void {
    if (!old || !S.full || S.full !== old || p === old) return;
    if (!p || p.kind !== 'video' || p.state === 'failed') return leaveFull();
    old.node.classList.remove('mv-full');
    S.unlift(old);
    enter(p);
    changedFull();
  }
  function leaveFull() {
    if (!S.full) return;
    drop();
    if (own && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    own = false;
    const f = first;
    first = null;
    if (S.leftFull(f)) back = null;
    else restore();
    changedFull();
  }
  function drop() {
    S.full?.node.classList.remove('mv-full');
    S.unlift(S.full);
    S.full = null;
    document.body.classList.remove('mv-fullvideo');
    blockWheel();
  }
  // 等退出全屏后的尺寸稳定两帧再恢复进入前的阅读位置。
  function restore() {
    const a = back;
    back = null;
    const book = ctx.current;
    if (!book) return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (ctx.current !== book) return;
        const view = viewOf(),
          now = view.anchor(),
          i = a ? book.pages.findIndex((pg) => pg.name === a.name) : -1;
        if (!a) {
          if (now) view.top = 0;
        } else if (i >= 0 && (now?.name !== a.name || Math.abs(now.f - a.f) > 0.001)) view.jump({ i, f: a.f });
      }),
    );
  }
  function changedFull() {
    blockWheel();
    for (const p of S.all()) S.render(p);
    ctx.emit('media', 'full');
  }
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && S.full) {
      own = false;
      leaveFull();
    }
  });
  // 仅全屏期间挂非被动 wheel 拦截正文滚动，避免平时拖慢合成器滚动。
  const noWheel = (e: WheelEvent): void => e.preventDefault();
  let wheelOff = false;
  function blockWheel() {
    if (!!S.full === wheelOff) return;
    wheelOff = !!S.full;
    if (wheelOff) ctx.main.addEventListener('wheel', noWheel, { passive: false });
    else ctx.main.removeEventListener('wheel', noWheel);
  }
  Object.assign(S, { fullscreen, leaveFull, follow });
}
