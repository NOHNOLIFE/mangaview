// @ts-nocheck
// 当前曲目（选中媒体，规则见 core/selection.ts）与当前文件、书签作用的对象。画面的显示位置与后台播放的停放在 stage.ts，阅读焦点在 readfocus.ts。
// - 当前曲目 S.track：带 .selected 类（不压暗、没有大播放键，shell.css）。select(播放器, 原因, {stay, page}) 换成别的，release(播放器) 被释放或打不开、
//   stop() 结束后台播放（播放列表没有可接续的项时，queue.ts）时取消；离开视窗、切书都不取消（由自动播放开始、用户尚未接手的除外，见 autoplay.ts）。变化时派发 ctx.emit('media', 'track')。
//   换成别的之前，原曲目是视频时把它当前的画面存为该文件的小图（ctx.frames.keep，不读文件）。
// - 当前文件（target，规则见 core/selection.ts fileTarget：有当前曲目时就是它——播放或暂停、在不在视窗里、在不在本书都一样；
//   没有当前曲目时是阅读焦点所在的页，含图片）：文件栏、长按 A / D 作用的对象，{book, page, i, kind, player}；
//   current 是其中的媒体播放器（播不了的、图片为 null）。书签作用的对象（here：当前曲目在本书且中线在视窗内时是它，
//   否则阅读焦点所在的页的播放器）：书签快捷键、右键书签面板。
// - 自动滚动开始时先播哪个、空格作用于哪个（pick：阅读焦点是能播放的视频、音频时是它的播放器，否则为 null）。
import { selectAfter, fileTarget, markTarget } from '../core/selection.ts';

export function install(ctx, S) {
  const { main } = ctx;
  // stay：保持原来的显示位置；page：在页内显示（全屏）。其余登记着容器（播放器模式）就在容器里（见 stage.ts）。
  function setTrack(p, stay = false, page = false) {
    const old = S.track;
    p ??= null;
    if (p === old) return;
    old?.node.classList.remove('selected');
    if (old) ctx.frames.keep(old);
    S.track = p;
    p?.node.classList.add('selected');
    const wasOut = S.stage.where() === 'out';
    if (!stay) S.chooseStage(p, page);
    S.follow(old, p); // 视频全屏跟随当前曲目（shell.ts）
    if (old) {
      S.seat(old);
      if (!S.hosted(old)) S.dispose(old);
      else if (!old.visible && (old.state === 'loading' || old.state === 'ready')) S.unload(old);
    }
    if (p) S.seat(p);
    S.markNow(); // 当前文件随之变化：立即派发，总控栏、文件栏与 .selected 同步
    ctx.emit('media', 'track');
    if (wasOut || S.stage.where() === 'out') S.stageChanged();
  }
  const select = (p, type = 'press', { stay = false, page = false } = {}) =>
    setTrack(selectAfter(S.track, { type, player: p }), stay, page);
  const release = (p) => setTrack(selectAfter(S.track, { type: 'gone', player: p }), true);
  const after = (e) =>
    setTrack(selectAfter(S.track, { auto: S.track?.by === 'auto' || S.track?.by === 'walk', ...e }), true); // 'walk'：W / S 开始的，同自动播放
  // 书坐标（正文超长时窗口化，DOM 位置加上窗口起点 base，见 reader/view.ts）。
  const middle = (p) => ctx.view.base + p.node.offsetTop + p.node.offsetHeight / 2;
  // 中线在视窗内：只算正文里、当前书的播放器。
  const inView = (p) => {
    if (!S.hosted(p) || p.book !== ctx.current) return false;
    const y = middle(p),
      top = ctx.view.top;
    return y >= top && y <= top + main.clientHeight;
  };
  // 当前文件（core/selection.ts fileTarget）：有当前曲目时是它（任何书里、播放或暂停），否则阅读焦点所在的页。
  function target() {
    const tr = S.track,
      own = tr && { book: tr.book, page: tr.page, i: tr.book.pages.indexOf(tr.page), kind: tr.kind, player: tr };
    return fileTarget(own, own || !ctx.current ? null : S.focusFile());
  }
  const usable = (p) => (p && p.state !== 'failed' ? p : null);
  const current = () => usable(target()?.player);
  // 书签作用的媒体播放器：当前曲目在本书且中线在视窗内时是它，否则阅读焦点所在的页的（图片、播不了的为 null）。
  function here() {
    const tr = S.track,
      own = !!tr && tr.book === ctx.current && inView(tr);
    return usable(markTarget(tr, { inBook: own, inView: own }, own || !ctx.current ? null : S.focusFile()?.player));
  }
  // 阅读焦点是能播放的视频、音频时为它的播放器，否则为 null。
  const pick = () => {
    const f = ctx.current ? S.focusFile() : null;
    return f?.player && f.player.state !== 'failed' && S.playable(f.page) ? f.player : null;
  };
  Object.assign(S, {
    select,
    release,
    after,
    stop: () => setTrack(null, true), // 结束后台播放：外部容器的登记与显示位置不变
    inView,
    target,
    current,
    here,
    pick,
  });
}
