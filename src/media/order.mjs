// 播完后的去向与待接手的播放请求：
// - 一个媒体播完（或播不了而跳过）之后（finished）看是谁开始播放它（p.by）：自动滚动的（'scroll'）交给自动滚动（ctx.engine.ended，reader/engine.mjs：
//   三种模式都按它的步进与循环接着走，窗口在后台时也照样接续）；后台播放的（'user'）按播放列表接续（queue.mjs S.proceed），不滚动、不跳转。
//   自动播放（'auto'）、W / S（'walk'）开始的播完即停。
// - 候选媒体（candidates：上一个 / 下一个媒体用）：当前书里可播放的媒体，开着影音折叠模式且书里有区段时没有自己区段的跳过。
// - 待接手的播放请求（S.queued：自动滚动要播放的页，该页的播放器出现在视窗里时由 claim 接手）；切书时清掉。
import { pageKind } from '../core/model.mjs';

export function install(ctx, S) {
  const { players, failedPages } = S;
  const proceed = (...a) => S.proceed(...a);
  const seek = (...a) => S.seek(...a),
    start = (...a) => S.start(...a),
    inView = (...a) => S.inView(...a);
  // ---- 候选媒体：当前书里可播放的媒体（图片、播不了的跳过），按当前页序；开着影音折叠模式且书里有媒体区段时，
  // 没有自己区段的媒体也跳过（withSec：S.sectionMap 的结果）。
  function candidates(book, withSec) {
    const out = [];
    book.pages.forEach((pg, i) => {
      const k = pageKind(pg);
      if (
        (k === 'video' || k === 'audio') &&
        !pg.bad &&
        !failedPages.has(pg) &&
        (!withSec || withSec.get(pg.name)?.length)
      )
        out.push(i);
    });
    return out;
  }
  let lastFinish = null;
  function finished(p) {
    const now = performance.now();
    if (lastFinish?.p === p && now - lastFinish.at < 800) return;
    lastFinish = { p, at: now }; // 区段播完与 ended 可能先后到达
    if (p.by === 'user') return proceed(p);
    if (p.by === 'scroll' && p.book === ctx.current) ctx.engine?.ended?.(p.page);
  }
  // 要播放的页的播放器在视窗里时接手：成为当前曲目，定位到指定时间，play 为真则播放，否则只挂上源停在该画面。
  // fresh：后台播放（by 'user'）不在播放列表里时替换列表（queue.mjs）。
  function claim(p) {
    if (!S.queued || S.queued.page !== p.page || p.book !== ctx.current) return;
    const q = S.queued;
    S.queued = null;
    if (p.state === 'failed') return;
    p.by = q.by ?? 'user';
    S.select(p, q.hop ? 'switch' : 'play');
    p.hop = !!q.hop;
    seek(p, q.time);
    if (q.play) {
      if (q.fresh) S.ensure?.(p);
      start(p);
    }
  }
  function claimNow() {
    if (!S.queued) return;
    for (const p of players.values()) if (p.page === S.queued?.page && inView(p)) claim(p);
  }
  ctx.on('select', () => {
    S.queued = null;
  });
  // 用户重新开始播放这个媒体：之前那次播完不再算重复（短文件刚播完又被点开，0.8 秒内播完的也要接续）。
  const fresh = (p) => {
    if (lastFinish?.p === p) lastFinish = null;
  };
  Object.assign(S, { candidates, finished, claim, claimNow, fresh });
}
