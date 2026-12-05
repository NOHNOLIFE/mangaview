import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId } from '../types/model.ts';
import type { Tier } from '../core/tilespec.ts';
import type { CardEl, ShelfState } from './state.ts';
import { extend } from '../core/lang.ts';
import { $, say, copy } from '../ui/dom.ts';
import { lostSources } from '../core/status.ts';
import { remove } from './remove.ts';
import { kindsOf } from './criteria.ts';
import { tileButton, ACTIONS_MAX } from '../ui/tilekit.ts';
import { sharedPop, menuKeys } from '../ui/hoverpop.ts';
import { install as rating } from './rating.ts';
import { openExport } from './export.ts';
import { hibWaiting, retryBookHib, setBookHib } from './bookhib.ts';
import { canHib } from '../core/bookhib.ts';

extend({
  qAddBook: ['Add to the play list', '添加到播放列表', '再生リストに追加', '재생 목록에 추가'],
  qAdded: [
    'Added {n} files to the play list',
    '已将 {n} 个文件添加到播放列表',
    '{n} 個のファイルを再生リストに追加しました',
    '파일 {n}개를 재생 목록에 추가했습니다',
  ],
  qAddedNone: ['Already in the play list', '已在播放列表里', '再生リストに追加済みです', '이미 재생 목록에 있습니다'],
  titleCopy: ['Copy title', '复制书名', '書名をコピー', '제목 복사'],
  toShelf: ['Move to shelf', '移入书架', '本棚へ移動', '책장으로 이동'],
  toLibrary: ['Move to library', '移入书库', 'ライブラリへ移動', '서고로 이동'],
});
interface ActionPlanItem {
  id: 'top' | 'first' | 'second' | 'rate';
  icon: string;
  label: string;
  run?: () => unknown;
  cls?: string;
}
interface MenuItem {
  name: string;
  label: string;
  fn: () => unknown;
  danger?: boolean;
  checked?: boolean;
}
interface SharedPopApi {
  attach(btn: HTMLElement): void;
  show(btn: HTMLElement): void;
  hide(refocus?: boolean): void;
  check(): void;
  open(): boolean;
  owner(): HTMLElement | null;
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
export function install(ctx: Ctx, S: ShelfState): void {
  const { books, t, make, icon, safe, shelf } = ctx;
  const menu = byId<HTMLDivElement>('cardMenu');
  let menuFor: BookId | null = null;
  // 按钮闭包里的书按 id 现取：别的窗口同步过来的记录可能换了对象。
  const live = (b: Book): Book => books.get(b.id) ?? b;
  const bookOf = (btn: Element): Book | undefined => {
    const id = btn.closest<HTMLElement>('.book')?.dataset.id;
    return id ? books.get(id) : undefined;
  };
  const tierNow = (): Tier => (S.grid.dataset.tier || 'l') as Tier;
  const keepOf = (): number => Math.min(ACTIONS_MAX[tierNow()] - 1, 4); // 预留「更多」按钮位
  function plan(b: Book, ex: boolean, lost: number): Array<ActionPlanItem | null> {
    const virtual = ctx.virtual.is(b);
    return [
      { id: 'top', icon: 'to-top', label: t('moveTop'), run: () => S.toTop([live(b)]), cls: 'to-top' },
      (ex || lost) && !virtual
        ? { id: 'first', icon: 'link', label: t('restore'), run: () => S.restoreOne(live(b)) }
        : { id: 'first', icon: 'tag', label: t('editTags'), run: () => S.editTags(live(b)) },
      // 虚拟书没有文件夹可恢复（失效的引用随原书回来）：按钮与普通的书一样；过期的普通书这里是空位（其余按钮的位置与其他状态相同）。
      ex && !virtual
        ? null
        : b.place === 'library'
          ? { id: 'second', icon: 'library', label: t('toShelf'), run: () => S.move([live(b)], 'shelf') }
          : { id: 'second', icon: 'archive', label: t('toLibrary'), run: () => S.move([live(b)], 'library') },
      { id: 'rate', icon: 'star', label: t('rate'), cls: 'rate' },
    ];
  }
  function button(name: string, label: string, fn: () => unknown, cls = ''): HTMLButtonElement {
    const el = tileButton(name, label) as HTMLButtonElement;
    if (cls) el.classList.add(...cls.split(' '));
    el.onclick = safe(fn);
    return el;
  }
  function items(b: Book, ex: boolean, lost: number, anchor: HTMLElement): MenuItem[] {
    const list: MenuItem[] = [];
    const add = (name: string, label: string, fn: () => unknown, danger?: boolean, checked?: boolean) =>
      list.push({ name, label, fn, danger, checked });
    for (const x of plan(b, ex, lost).slice(keepOf()))
      if (x) add(x.icon, x.label, x.id === 'rate' ? () => S.openRate(live(b), anchor) : x.run!);
    if (lost && !ex) add('tag', t('editTags'), () => S.editTags(live(b)));
    add('pencil', t('rename'), () => S.editName(live(b)));
    add('cover', t('coverSet'), () => ctx.pickCover(live(b)));
    if (!ex) add('copy', t('titleCopy'), () => copy(ctx.title(live(b))));
    if (queueable(b, ex)) add('list-plus', t('qAddBook'), () => addToQueue([b]));
    if (!ex) add('export', t('exportMenu'), () => openExport([live(b)]));
    if (canHib(b) && (!ex || b.hibSync))
      add('check', t('bookHib'), () => setBookHib([live(b)], !live(b).hibSync), false, !!b.hibSync);
    if (!ex && hibWaiting(b)) add('download', t('bookHibRetry'), () => retryBookHib(live(b)));
    add('trash', t('remove'), () => remove(live(b)), true);
    return list;
  }
  function fillMenu(b: Book, anchor: HTMLElement): void {
    const ex = ctx.expired(b),
      lost = ex ? 0 : lostSources(b);
    menuFor = b.id;
    menu.setAttribute('aria-label', t('more'));
    menu.replaceChildren(
      ...items(b, ex, lost, anchor).map(({ name, label, fn, danger, checked }) => {
        const it = make('button', 'cm-item' + (danger ? ' danger' : '')),
          ic = icon(name);
        it.type = 'button';
        it.setAttribute('role', checked === undefined ? 'menuitem' : 'menuitemcheckbox');
        if (checked !== undefined) {
          it.setAttribute('aria-checked', String(checked));
          if (!checked) ic.style.visibility = 'hidden'; // 不勾时对勾不显示，位置照留
        }
        it.tabIndex = -1;
        it.append(ic, make('span', '', label));
        it.onclick = safe(() => {
          close(true);
          return fn();
        });
        return it;
      }),
    );
  }
  // 菜单所属的卡片带 .menu-open（钉住悬停、按钮保持显示）：只改这一张，不遍历。
  let openEl: CardEl | null = null;
  function markMenu(id: BookId | null): void {
    openEl?.classList.remove('menu-open');
    openEl = id ? (S.nodes.get(id) ?? null) : null;
    openEl?.classList.add('menu-open');
  }
  const pop = sharedPop(menu, {
    fill(btn: HTMLElement) {
      const b = bookOf(btn);
      if (b) fillMenu(b, btn);
    },
    after(btn: HTMLElement) {
      S.closeRate();
      markMenu(menuFor);
      btn.setAttribute('aria-expanded', 'true');
    },
  }) as SharedPopApi;
  const close = (refocus?: boolean) => pop.hide(refocus);
  const intoMenu = () => menu.querySelector<HTMLElement>('[role^=menuitem]')?.focus({ preventScroll: true });
  menu.addEventListener('beforetoggle', (e) => {
    if ((e as ToggleEvent).newState === 'open') return;
    markMenu(null);
    for (const x of document.querySelectorAll('#books .more[aria-expanded=true]'))
      x.setAttribute('aria-expanded', 'false');
  });
  // 焦点留在已关闭的菜单里（或落到页面上）时回到「更多」。
  menu.addEventListener('toggle', () => {
    if (menu.matches(':popover-open')) return;
    if (menu.contains(document.activeElement) || document.activeElement === document.body) close(true);
    S.unpin?.(); // 钉住的悬停放开（先还焦点，再回到指针所在的卡片）
  });
  menuKeys(menu, '[role^=menuitem]');
  // Esc 只关闭菜单并回到「更多」，不关闭书架（先于书架里其他弹出层的 Esc 处理）。
  S.onEscape(() => {
    if (!pop.open()) return false;
    close(true);
    return true;
  });
  // 卡片滚动、书架关闭时菜单随之关闭（菜单固定定位，不跟着卡片移动）。
  byId('books').addEventListener('scroll', () => close(false), { passive: true });
  shelf.addEventListener('close', () => close(false));
  rating(ctx, S);
  const queueable = (b: Book, ex: boolean): boolean =>
    !ex && (['video', 'audio'] as const).some((k) => kindsOf(b).has(k));
  function addToQueue(list: Book[]): void {
    const mediaQueue = ctx.media?.queue;
    let n = 0;
    for (const b of list) n += mediaQueue?.addBook(live(b)) ?? 0;
    say(n ? ctx.fmt('qAdded', { n }) : t('qAddedNone'));
  }
  S.cardActions = (b, ex, lost) => {
    const tools = make('span', 't-tr actions'),
      keep = keepOf();
    plan(b, ex, lost).forEach((x, i) => {
      if (i >= keep) return;
      if (!x) {
        const gap = make('span', 'slot'); // 空位：保持其余按钮位置固定
        gap.setAttribute('aria-hidden', 'true');
        return tools.append(gap);
      }
      tools.append(x.id === 'rate' ? S.rateButton(b) : button(x.icon, x.label, x.run!, x.cls));
    });
    const more = button('more', t('more'), () => {}, 'more');
    pop.attach(more);
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-controls', 'cardMenu');
    // 键盘打开（回车 / 空格的 click 没有指针位置，detail 为 0）或 ↓：焦点进入菜单；鼠标点击只弹出。
    more.addEventListener('click', (e) => {
      if (e.detail === 0 && pop.owner() === more) intoMenu();
    });
    more.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown') return;
      e.preventDefault();
      pop.show(more);
      intoMenu();
    });
    tools.append(more);
    return tools;
  };
  // 按钮的状态：变了才重建卡片上的按钮（card.ts），其余增量更新不动按钮，打开的菜单不受影响；档位变了按钮个数跟着变。
  S.queueable = queueable;
  S.addToQueue = addToQueue;
  S.menuFor = () => (pop.open() ? menuFor : null);
  S.closeMenu = () => close(false);
  S.actionKey = (b, ex, lost) =>
    [ex ? 'x' : lost ? 'l' : 'ok', b.place, ctx.lang, ctx.virtual.is(b), tierNow()].join('|');
}
