// 阅读焦点（规则见 core/selection.ts focusAt）：ctx.media.focus / land。当前书里「眼前的」一页，没有书时为空。
// - 阅读焦点（规则见 core/selection.ts focusAt）：当前书里的一页，没有书时为空。落焦动作调用 land(i)（ctx.media.land，调用前已滚到位）
//   记下这一页与当时的滚动位置；视窗没有再动（正文重排的校正不算动，view.ts correctedTop）就保持，否则是视窗中线所在的页（centerIndex，
//   单文件模式下是显示的那一页）；不落在被折叠的页上（视窗中线在折叠行上时取该行之后最近的未折叠页，没有则取之前的，
//   规则同在 focusAt，按 view.folded 的段二分查找），文件栏、空格因此不作用到被折叠的文件。focusFile() / ctx.media.focus() → {book, page, i, kind, player}（媒体页带上它的播放器）或 null。
//   不随鼠标悬停改变。滚动、重画、切书后每帧至多核对一次（focusSoon），只按页的累计高度二分查找，不遍历页、不读布局；
//   变化时派发 ctx.emit('media', 'focus')，并让当前文件随之更新（S.mark）。
//   显示：焦点是视频、音频时它的页节点带 .mv-focus（未选中时大播放键是强调色，视频恢复到普通的压暗程度，shell.css；
//   当前曲目不显示）；页节点回收、停放（unhost / host）时不带走，由下一次核对标到新节点上。
import type { Book, Page } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaState, ReadFocus, ReaderViewLike } from './types.ts';
import { pageKind, isAv, at } from '../core/model.ts';
import { focusAt } from '../core/selection.ts';
import type { FocusLand, FoldState } from '../core/selection.ts';

interface LandedFocus extends FocusLand {
  book: Book;
  page: Page;
}

export function install(ctx: Ctx, S: MediaState): void {
  const { main } = ctx;
  const viewOf = (): ReaderViewLike => ctx.view as unknown as ReaderViewLike;
  // 视窗中心所在的页（单文件模式下是显示的那一页），没有时为 -1。
  function centerIndex(): number {
    const book = ctx.current,
      view = viewOf();
    if (!book?.pages.length) return -1;
    if (view.single) {
      const a = view.anchor();
      return a ? book.pages.findIndex((pg) => pg.name === a.name) : -1;
    }
    const s = view.panes?.[0]?.starts ?? [];
    return s.length === book.pages.length + 1 ? at(s, view.top + main.clientHeight / 2).i : -1;
  }
  // ---- 阅读焦点
  // landed：最近一次落焦 {book, page, i, top, fix}（见文件开头），视窗动过、切书、页序变了即作废。
  let landed: LandedFocus | null = null;
  // 当前的折叠（视窗中线在折叠行上、落焦的页被折叠时阅读焦点取哪一页，core/selection.ts focusAt）；没有折叠为 null。
  const folds = (book: Book): FoldState | null => {
    const f = viewOf().folded;
    return f ? { runs: f.runs, n: book.pages.length } : null;
  };
  function focusIndex(): number {
    const book = ctx.current;
    if (!book?.pages.length) return -1;
    if (landed && landed.book === book && book.pages[landed.i] === landed.page) {
      const view = viewOf(),
        r = focusAt(landed, { top: view.top, fixed: view.correctedTop, now: performance.now() }, -1, folds(book));
      if (r.land) {
        landed = r.land;
        return r.i;
      }
    }
    landed = null;
    return focusAt(null, {}, centerIndex(), folds(book)).i;
  }
  // 落焦：当前书第 i 页（调用前已滚到位）。正要滑过去的先落焦：land(i, to)，to 是滑到位时的滚动位置（书坐标），
  // 滑动期间（至多 LAND_SLIDE 毫秒）焦点就在它上面；到位后再调用 land(i)，被打断则 land(-1) 取消落焦（焦点回到视窗中线所在的页）。
  const LAND_SLIDE = 1500;
  function land(i: number, to: number | null = null): void {
    const book = ctx.current,
      page = book?.pages[i],
      view = viewOf();
    if (!book || !page) {
      if (!landed) return;
      landed = null;
    } else if (to == null) landed = { book, page, i, top: view.top, fix: view.correctedTop };
    else landed = { book, page, i, top: to, fix: view.correctedTop, until: performance.now() + LAND_SLIDE };
    markFocus();
  }
  // 阅读焦点所在的页 {book, page, i, kind, player}（媒体页带上它的播放器）；没有为 null。
  function focusFile(): ReadFocus | null {
    const book = ctx.current,
      i = focusIndex();
    if (!book || i < 0) return null;
    const page = book.pages[i],
      kind = pageKind(page),
      player = isAv(kind) ? S.find(book, page) : null;
    return { book, page, i, kind, player };
  }
  // 显示：焦点所在的媒体页节点带 .mv-focus；焦点变了派发 'focus'，当前文件随之更新。每帧至多一次（focusSoon）。
  let marked: HTMLElement | null = null,
    seen: { book: Book | null; i: number } = { book: null, i: -1 },
    focusFrame = 0;
  function markFocus(): void {
    if (focusFrame) cancelAnimationFrame(focusFrame);
    focusFrame = 0;
    const book = ctx.current,
      i = focusIndex(),
      page = book && i >= 0 ? book.pages[i] : null,
      kind = page && pageKind(page),
      node = (isAv(kind) && viewOf().panes?.[0]?.slots?.get(i)) || null;
    if (node !== marked) {
      marked?.classList.remove('mv-focus');
      marked = node;
      node?.classList.add('mv-focus');
    }
    if (seen.book === (book ?? null) && seen.i === i) return;
    seen = { book: book ?? null, i };
    S.mark();
    ctx.emit('media', 'focus');
  }
  const focusSoon = () => {
    if (!focusFrame) focusFrame = requestAnimationFrame(markFocus);
  };
  main.addEventListener('scroll', focusSoon, { passive: true });
  ctx.on('select', focusSoon);
  Object.assign(S, { focusFile, land, focusSoon });
}
