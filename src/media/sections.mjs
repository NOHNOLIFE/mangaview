// 只播区段（音视频一侧）：开关状态 S.only（即 ctx.transport.sectionsMedia「音视频区段」，偏好由 reader/transport.mjs 登记、跨窗口同步）、
// 一个媒体内只播放它的区段、全书各媒体的区段（sectionMap）。图片区段（sectionsImage）只管图片（折叠，reader/fold.mjs），不影响这里；
// 「整个处在图片区段之内的媒体整段播放」的规则已取消。
// 本窗口打开某个开关而本书没有那一类区段时提示「本书没有书签区段」（两个开关共用这条文案）。
// 区段规则在 playlist.mjs（sectionStart / sectionStep），区段来自 bookmarks.mjs（ctx.marks.ranges / mediaRanges）。
// 区段内的进度条（core/fold.mjs）：开着音视频区段且该媒体有自己的区段时，进度条只显示区段的并集（secOf 给出这些区段，没有为空数组），
// 定位（点击、拖动、快进 / 快退、跳字幕、书签）落在区段之外时取到区段内（secAim）。
import { extend } from '../core/lang.mjs';
import { sectionStep, sectionStart, EPS } from '../core/playlist.mjs';
import { imageSpans } from '../core/engine.mjs';
import { union } from '../core/sections.mjs';
import { secSnap } from '../core/fold.mjs';

extend({
  mvSections: ['Play bookmark sections only', '只播放书签区段', 'しおり区間だけ再生', '책갈피 구간만 재생'],
  mvNoSections: [
    'This book has no bookmark sections',
    '本书没有书签区段',
    'この本にはしおり区間がありません',
    '이 책에는 책갈피 구간이 없습니다',
  ],
});
export function install(ctx, S) {
  const { t } = ctx,
    { times } = S;
  const selfSeek = (...a) => S.selfSeek(...a),
    remember = (...a) => S.remember(...a),
    render = (...a) => S.render(...a),
    finished = (...a) => S.finished(...a),
    refreshAll = (...a) => S.refreshAll(...a);
  S.only = !!ctx.transport?.sectionsMedia;
  // 本窗口打开开关而本书没有那一类区段时提示（别的窗口同步过来的不提示）。
  ctx.on('transport', (key, local) => {
    const tr = ctx.transport,
      book = ctx.current;
    if (key === 'sectionsImage') {
      if (local && tr.sectionsImage && book && ctx.marks && !imageSpans(ctx.marks.list(book)).length)
        ctx.notice(null, t('mvNoSections'));
      return;
    }
    if (key !== 'sectionsMedia') return;
    S.only = tr.sectionsMedia;
    refreshAll();
    intoSections();
    if (local && S.only && book && !sectionMap(book)) ctx.notice(null, t('mvNoSections'));
  });
  // 开启音视频区段、区段书签变化（本窗口或别的窗口）时：当前曲目有自己的区段而当前时间在区段之外（播放中或暂停），
  // 定位到当前时间之后最近的区段起点，后面没有则回到第一个区段（sectionStart）；不算播完、不触发接续。
  function intoSections() {
    const p = S.track;
    if (!p || !S.only || p.state === 'failed') return;
    p.ranges = null;
    const rs = rangesOf(p),
      now = S.api.time(p) ?? 0;
    if (!rs.length || rs.some((r) => r.a <= now && now < r.b - EPS)) return;
    const s = sectionStart(rs, now);
    p.sec = rs.findIndex((r) => r.a === s);
    if (p.state === 'ready') selfSeek(p, s);
    else {
      p.time = s;
      times.set(p.page, s);
      S.progress(p, s);
    }
  }
  const touched = (book) => book === S.track?.book && intoSections();
  ctx.on('marks', touched);
  ctx.on('synced', (book, keys) => keys?.includes?.('bookmarks') && touched(book));
  // 新成为当前曲目的媒体（'track'）：开着音视频区段且有自己的区段时从第一个区段的起点开始播放，不读播放位置记忆（player.mjs start 经 secFresh 取一次）；
  // 暂停后继续播放同一个当前曲目从原处接着。
  let fresh = null;
  ctx.on('media', (k) => {
    if (k === 'track') fresh = S.track;
  });
  S.secFresh = (p) => {
    const f = fresh === p;
    if (f) fresh = null;
    return f;
  };
  // 当前曲目所在的页被折叠（'fold'，reader/fold.mjs）：后台播放的（by 'user'）照常播放（与滚出视窗相同，页节点回收时它停放）；
  // 其余（自动滚动、W / S、自动播放开始的）暂停并取消。
  ctx.on('fold', () => {
    const p = S.track;
    if (!p || p.by === 'user' || p.book !== ctx.current || !ctx.fold?.hidden(p.book.pages.indexOf(p.page))) return;
    if (p.state === 'ready' && !p.el.paused) p.el.pause();
    p.wantPlay = false;
    S.release(p);
  });
  // ---- 只播放书签区段：一个媒体内只播放它的区段（ctx.marks.ranges，秒）的并集（嵌套、交叉的合并成一段，不重复播放），
  // 区段末尾跳到下一个区段，最后一个播完视为该媒体播完。
  const rangesOf = (p) => (p.ranges ??= union(ctx.marks?.ranges?.(p.book, p.page) ?? []));
  function sectionTick(p) {
    if (p.el.paused || p.el.seeking || p.state !== 'ready') return;
    const rs = rangesOf(p);
    if (!rs.length) {
      p.sec = null;
      return;
    }
    const r = sectionStep(rs, p.el.currentTime, p.sec ?? null);
    p.sec = r.k;
    if (r.seek != null) selfSeek(p, r.seek);
    else if (r.done) {
      p.done = true;
      p.time = 0;
      times.delete(p.page);
      p.el.pause();
      remember(p, 0);
      render(p);
      finished(p);
    }
  }
  // 音视频区段开着时全书各媒体的区段（页名 → 区段的 Map）；另带一个空的 covered 集合（兼容现有调用，整段播放的规则已取消）。
  // 开关关闭或本书没有任何媒体区段时为 null。
  const sectionMap = (book) => {
    if (!S.only || !ctx.marks) return null;
    const m = ctx.marks.mediaRanges?.(book) ?? new Map();
    if (![...m.values()].some((r) => r.length)) return null;
    m.covered = new Set();
    return m;
  };
  // 进度条按区段折叠时用的区段（shell.mjs paintBar、makeBar；p 可以只是 {book, page}）：不折叠时为空数组。
  const secOf = (p) => (S.only && p?.book && p.page ? rangesOf(p) : []);
  // 从 from 定位到 to：折叠时返回 {t: 区段内的目标（core/fold.mjs secSnap）, k: 它所在的区段序号}，不折叠时为 null。
  // 调用方写入时间前把 p.sec 设为 k、标为自己的定位（selfSeek），落在区段末尾时 sectionTick 照常接到下一段或播完。
  function secAim(p, from, to) {
    const rs = secOf(p);
    if (!rs.length) return null;
    const t = secSnap(rs, from, to),
      k = rs.findIndex((r) => r.a <= t && t <= r.b);
    return { t, k: k < 0 ? null : k };
  }
  Object.assign(S, { rangesOf, sectionTick, sectionMap, secOf, secAim });
}
