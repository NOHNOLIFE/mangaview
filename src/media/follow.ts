// 切曲目时当原曲目在眼前且正文未在滚动时跟随定位，并协调播放器模式/全屏退出定位。
import type { Ctx } from '../types/ctx.ts';
import type { MediaFileRef, MediaState } from './types.ts';
import { extend } from '../core/lang.ts';
import { point, pageList } from '../core/model.ts';

extend({
  locateFile: ['Locate', '定位', '場所へ移動', '위치로 이동'],
});
const SCROLLING = 150;

export function install(ctx: Ctx, S: MediaState): void {
  const { t, main } = ctx;
  const Q = () => ctx.media.queue;
  const viewOf = (): Ctx['view'] => ctx.view;
  const refs: Array<WeakRef<HTMLElement>> = [],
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

  // 仅按页累计高度判断，不读 DOM 布局。
  function front(tr: MediaFileRef): boolean {
    const book = ctx.current,
      view = viewOf();
    if (!book || tr.book !== book) return false;
    const i = pageList(book).indexOf(tr.page);
    if (i < 0 || ctx.fold.hidden(i)) return false;
    if (ctx.media.focus()?.i === i) return true;
    const starts = view.panes?.[0]?.starts ?? [];
    if (view.single || starts.length !== book.pages.length + 1) return false;
    const y = point(starts, { i, f: 0.5 }),
      top = view.top;
    return y >= top && y <= top + main.clientHeight;
  }
  const blocked = (): boolean => ctx.deck.on || !!S.full || ctx.transport.running;
  S.trail = (old) => {
    const p = S.track;
    if (!p || !old || p === old || blocked() || !front(old) || ctx.motion.calm('locate') < SCROLLING) return;
    Q().locate();
  };
  S.inFront = front;
  S.leftFull = (first) => {
    const p = S.track;
    if (!first || !p || p === first) return false;
    Q().locate();
    return true;
  };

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
      held = null; // 主动定位优先，退出播放器模式时不再另行定位
      ctx.deck.exit();
    }
    Q().locate(item);
  }
  ctx.media.follow = { locate, bind };
}
