import type { Book, Bookmark } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MarksShared, TileListEl } from './bookmarks.ts';

interface RenameState {
  input: HTMLInputElement;
  item: HTMLElement;
  book: Book;
  bm: Bookmark;
  back: Element | null;
  after?: () => void;
}

export function install(ctx: Ctx, S: MarksShared): void {
  const { t, make, main } = ctx;
  let cur: RenameState | null = null;
  const later = new Set<() => void>();
  function edit(
    item: HTMLElement,
    book: Book | null | undefined,
    bm: Bookmark | null | undefined,
    after?: () => void,
  ): void {
    if (!book || !bm) return;
    if (cur) finish(true);
    const input = make('input', 'bm-edit'),
      list = item.closest<TileListEl>('.tile-list');
    input.type = 'text';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.value = S.name(book, bm);
    input.placeholder = S.fallback(book, bm);
    input.setAttribute('aria-label', t('bmRename'));
    item.append(input);
    item.classList.add('editing');
    list?.mvHot?.set(item); // 钉住 hot，防止编辑期间被别的格子抢走或回收
    cur = { input, item, book, bm, back: document.activeElement, after };
    input.focus({ preventScroll: true });
    input.select();
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('keyup', (e) => e.stopPropagation());
    for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu'] as const)
      input.addEventListener(type, (e) => e.stopPropagation());
    input.addEventListener('blur', () => {
      if (cur?.input === input) finish(true);
    });
  }
  function finish(commit: boolean): void {
    const s = cur;
    if (!s) return;
    cur = null;
    const value = s.input.value;
    s.item.classList.remove('editing');
    const hot = s.item.closest<TileListEl>('.tile-list')?.mvHot;
    if (hot) {
      hot.set(null);
      hot.refresh();
    }
    const focused = s.input === document.activeElement;
    s.input.remove();
    if (focused)
      ((s.back?.isConnected && s.back !== document.body ? s.back : main) as HTMLElement).focus({ preventScroll: true });
    const done = (): void => {
      s.after?.();
      for (const fn of [...later]) {
        later.delete(fn);
        fn();
      }
    };
    if (commit) ctx.safe(S.rename)(s.book, s.bm, value).finally(done);
    else done();
  }
  function editItem(item: HTMLElement): void {
    const it = S.itemOf(item);
    edit(item, it?.book, it?.bm);
  }
  function selected(): HTMLElement | null {
    for (const box of [S.panel.hidden ? null : S.panel, S.dock.hidden ? null : S.dock]) {
      if (!box) continue;
      const item =
        box.querySelector<HTMLElement>('.bm-item.is-hot') ??
        box.querySelector<HTMLElement>('.bm-item:hover') ?? // 刚滚动完时 hot 还被抑制，指针下的格子照样算
        document.activeElement?.closest<HTMLElement>('.bm-item') ??
        box.querySelector<HTMLElement>('.bm-item.is-cur');
      if (item && box.contains(item)) return item;
    }
    return null;
  }
  ctx.keys.push({
    down(e) {
      if (e.key !== 'F2' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false;
      e.preventDefault();
      const item = !e.repeat && selected();
      if (item) editItem(item);
      return true;
    },
  });
  Object.assign(S, {
    edit,
    editItem,
    editing: (box) => !!cur && (!box || box.contains(cur.input)),
    later: (fn) => {
      later.add(fn);
    },
  } satisfies Partial<MarksShared>);
}
