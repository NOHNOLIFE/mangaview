import { extend } from '../core/lang.ts';
import { shownName, stem } from '../core/model.ts';
import { listRows, sideWidth, docks, sideRoom, SIDE } from '../core/deck.ts';
import type { DeckListRow } from '../core/deck.ts';
import { centerTop, revealTop } from '../core/rows.ts';
import { runsOf, rangeText } from '../core/playlist.ts';
import type { ItemRun } from '../core/playlist.ts';
import { keepFocus } from '../ui/dom.ts';
import { peeker } from '../ui/peeker.ts';
import { vrows } from '../ui/vrows.ts';
import { midName } from '../ui/names.ts';
import { virtMark } from '../ui/virtmark.ts';
import { atEdge as edgeHit } from '../reader/edge.ts';
import type { Book, Page } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { FileCardAttachHandle, QueueItemView } from './types.ts';

extend({
  deckRemove: ['Remove from the list', '从列表移除', 'リストから外す', '목록에서 제거'],
  deckToTop: ['Move to top', '置顶', '先頭へ移動', '맨 위로 이동'],
  deckToBottom: ['Move to bottom', '置底', '末尾へ移動', '맨 아래로 이동'],
  deckBookTop: ['Move the book to the top', '整本书置顶', '本ごと先頭へ移動', '책 전체를 맨 위로 이동'],
  deckBookBottom: ['Move the book to the bottom', '整本书置底', '本ごと末尾へ移動', '책 전체를 맨 아래로 이동'],
  deckListWidth: ['Play list width', '播放列表宽度', '再生リストの幅', '재생 목록 너비'],
});
const SIDE_KEY = 'deckSide';
export const install = (ctx: Ctx) => ctx.prefs.add(SIDE_KEY, SIDE);
const ROW = 32,
  FOLLOW = 3000,
  SHOWN = 260, // transitionend 未触发时的兜底时长
  KEY_STEP = 16;

interface ItemRowEl extends HTMLDivElement {
  item?: QueueItemView;
  _top: HTMLButtonElement;
  _bottom: HTMLButtonElement;
  _mk: HTMLSpanElement;
  _rng: HTMLSpanElement;
  _page?: Page;
}
interface HeadRowEl extends HTMLDivElement {
  item?: QueueItemView;
  _virt: HTMLElement;
  _name: HTMLSpanElement;
  _top: HTMLButtonElement;
  _bottom: HTMLButtonElement;
}
type DeckRowEl = ItemRowEl | HeadRowEl;

const asEl = <T extends Element>(el: Element): T => el as T;
const createVRows = vrows;

export interface PlaylistOptions {
  root: HTMLElement;
  busy?(): boolean;
}
export interface PlaylistHandle {
  side: HTMLDivElement;
  foot: HTMLDivElement;
  relist(): void;
  info(): { n: number; books: number };
  over(e: PointerEvent): boolean;
  check(): void;
  paint(): void;
  reveal(center: boolean): void;
  track(): void;
  move(d: -1 | 1): void;
  enter(): void;
  hover(e: PointerEvent, band: boolean, box: DOMRect): void;
  hide(): void;
  pin(): void;
  width(): number;
  lang(): void;
  destroy(): void;
}

