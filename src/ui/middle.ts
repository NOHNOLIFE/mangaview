// 中键：视频、音频上按中键进入播放器模式并播放它（经 ctx.deck.play，见 media/deck.ts 文件开头的「中键」），不触发浏览器的中键自动滚动；其他地方照旧。
// 阅读区、缩略图栏与全屏缩略图（reader/）共用。
import { pageKind } from '../core/model.ts';
import type { Book, Page } from '../types/model.ts';

export interface MediaTarget {
  book: Book;
  page: Page;
}
export interface MiddleCtx {
  deck: { play(target: MediaTarget): unknown };
}

// 在容器 box 上委托，resolve(目标元素) → {book, page}（不是可接手的元素为 null）。只接视频、音频。
export function middle<T extends MediaTarget = MediaTarget>(
  box: HTMLElement,
  resolve: (target: Element) => T | null | undefined,
  ctx: MiddleCtx,
): void {
  const file = (e: MouseEvent): T | null => {
    if (e.button !== 1 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return null;
    const f = e.target instanceof Element ? (resolve(e.target) ?? null) : null;
    if (!f?.page) return null;
    const kind = pageKind(f.page);
    return kind === 'video' || kind === 'audio' ? f : null;
  };
  box.addEventListener('mousedown', (e) => {
    if (file(e)) e.preventDefault(); // 不触发中键自动滚动
  });
  box.addEventListener('auxclick', (e) => {
    const f = file(e);
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    ctx.deck.play(f);
  });
}
