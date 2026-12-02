// 后退 / 前进（鼠标侧键、Alt+← / →）：用户在书、书架页签、播放器模式之间走过的状态栈（规则在 core/navstack.ts），只在内存里、不含阅读位置。
// 状态变化的来源只有这几处，都归到 note()：'select'（换书；自己切书的 auto 与没有书时只改写栈顶，不新增）、书架开合（dialog 的 open 属性）、
// 书架页签（'shelfview'）、播放器模式（'media', 'deck'）；note 拿「现在的状态」与栈顶比，相同就什么也不做，所以恢复一个状态时引发的事件不会再入栈。
// 后退 / 前进：先把栈顶同步成现在的状态，再恢复目标——先退出播放器，再切书、开关书架与页签，最后进入播放器（只进入、不播放）。
// 目标里的书已删除或过期的跳过。对话框（书架本身除外，含全屏缩略图、全屏书签）开着时不响应（侧键与 Alt+← / → 的默认动作照样拦下，免得浏览器退出应用）。
// 进入 / 退出播放器的同步完成、可重复调用，连按不需要防抖。接口 ctx.nav：back()、forward()（返回是否走了）、note()。
// 浏览器自带的后退 / 前进（工具栏与标题栏的按钮、触摸板滑动等）经 History API 接管：历史里只放三条固定的哨兵 [B, M, F]，平时停在 M；
// 退到 B 就是后退、进到 F 就是前进，处理完立刻回到 M（栈的深浅不影响浏览器的历史，也不会退出应用）。浏览器会跳过没有用户操作时加入的历史条目，
// 所以哨兵在第一次用户操作之后才放；之前（和哨兵被跳过时）这些入口仍是浏览器的默认行为。侧键与 Alt+← / → 的监听照常在，直接走栈、不经历史。
import type { Ctx } from '../types/ctx.ts';
import type { NavState } from '../core/navstack.ts';
import { create, note, go, same } from '../core/navstack.ts';
import { books } from '../core/books.ts';
import { shelf } from '../ui/dom.ts';

type NavMark = 'B' | 'M' | 'F';
const shelfEl = shelf as HTMLDialogElement;

export function install(ctx: Ctx): void {
  const stack = create();
  let busy = false;
  const live = (): NavState => {
    const deck = !!ctx.deck?.on;
    return { book: ctx.current?.id ?? null, view: !deck && shelfEl.open ? ctx.shelfView() : null, deck };
  };
  // auto：不是用户的操作（栈顶改写）；启动完成之前一律如此。
  const record = (auto = false): void => {
    if (!busy) note(stack, live(), auto || !ctx.started);
  };
  const usable = (e: NavState): boolean => {
    if (!e.book) return true;
    const b = books.get(e.book);
    return !!b && !ctx.expired(b);
  };
  const blocked = (): boolean => [...document.querySelectorAll('dialog[open]')].some((d) => d !== shelfEl); // 全屏缩略图、全屏书签也是 dialog
  function apply(e: NavState): void {
    busy = true;
    try {
      if (ctx.deck.on && !e.deck) ctx.deck.exit();
      const book = e.book ? (books.get(e.book) ?? null) : null;
      if ((ctx.current ?? null) !== book) ctx.select(book, { auto: true });
      if (e.view) {
        if (!shelfEl.open) ctx.actions.shelf();
        ctx.shelfGo(e.view);
      } else if (shelfEl.open) shelfEl.close();
      if (e.deck && !ctx.deck.on) ctx.deck.enter();
    } finally {
      busy = false;
    }
    note(stack, live(), true); // 没能完全恢复时也以现在的样子为准，之后迟到的事件不会再入栈
  }
  function walk(d: number): boolean {
    if (blocked()) return false;
    record(true);
    const now = live(),
      e = go(stack, d, (x) => usable(x) && !same(x, now));
    if (!e) return false;
    apply(e);
    return true;
  }
  ctx.nav = { back: () => walk(-1), forward: () => walk(1), note: record };

  // 哨兵：popstate 里按 history.state 认出落在哪一条。刷新后停在 M 的原样保留（它前后的 B、F 也在），其余情况重建。
  const mark = (k: NavMark) => ({ mvNav: k });
  const where = (): NavMark | null => {
    const st = history.state as { mvNav?: NavMark } | null;
    return st?.mvNav ?? null;
  };
  let planted = false;
  function plant(): void {
    if (planted) return;
    planted = true;
    if (where() !== 'M') {
      history.replaceState(mark('B'), '');
      history.pushState(mark('M'), '');
    }
    history.pushState(mark('F'), '');
    history.back();
  }
  window.addEventListener('popstate', () => {
    const at = where();
    if (at === 'B') {
      walk(-1);
      history.forward();
    } else if (at === 'F') {
      walk(1);
      history.back();
    }
  });

  ctx.on('select', (book, auto) => record(auto || !book));
  ctx.on('shelfview', () => record());
  ctx.on('media', (key) => {
    if (key === 'deck') record();
  });
  new MutationObserver(() => record()).observe(shelfEl, { attributes: true, attributeFilter: ['open'] });

  // 鼠标侧键（button 3 后退、4 前进）：浏览器在 mouseup 时才跳转，在这里拦下并自己处理。
  const onSide = (type: 'mousedown' | 'mouseup' | 'auxclick') => (e: MouseEvent) => {
    plant();
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    if (type === 'mouseup') walk(e.button === 3 ? -1 : 1);
  };
  window.addEventListener('mousedown', onSide('mousedown'), true);
  window.addEventListener('mouseup', onSide('mouseup'), true);
  window.addEventListener('auxclick', onSide('auxclick'), true);
  window.addEventListener(
    'keydown',
    (e) => {
      plant();
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) walk(e.key === 'ArrowLeft' ? -1 : 1);
    },
    true,
  );
}
