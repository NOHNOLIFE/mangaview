// 书、书架页签与播放器模式的历史栈（ctx.nav），用 [B, M, F] 三条 History 哨兵接管浏览器及侧键的后退前进。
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
  // 启动完成前与自动回放期间仅改写栈顶而不新增，避免触发的事件再次入栈。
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

  // 刷新后仍停在 M 时直接复用既有哨兵，其余情况重建 [B, M, F]。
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

  // 浏览器在 mouseup 时才触发侧键历史跳转，需一并拦下并在 mouseup 自己处理。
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
