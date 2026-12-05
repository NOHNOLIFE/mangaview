// 阅读焦点追踪（ctx.media.focus / land）：仅按页累计高度二分查找，不读 DOM 布局。
import type { Book, Page } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaState, ReadFocus } from './types.ts';
import { pageKind, isAv, at } from '../core/model.ts';
import { focusAt } from '../core/selection.ts';
import type { FocusLand, FoldState } from '../core/selection.ts';

interface LandedFocus extends FocusLand {
  book: Book;
  page: Page;
}

export function install(ctx: Ctx, S: MediaState): void {
  const { main } = ctx;
  const viewOf = (): Ctx['view'] => ctx.view;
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
  let landed: LandedFocus | null = null;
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
  // 滑动期间至多在 LAND_SLIDE ms 内保持目标页为焦点；被打断传 land(-1) 取消落焦。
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
  function focusFile(): ReadFocus | null {
    const book = ctx.current,
      i = focusIndex();
    if (!book || i < 0) return null;
    const page = book.pages[i],
      kind = pageKind(page),
      player = isAv(kind) ? S.find(book, page) : null;
    return { book, page, i, kind, player };
  }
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
