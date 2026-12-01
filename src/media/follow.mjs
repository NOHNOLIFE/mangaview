// 跟随（ctx.media.follow）：播放列表换曲目（播完接续、上一个 / 下一个、合并进度条跨到另一个文件、移除当前项后的切换）时，原曲目正在眼前、
// 正文已经停稳，正文就滑到新曲目所在的页并居中、落焦（必要时切书）；否则不动。没有开关、没有偏好，只定位、不改变播放状态与当前曲目。
// - 在眼前（front）：原曲目在当前书、没有被折叠，并且是阅读焦点（含正滑向它的途中，readfocus.mjs）或中线在视窗内。
// - 停稳（CALM）：除定位自己的滑动之外，正文的位置已有 CALM 毫秒没动过（用户的滚动、W / S、翻屏、书签跳转都算动，ctx.motion.calm）；
//   刚动过的等到停稳满 CALM 再跟（pending），这期间又动了、那一页不在眼前了就不跟。门槛只看正文动没动，与曲目播了多久无关：
//   很短的曲目（合并进度条里的短片段、快播完的文件、很短的时间范围）照样跟；连续切换时上一次跟随的滑动不算动，一路跟着。
//   最后一次挪动之后用户对着原曲目明确操作过（S.touch：点它播放 / 暂停、文件栏的播放键、空格，driver.mjs press；上一个 / 下一个，
//   queue.mjs step；拖动或点击进度条，seekbar.mjs、merge.mjs seek）就不用等——人就在这儿。
// - 不跟随：自动滚动运行中（它自己带着走）。视频全屏期间画面由 fullscreen.mjs 换成新曲目，正文不另外滑；进入全屏时它在眼前、期间换过曲目的，
//   退出时正文落到当前曲目（S.leftFull），否则回到进入前的位置。直接开始播放的（点击画面、文件栏的播放键、空格、自动播放、
//   W / S、自动滚动）不经这里：它们不滚动、不跳转。
// - 播放器模式（ctx.deck.on）里正文被盖住，换曲目不动正文（不为此读盘）；进入时当前曲目在眼前的，退出时（'media', 'deck'）当前曲目已换成别的
//   就定位到它，否则回到进入前的位置。
// - 定位 locate(项?)（默认当前曲目）：文件名按钮与播放列表项的「定位」共用——在播放器模式里先退出，再把正文定位到它（ctx.media.queue.locate，不另写一套）。
// - 文件名按钮（ui/names.mjs locateName）经 bind(按钮) 登记提示（「定位」加完整路径），换语言时重画；登记只持弱引用，按钮随宿主回收。
// 接口：ctx.media.follow = {locate(项?), bind(按钮)}；S.trail(原曲目)：queue.mjs 的 playAt 换了曲目之后调用；S.touch(播放器)：用户对着它明确操作；S.inFront(曲目)、S.leftFull(进入全屏时在眼前的视频)：fullscreen.mjs 用。
import { extend } from '../core/lang.mjs';
import { point } from '../core/model.mjs';

extend({
  locateFile: ['Locate', '定位', '場所へ移動', '위치로 이동'],
});
const CALM = 1000; // 正文停稳这么久，换曲目才跟过去

export function install(ctx, S) {
  const { t, main } = ctx;
  const Q = () => ctx.media.queue;
  // ---- 文件名按钮的提示
  const refs = [], // 登记的按钮（弱引用）
    seen = new WeakSet();
  function paint(b) {
    b.title = b.dataset.path ? t('locateFile') + '\n' + b.dataset.path : t('locateFile');
  }
  function bind(b) {
    if (!seen.has(b)) {
      seen.add(b);
      refs.push(new WeakRef(b));
    }
    paint(b);
  }
  ctx.on('lang', () => {
    for (let i = refs.length - 1; i >= 0; i--) {
      const b = refs[i].deref();
      if (b) paint(b);
      else refs.splice(i, 1);
    }
  });

  // ---- 在眼前：tr 为 {book, page}（播放器也可以）。只按页的累计高度算，不读页节点。
  function front(tr) {
    const book = ctx.current,
      view = ctx.view;
    if (!book || tr.book !== book) return false;
    const i = book.pages.indexOf(tr.page);
    if (i < 0 || ctx.fold.hidden(i)) return false;
    if (ctx.media.focus()?.i === i) return true;
    const starts = view.panes?.[0]?.starts ?? [];
    if (view.single || starts.length !== book.pages.length + 1) return false;
    const y = point(starts, { i, f: 0.5 }),
      top = view.top;
    return y >= top && y <= top + main.clientHeight;
  }
  // 用户对着播放器 p 明确操作的时刻（见文件开头的「停稳」）。
  let touched = null;
  S.touch = (p) => {
    touched = { p, at: performance.now() };
  };
  const blocked = () => ctx.deck.on || S.full || ctx.transport.running;
  // 等正文停稳再跟：{book, page（当时在眼前的原曲目）, timer}。
  let pending = null;
  function drop() {
    const w = pending;
    pending = null;
    if (w) clearTimeout(w.timer);
    return w;
  }
  // 播放列表换了曲目（queue.mjs playAt）：old 是原曲目。还在等停稳的，以当时在眼前的那一页为准。
  S.trail = (old) => {
    const p = S.track,
      from = drop() ?? old;
    if (!p || !from || p === old || blocked() || !front(from)) return;
    const now = performance.now(),
      rest = ctx.motion.calm('locate', now),
      wait = touched?.p === old && now - touched.at <= rest ? 0 : CALM - rest;
    if (wait <= 0) return Q().locate();
    pending = { book: from.book, page: from.page, timer: setTimeout(due, wait + 20) };
  };
  // 停稳了：这期间正文没再动、那一页还在眼前，就跟到现在的曲目。
  function due() {
    const w = drop(),
      p = S.track;
    if (!w || !p || blocked() || !front(w) || ctx.motion.calm('locate') < CALM) return;
    Q().locate();
  }
  // 在眼前（fullscreen.mjs 进入全屏前问）；退出视频全屏（fullscreen.mjs leaveFull）：first 是进入时在眼前的那个视频（不在眼前为 null），
  // 期间换过曲目就定位到当前曲目并返回 true，否则返回 false（由它回到进入前的位置）。
  S.inFront = front;
  S.leftFull = (first) => {
    const p = S.track;
    if (!first || !p || p === first) return false;
    Q().locate();
    return true;
  };

  // ---- 播放器模式：held 是进入时在眼前的当前曲目 {book, page}（不在眼前、没有曲目为 null）。
  let held = null;
  ctx.on('media', (key) => {
    if (key !== 'deck') return;
    const p = S.track;
    if (ctx.deck.on) {
      const w = drop(); // 还在等停稳的：当时那一页在眼前，也算
      held = p && (front(p) || (w && front(w))) ? { book: p.book, page: p.page } : null;
      return;
    }
    const from = held;
    held = null;
    if (from && p && (p.book !== from.book || p.page !== from.page)) Q().locate();
  });

  function locate(item) {
    if (ctx.deck.on) {
      held = null; // 这次定位说了算，退出时不再另行定位
      ctx.deck.exit();
    }
    Q().locate(item);
  }
  ctx.media.follow = { locate, bind };
}
