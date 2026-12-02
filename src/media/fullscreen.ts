// 视频全屏：页面全屏，该视频铺满窗口（.mv-full，样式在 shell.css），总控栏与文件栏照常从底缘弹出。S.full 是全屏的播放器（没有为 null）。
// 该视频成为选中媒体、画面在页内，在正文里居中（窗口尺寸变化时仍在虚拟列表的可见范围里；不在正文里的——别的书里的——
// 临时挂到阅读区里，stage.ts lift），并铺满窗口居中显示（.mv-full：不受正文里的宽度上限影响，盖住其他页），其余照常：鼠标到底缘弹出文件栏和总控栏，
// 快捷键、字幕照常；全屏期间滚轮不滚动正文，退出后回到进入前的阅读位置。
// 退出时：进入全屏时这个视频正在眼前、期间换过曲目的，正文落到当前曲目所在的页（follow.ts 的 S.leftFull），否则回到进入前的阅读位置。
// 全屏跟随当前曲目（follow，track.ts 换曲目时调用）：全屏期间当前曲目换了（播完接续、上一个 / 下一个、列表点选），新曲目是视频时
// 全屏画面换成它（不重新请求页面全屏，退出时仍回到最初进入前的位置），是音频（或没有曲目、播不了）时退出全屏。
import type { Page, ReadingAnchor } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState, ReaderViewLike } from './types.ts';
import { extend } from '../core/lang.ts';

extend({
  mvFull: ['Fullscreen', '全屏', '全画面', '전체 화면'],
  mvExitFull: ['Exit fullscreen', '退出全屏', '全画面を終了', '전체 화면 종료'],
});

export function install(ctx: Ctx, S: MediaState): void {
  const viewOf = (): ReaderViewLike => ctx.view as unknown as ReaderViewLike;
  // ---- 视频全屏：页面全屏，该视频铺满窗口（.mv-full，样式在 shell.css），总控栏与文件栏照常从底缘弹出。
  // own：全屏是这里请求的（退出视频全屏时一并退出）；进入前已在全屏（工具栏的全屏按钮）时只铺满、不改变页面的全屏。
  let own = false,
    back: ReadingAnchor | null = null,
    first: MediaPlayer | null = null; // 进入全屏时正在眼前的那个视频（不在眼前为 null）：退出时见 follow.ts 的 S.leftFull
  function fullscreen(p: MediaPlayer): void {
    if (S.full === p) return leaveFull();
    if (ctx.deck?.on) return; // 播放器模式盖住了阅读区，不进入视频全屏
    const was = !!S.full;
    if (was) drop();
    if (p.kind !== 'video' || p.state === 'failed') return;
    if (!was) first = S.inFront(p) ? p : null;
    back = viewOf().anchor();
    S.select(p, 'press', { page: true }); // 全屏的视频即选中媒体（不压暗、没有大播放键），画面在页内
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
  // 铺满显示 p：先在正文里居中（窗口变成全屏尺寸、正文重排后它仍在虚拟列表的可见范围里，不被卸载），退出时回到 back；
  // 不在正文里的（别的书里、还没画出来的）临时挂到阅读区里。
  function enter(p: MediaPlayer): void {
    S.full = p;
    const i = p.book === ctx.current ? (p.book.pages as Page[]).indexOf(p.page) : -1;
    if (i >= 0) viewOf().jump({ i, f: 0.5 });
    if (!S.hosted(p)) S.lift(p);
    p.node.classList.add('mv-full');
  }
  // 当前曲目从 old 换成 p（track.ts setTrack）：old 正在全屏时，视频接着全屏显示，其余退出全屏。
  function follow(old: MediaPlayer | null, p: MediaPlayer | null): void {
    if (!old || !S.full || S.full !== old || p === old) return;
    if (!p || p.kind !== 'video' || p.state === 'failed') return leaveFull();
    old.node.classList.remove('mv-full');
    S.unlift(old);
    enter(p);
    changedFull();
  }
  // 退出视频全屏：取消铺满，这里请求的页面全屏一并退出，回到进入前的阅读位置。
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
  // 窗口尺寸的变化由正文按视窗中心保持；全屏期间改变过的阅读位置在尺寸稳定后放回进入前的位置。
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
  // 按 Esc 或别的方式退出了页面全屏：视频全屏随之结束。
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && S.full) {
      own = false;
      leaveFull();
    }
  });
  // 全屏期间滚轮不滚动正文（画面铺满窗口，滚动只会改变背后的阅读位置）。要拦默认滚动只能是非被动监听，
  // 而非被动的滚轮监听会让浏览器每次滚轮都先等主线程：只在全屏期间挂上，平时正文的滚轮滚动不经主线程。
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