export function playlist(ctx: Ctx, { root, busy = () => false }: PlaylistOptions): PlaylistHandle {
  const { t, make, icon } = ctx;
  const Q = () => ctx.media.queue;
  const side = make('div', 'deck-side'),
    list = make('div', 'deck-list'),
    rows = make('div', 'deck-rows');
  list.tabIndex = 0;
  list.setAttribute('role', 'listbox');
  list.append(rows);
  const foot = make('div', 'deck-side-foot');
  const grip = make('div', 'deck-grip');
  grip.setAttribute('role', 'separator');
  grip.setAttribute('aria-orientation', 'vertical');
  grip.tabIndex = 0;
  side.append(grip, list, foot);

  let width = sideWidth(ctx.get(SIDE_KEY)),
    resizing = false;
  const docked = (): boolean => root.classList.contains('side-docked');
  const peek = peeker(
    root,
    'list-peek',
    () => resizing || side.matches(':hover') || side.matches(':focus-within') || busy(),
    settle,
  );
  // 在 ResizeObserver 内同步完成重排，避免闪烁。
  function dock(): void {
    const on = root.classList.contains('list-pinned') && docks(root.clientWidth, width);
    if (on === docked()) return;
    root.classList.toggle('side-docked', on);
    unbox();
    settle();
    requestAnimationFrame(() => paintRows());
  }
  function setWidth(w: number): void {
    width = sideWidth(w);
    root.style.setProperty('--side', width + 'px');
    dock();
  }
  root.style.setProperty('--side', width + 'px');
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizing = true;
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', (e) => {
    if (!resizing) return;
    const right = side.getBoundingClientRect().right;
    setWidth(Math.min(sideRoom(root.clientWidth, docked()), right - e.clientX));
  });
  grip.addEventListener('lostpointercapture', () => {
    resizing = false;
    ctx.put(SIDE_KEY, width);
    peek.check();
  });
  // 键盘调宽期间仅实时改宽，松键或失焦时保存一次，避免高频写入。
  let unsaved = false;
  const saveWidth = (): void => {
    if (!unsaved) return;
    unsaved = false;
    ctx.put(SIDE_KEY, width);
  };
  grip.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    setWidth(Math.min(sideRoom(root.clientWidth, docked()), width + (e.key === 'ArrowLeft' ? KEY_STEP : -KEY_STEP)));
    unsaved = true;
  });
  grip.addEventListener('keyup', saveWidth);
  grip.addEventListener('blur', saveWidth);
  const panelSize = new ResizeObserver(() => dock());
  panelSize.observe(root);
  // .revealed 标记浮出淡入完成（停靠时立即可用），详情框仅在此后弹出并在完成时补弹。
  let shownTimer = 0,
    cardHook: FileCardAttachHandle | null = null,
    keyCard: Page | null = null;
  const isRevealed = (): boolean => side.classList.contains('revealed');
  function settle(): void {
    clearTimeout(shownTimer);
    shownTimer = 0;
    if (docked()) return ready();
    side.classList.remove('revealed');
    if (peek.shown()) shownTimer = setTimeout(revealed, SHOWN);
    else keyCard = null;
  }
  function revealed(): void {
    clearTimeout(shownTimer);
    shownTimer = 0;
    if (peek.shown() || docked()) ready();
  }
  function ready(): void {
    if (isRevealed()) return;
    side.classList.add('revealed');
    const it = keyCard && items.find((x) => x.page === keyCard),
      r = it && vr.rowOf(it.page);
    keyCard = null;
    if (it && r) card.show(r, { book: it.book, page: it.page });
    else cardHook?.recheck();
  }
  side.addEventListener('transitionend', (e) => {
    if (e.target === side && e.propertyName === 'opacity' && peek.shown()) revealed();
  });
  function pin(): void {
    unbox();
    peek.want(false, 0);
    dock();
    settle();
    requestAnimationFrame(() => paintRows());
  }
  // 缓存面板内列表矩形，避免指针移动时触发布局读取。
  let sideBox: DOMRect | null = null;
  const unbox = (): void => {
    sideBox = null;
  };
  const sideSize = new ResizeObserver(unbox);
  sideSize.observe(side);
  function over(e: PointerEvent): boolean {
    if (!docked() && !peek.shown()) return false;
    const s = (sideBox ??= side.getBoundingClientRect());
    return e.clientX >= s.left && e.clientX <= s.right && e.clientY >= s.top && e.clientY <= s.bottom;
  }
  function hover(e: PointerEvent, band: boolean, box: DOMRect): void {
    if (docked() || resizing) return;
    peek.want(over(e) || (!band && edgeHit('right', e, 0, box)));
  }
  side.addEventListener('focusin', () => docked() || peek.want(true, 0));
  side.addEventListener('focusout', () => queueMicrotask(() => peek.check()));

  let items: QueueItemView[] = [],
    flat: DeckListRow<QueueItemView>[] = [],
    at: number[] = [],
    sel = -1,
    hovering = false,
    scrolled = 0;
  const card = ctx.fileCard.thumbed();
  function itemRow(): ItemRowEl {
    const r = asEl<ItemRowEl>(make('div', 'deck-item')),
      mk = make('span', 'deck-mk'),
      rng = make('span', 'deck-range'),
      acts = make('span', 'deck-acts');
    r.setAttribute('role', 'option');
    mk.setAttribute('aria-hidden', 'true');
    r.append(mk, make('span'), rng);
    const top = rowButton('to-top', 'top', 'deckToTop', () => r.item && Q().toEdge(r.item, 'top')),
      bottom = rowButton('to-end', 'bottom', 'deckToBottom', () => r.item && Q().toEdge(r.item, 'bottom')),
      locate = rowButton('locate', 'locate', 'locateFile', () => r.item && ctx.media.follow.locate(r.item)),
      remove = rowButton('close', 'remove', 'deckRemove', () => r.item && Q().remove(r.item));
    acts.append(top, bottom, locate, remove);
    r.append(acts);
    r._top = top;
    r._bottom = bottom;
    r.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('button')) return;
      if (r.item) Q().play(r.item);
    });
    r._mk = mk;
    r._rng = rng;
    return r;
  }
  function marks(slot: HTMLElement, it: QueueItemView): void {
    const mark = it.marks !== 'none',
      k = mark ? it.marks : it.kind;
    if (slot.dataset.marks === k) return;
    slot.dataset.marks = k;
    slot.classList.toggle('marked', mark);
    slot.replaceChildren(mark ? ctx.marks.badge({ n: 1 }) : icon(it.kind === 'audio' ? 'music' : 'film'));
  }
  function rowButton(name: string, id: string, label: string, action: () => void): HTMLButtonElement {
    const b: HTMLButtonElement = keepFocus(ctx.iconButton(name, t(label), action, 'deck-ib'));
    b.dataset.id = id;
    b.dataset.label = label;
    return b;
  }
  function headRow(): HeadRowEl {
    const r = asEl<HeadRowEl>(make('div', 'deck-group')),
      mark: HTMLElement = virtMark('deck-virt'),
      s = make('span'),
      acts = make('span', 'deck-acts');
    r.setAttribute('role', 'presentation');
    r._virt = mark;
    r._name = s;
    r._top = rowButton('to-top', 'top', 'deckBookTop', () => r.item && Q().bookToEdge(r.item, 'top'));
    r._bottom = rowButton('to-end', 'bottom', 'deckBookBottom', () => r.item && Q().bookToEdge(r.item, 'bottom'));
    acts.append(r._top, r._bottom);
    r.append(mark, s, acts);
    return r;
  }
  function headText(r: HeadRowEl, book: Book): void {
    const title = ctx.title(book),
      s = r._name;
    if (s.textContent !== title) s.textContent = title;
    s.title = title;
    const virtual = ctx.virtual.is(book);
    r._virt.hidden = !virtual;
    s.classList.toggle('virt-name', virtual);
  }
  function itemName(r: ItemRowEl, page: Page): void {
    if (r._page === page) return;
    r._page = page;
    const full = shownName(page);
    r.children[1].replaceWith(midName(stem(full.slice(full.lastIndexOf('/') + 1))));
  }
  function itemRange(r: ItemRowEl, page: Page): void {
    const text = rangeText(page);
    if (r._rng.textContent !== text) r._rng.textContent = text;
    r.classList.toggle('ranged', !!text);
  }
  function edges(r: DeckRowEl, first: boolean, last: boolean): void {
    if (r._top.disabled !== first) r._top.disabled = first;
    if (r._bottom.disabled !== last) r._bottom.disabled = last;
  }
  let runAt: ItemRun[] = [],
    books = 0;
  // 小标题按该段首项标识，确保重排后同段小标题复用而不重建。
  const headKey = (it: QueueItemView): string => 'h:' + it.book.id + '\n' + it.page.name;
  function relist(): void {
    items = Q().items();
    ({ rows: flat, at } = listRows(items));
    runAt = [];
    for (const r of runsOf(items)) for (let i = r[0]; i < r[1]; i++) runAt[i] = r;
    books = new Set(items.map((it) => it.book)).size;
    if (sel >= items.length) sel = items.length - 1;
    rows.style.height = flat.length * ROW + 'px';
    paintRows();
  }
  const vr = createVRows<string | Page, 'head' | 'item', DeckRowEl>({
    host: rows,
    row: ROW,
    key(k) {
      const row = flat[k];
      return row.head ? headKey(items[flat[k + 1].i!]) : row.item.page;
    },
    type: (k) => (flat[k].head ? 'head' : 'item'),
    build(type) {
      if (type === 'item') return itemRow();
      return headRow();
    },
    fill(r, k) {
      const row = flat[k];
      if (row.head) {
        const hr = asEl<HeadRowEl>(r),
          nextI = flat[k + 1].i!,
          first = items[nextI],
          run = runAt[nextI];
        headText(hr, row.head);
        hr.item = first;
        edges(hr, run[0] === 0, run[1] === items.length);
      } else {
        const ir = asEl<ItemRowEl>(r),
          it = row.item;
        itemName(ir, it.page);
        itemRange(ir, it.page);
        ir.item = it;
        ir.dataset.i = String(row.i);
        marks(ir._mk, it);
        ir.classList.toggle('virt', ctx.virtual.is(it.book));
        ir.classList.toggle('current', it.current);
        ir.classList.toggle('filtered', it.filtered);
        ir.classList.toggle('join-up', it.join === 'up' || it.join === 'both');
        ir.classList.toggle('join-down', it.join === 'down' || it.join === 'both');
        ir.classList.toggle('sel', row.i === sel);
        ir.setAttribute('aria-selected', String(it.current));
        const run = runAt[row.i];
        edges(ir, row.i === run[0], row.i === run[1] - 1);
      }
    },
  });
  function paintRows(): void {
    vr.paint(flat.length, list.scrollTop, list.clientHeight);
    rows.classList.toggle('playing', Q().playing());
  }
  const currentIndex = (): number => items.findIndex((it) => it.current);
  function reveal(center: boolean): void {
    const i = currentIndex();
    if (i < 0) return;
    const k = at[i];
    list.scrollTop = center
      ? centerTop(k, flat.length, ROW, list.clientHeight)
      : revealTop(k, ROW, list.scrollTop, list.clientHeight);
    paintRows();
  }
  function select(i: number, byKey: boolean): void {
    if (!items.length) return;
    sel = Math.max(0, Math.min(items.length - 1, i));
    if (byKey) {
      // 选中项紧邻小标题下时连小标题一并滚入视野。
      const k = at[sel],
        head = k > 0 && flat[k - 1].head ? k - 1 : k;
      list.scrollTop = revealTop(k, ROW, revealTop(head, ROW, list.scrollTop, list.clientHeight), list.clientHeight);
    }
    paintRows();
    const r = vr.rowOf(items[sel].page);
    if (byKey && r) {
      if (isRevealed()) card.show(r, { book: items[sel].book, page: items[sel].page });
      else keyCard = items[sel].page;
    }
  }
  function move(d: -1 | 1): void {
    if (!docked()) {
      peek.want(true, 0);
      peek.want(false, 2500);
    }
    const base = sel >= 0 ? sel : currentIndex();
    const i = base < 0 ? (d > 0 ? 0 : items.length - 1) : base + d;
    if (!items[i]) return;
    select(i, true);
  }
  const enter = (): void => {
    if (items[sel]) Q().play(items[sel]);
  };
  let scrollFrame = 0;
  list.addEventListener('scroll', () => {
    if (!scrollFrame)
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        paintRows();
      });
  });
  for (const type of ['wheel', 'pointerdown'] as const)
    list.addEventListener(type, () => (scrolled = Date.now()), { passive: true });
  list.addEventListener('pointerover', (e) => {
    hovering = true;
    const r = e.target instanceof Element ? e.target.closest<ItemRowEl>('.deck-item') : null;
    if (r && sel !== +r.dataset.i!) select(+r.dataset.i!, false);
  });
  list.addEventListener('pointerleave', () => (hovering = false));
  cardHook = card.attach(
    list,
    (el) => {
      const r = el.closest<ItemRowEl>('.deck-item');
      return r?.item && list.contains(r) ? { el: r, book: r.item.book, page: r.item.page } : null;
    },
    { ready: isRevealed },
  );
  const sizes = new ResizeObserver(() => {
    paintRows();
    if (docked() !== side.classList.contains('revealed') && !peek.shown()) settle();
  });
  sizes.observe(list);

  let lastTrack: Page | null = Q().track()?.page ?? null;
  function track(): void {
    const now = Q().track()?.page ?? null;
    relist();
    if (now === lastTrack) return;
    lastTrack = now;
    if (!hovering && Date.now() - scrolled > FOLLOW) requestAnimationFrame(() => reveal(false));
  }
  const lang = (): void => {
    list.setAttribute('aria-label', t('deckList'));
    grip.setAttribute('aria-label', t('deckListWidth'));
    grip.title = t('deckListWidth');
  };
  lang();
  dock();
  settle();
  return {
    side,
    foot,
    relist,
    info: () => ({ n: items.length, books }),
    over,
    check: () => peek.check(),
    paint: paintRows,
    reveal,
    track,
    move,
    enter,
    hover,
    hide: () => peek.want(false),
    pin,
    width: () => width,
    lang,
    destroy() {
      saveWidth();
      clearTimeout(shownTimer);
      card.hide();
      sizes.disconnect();
      sideSize.disconnect();
      panelSize.disconnect();
    },
  };
}
