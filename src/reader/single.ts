// 单文件模式（ctx.transport.single）：禁用 CSS scroll-snap（会拉回逐帧 scrollTop 且受限于虚拟化槽），改用脚本限流翻页与停后吸附。
import type { Ctx } from '../types/ctx.ts';
import { main } from '../ui/dom.ts';
import { stop, pressing } from '../ui/dragscroll.ts';
import { view } from './session.ts';

const mainEl = main as HTMLElement;

// SETTLE 停滚吸附延迟；GAP 连翻限流；QUIET 触控板同次滑动判定间隔；NOTCH 滚轮单格像素阈值。
const SETTLE = 160,
  GAP = 280,
  QUIET = 160,
  NOTCH = 50;
let lastFlip = -Infinity;

const starts = (): number[] | null => {
  const s = view.panes[0].starts,
    n = view.book?.pages.length || 0;
  return n && s.length === n + 1 ? s : null;
};
export function index(): number {
  return view.single ? (view.position()?.i ?? -1) : -1;
}
export function go(i: number): boolean {
  const s = starts();
  if (!view.single || !s) return false;
  i = Math.max(0, Math.min(s.length - 2, Math.round(i)));
  const top = view.top;
  view.jump({ i });
  return Math.abs(view.top - top) >= 1;
}
export function flip(d: number, repeat = false): boolean {
  const now = performance.now();
  if (repeat && now - lastFlip < GAP) return false;
  lastFlip = now;
  const i = index();
  return i >= 0 && go(i + Math.sign(d));
}

export function install(ctx: Ctx): void {
  // 仅在单文件模式下挂载非被动 wheel 监听，避免长条模式下滚轮阻塞在主线程。
  let lastWheel = -Infinity,
    turned = -Infinity,
    acc = 0,
    armed = true,
    wheeling = false;
  const apply = (): void => {
    view.setSingle(ctx.transport.single);
    if (view.single === wheeling) return;
    wheeling = view.single;
    if (wheeling) mainEl.addEventListener('wheel', wheel, { passive: false });
    else mainEl.removeEventListener('wheel', wheel);
  };
  const wheel = (e: WheelEvent): void => {
    if (!view.single || !view.book || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY) return;
    if (e.target instanceof Element && e.target.closest('[popover]')) return; // 播放面板的弹出层（字幕菜单等）照常滚动
    e.preventDefault();
    const now = e.timeStamp,
      quiet = now - lastWheel > QUIET;
    lastWheel = now;
    if (quiet) {
      acc = 0;
      armed = true;
    }
    if (e.deltaMode || Math.abs(e.deltaY) >= NOTCH) {
      if (now - turned < GAP) return;
    } else {
      acc += e.deltaY;
      if (!armed || Math.abs(acc) < NOTCH) return;
      armed = false;
      acc = 0;
    }
    turned = now;
    const i = index();
    if (i >= 0) go(i + Math.sign(e.deltaY));
  };
  apply();
  ctx.on('transport', (field) => {
    if (field === 'single') apply();
  });
  // 拖动按住期间推迟吸附，待松手后再对齐整页。
  let timer = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function settle(): void {
    timer = 0;
    const s = starts();
    if (!view.single || !s) return;
    if (pressing()) {
      timer = setTimeout(settle, SETTLE);
      return;
    }
    const top = s[index()];
    if (top == null || Math.abs(view.top - top) < 1) return;
    stop();
    view.scrollTo(top, !reduced.matches);
  }
  view.onScroll(() => {
    if (!view.single) return;
    clearTimeout(timer);
    timer = setTimeout(settle, SETTLE);
  });
  ctx.single = {
    get active() {
      return view.single;
    },
    index,
    go,
    next: () => flip(1),
    prev: () => flip(-1),
  };
}
