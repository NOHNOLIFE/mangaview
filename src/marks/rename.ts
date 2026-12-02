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

// 书签的就地重命名（书签面板、书架书签栏、全屏书架书签共用）：选中项上的铅笔按钮或 F2，在格子的名称条位置出现输入框（盖住名称条，同宽，强调色内描边）。
// 改名中的格子保持 hot（列表的 hotTracker 钉住，不被别的格子抢走、不被回收），改完（含取消）后按指针位置恢复。
// 回车或移开焦点确认，Esc 取消；清空则恢复默认名称（媒体书签恢复自动名称，图片书签恢复无名称，names.ts rename）。
// 编辑期间输入框截下所有按键，不触发阅读、面板和全屏界面的快捷键；所在列表的重画推迟到改完。
export function install(ctx: Ctx, S: MarksShared): void {
  const { t, make, main } = ctx;
  let cur: RenameState | null = null; // {input, item, book, bm, back, after}
  const later = new Set<() => void>();
  // item：列表项（格子根）；after：改完（含取消）后调用。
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
    list?.mvHot?.set(item); // 钉住 hot：editing 期间 pin 为真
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
  // F2：重命名选中的书签。书签面板开着时是其中悬停 / 聚焦的项（没有则是离阅读位置最近的一项），否则是书架书签栏里的。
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
