// 跟随（ctx.media.follow）：播放列表换曲目（播完接续、上一个 / 下一个、合并进度条跨到另一个文件、移除当前项后的切换）时，原曲目正在眼前、
// 正文没有在滚动，正文就滑到新曲目所在的页并居中、落焦（必要时切书）；否则不动。没有开关、没有偏好，只定位、不改变播放状态与当前曲目。
// - 在眼前（front）：原曲目在当前书、没有被折叠，并且是阅读焦点（含正滑向它的途中，readfocus.ts）或中线在视窗内。
// - 没有在滚动（SCROLLING）：除定位自己的滑动之外，正文的位置在最近 SCROLLING 毫秒内没动过（用户的滚动、W / S、翻屏、书签跳转都算，ctx.motion.calm）；
//   只在换曲目的那一刻判断，正在滚动就不跟、不等待、不补跟。与曲目播了多久、用户刚才是否操作过它无关；连续切换时上一次跟随的滑动不算动，一路跟着。
// - 不跟随：自动滚动运行中（它自己带着走）。视频全屏期间画面由 fullscreen.ts 换成新曲目，正文不另外滑；进入全屏时它在眼前、期间换过曲目的，
//   退出时正文落到当前曲目（S.leftFull），否则回到进入前的位置。直接开始播放的（点击画面、文件栏的播放键、空格、自动播放、
//   W / S、自动滚动）不经这里：它们不滚动、不跳转。
// - 播放器模式（ctx.deck.on）里正文被盖住，换曲目不动正文（不为此读盘）；进入时当前曲目在眼前的，退出时（'media', 'deck'）当前曲目已换成别的
//   就定位到它，否则回到进入前的位置。
// - 定位 locate(项?)（默认当前曲目）：文件名按钮与播放列表项的「定位」共用——在播放器模式里先退出，再把正文定位到它（ctx.media.queue.locate，不另写一套）。
// - 文件名按钮（ui/names.ts locateName）经 bind(按钮) 登记提示（「定位」加完整路径），换语言时重画；登记只持弱引用，按钮随宿主回收。
// 接口：ctx.media.follow = {locate(项?), bind(按钮)}；S.trail(原曲目)：queue.ts 的 playAt 换了曲目之后调用；S.inFront(曲目)、S.leftFull(进入全屏时在眼前的视频)：fullscreen.ts 用。
import type { Ctx } from '../types/ctx.ts';
import type { Page } from '../types/model.ts';
import type { MediaFileRef, MediaState, ReaderViewLike } from './types.ts';
import { extend } from '../core/lang.ts';
import { point } from '../core/model.ts';

extend({
  locateFile: ['Locate', '定位', '場所へ移動', '위치로 이동'],
});
const SCROLLING = 150; // 正文的位置在这么多毫秒内动过，就算正在滚动

export function install(ctx: Ctx, S: MediaState): void {
  const { t, main } = ctx;
  const Q = () => ctx.media.queue;
  const viewOf = (): ReaderViewLike => ctx.view as unknown as ReaderViewLike;
  // ---- 文件名按钮的提示
  const refs: Array<WeakRef<HTMLElement>> = [], // 登记的按钮（弱引用）
    seen = new WeakSet<HTMLElement>();
  function paint(b: HTMLElement): void {
    b.title = b.dataset.path ? t('locateFile') + '\n' + b.dataset.path : t('locateFile');
  }
  function bind(b: HTMLElement): void {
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
  function front(tr: MediaFileRef): boolean {
    const book = ctx.current,
      view = viewOf();
    if (!book || tr.book !== book) return false;
    const i = (book.pages as Page[]).indexOf(tr.page);
    if (i < 0 || ctx.fold.hidden(i)) return false;
    if (ctx.media.focus()?.i === i) return true;
    const starts = view.panes?.[0]?.starts ?? [];
    if (view.single || starts.length !== book.pages.length + 1) return false;
    const y = point(starts, { i, f: 0.5 }),
      top = view.top;
    return y >= top && y <= top + main.clientHeight;
  }
  const blocked = (): boolean => ctx.deck.on || !!S.full || ctx.transport.running;
  // 播放列表换了曲目（queue.ts playAt）：old 是原曲目。
  S.trail = (old) => {
    const p = S.track;
    if (!p || !old || p === old || blocked() || !front(old) || ctx.motion.calm('locate') < SCROLLING) return;
    Q().locate();
  };
  // 在眼前（fullscreen.ts 进入全屏前问）；退出视频全屏（fullscreen.ts leaveFull）：first 是进入时在眼前的那个视频（不在眼前为 null），
  // 期间换过曲目就定位到当前曲目并返回 true，否则返回 false（由它回到进入前的位置）。
  S.inFront = front;
  S.leftFull = (first) => {
    const p = S.track;
    if (!first || !p || p === first) return false;
    Q().locate();
    return true;
  };

  // ---- 播放器模式：held 是进入时在眼前的当前曲目 {book, page}（不在眼前、没有曲目为 null）。
  let held: MediaFileRef | null = null;
  ctx.on('media', (key) => {
    if (key !== 'deck') return;
    const p = S.track;
    if (ctx.deck.on) {
      held = p && front(p) ? { book: p.book, page: p.page } : null;
      return;
    }
    const from = held;
    held = null;
    if (from && p && (p.book !== from.book || p.page !== from.page)) Q().locate();
  });

  function locate(item?: MediaFileRef | null): void {
    if (ctx.deck.on) {
      held = null; // 这次定位说了算，退出时不再另行定位
      ctx.deck.exit();
    }
    Q().locate(item);
  }
  ctx.media.follow = { locate, bind };
}
