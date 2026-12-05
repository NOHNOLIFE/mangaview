// 正文与缩略图栏交互：点击翻屏、触屏开关栏、首尾切换及中键进播放器。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Page } from '../types/model.ts';
import type { MotionApi } from './types.ts';
import { main, nav, showing } from '../ui/dom.ts';
import { stop, tap } from '../ui/dragscroll.ts';
import { step, view } from './session.ts';
import { bar, showBar } from './toolbar.ts';
import { flip } from './single.ts';
import { motion } from './motion.ts';
import { middle } from '../ui/middle.ts';

const mainEl = main as HTMLElement,
  navEl = nav as HTMLElement,
  barEl = bar as HTMLElement;

let ctx: Ctx, M: MotionApi;
// 正在滑向的翻屏目标（连续翻屏时从此累计，保留既有滑行衔接）。
export const turnTarget = (): number | null => (M?.owner === 'turn' ? M.goal : null);
export function turnTo(y: number): void {
  M.to(y, { far: false, owner: 'turn' });
}
// 留 64px 重叠便于阅读衔接。
export const screenSpan = (): number => Math.max(1, mainEl.clientHeight - 64);
export function screenStep(d: number): void {
  if (view.single) return void flip(d);
  turnTo((turnTarget() ?? view.top) + d * screenSpan());
}
export const atStart = (): boolean => view.top < 1,
  atEnd = (): boolean => view.height - view.top - mainEl.clientHeight <= 1;
export function toStart(): void {
  stop();
  if (atStart()) step(-1);
  else M.to(0, { owner: 'edge' });
}
export function toEnd(): void {
  stop();
  if (atEnd()) step(1);
  else M.to(view.height, { owner: 'edge' });
}
export function install(c: Ctx): void {
  ctx = c;
  M = ctx.motion = motion(ctx);
  view.go = (pos, i) => M.to(pos, { focus: i, owner: 'thumb' });
  tap(mainEl, (e: MouseEvent, down: PointerEvent) => {
    const r = mainEl.getBoundingClientRect();
    if (down.pointerType !== 'mouse' && e.clientY - r.top <= 40) {
      showBar(!showing(barEl));
      return;
    }
    if (ctx.media.tap(down.target)) return;
    screenStep(e.clientX - r.left < mainEl.clientWidth / 2 ? -1 : 1);
  });
  tap(navEl, (e: MouseEvent) => view.fromPreview(e.clientY - navEl.getBoundingClientRect().top));
  const fileAt = (el: Element): { book: Book; page: Page } | null => {
    const name = el.closest<HTMLElement>('.page[data-name]')?.dataset.name,
      book = view.book;
    const page = name != null && book ? book.pages.find((p) => p.name === name) : null;
    return book && page ? { book, page } : null;
  };
  for (const box of [mainEl, navEl]) middle(box, fileAt, ctx);
}
