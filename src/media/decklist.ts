// 播放器面板里的播放列表（deckview.ts 装配；数据与操作都是 ctx.media.queue 的同一份）：面板右侧的一栏。
// - 显示：不固定时收起，鼠标靠近面板右缘（reader/edge.ts 的 EDGE，按面板的矩形算）停留片刻即浮在内容上淡入（占满面板的高度），移开稍等淡出；
//   键盘聚焦列表或按 ↑ ↓ 时也浮出。指针在功能栏所在的高度范围内（面板下部，不论功能栏是否已浮出）时靠近右缘不触发（保证功能栏最右的按钮点得到）；
//   列表已浮出、指针在列表上时不受此限（「全部隐藏」时列表底部一行的按钮就在这个高度范围内：从右缘上部浮出后沿列表移下去即可点到）。标题行的「固定」在「底部和播放列表固定」段（deckview.ts，根元素的 .list-pinned）时停靠在右侧、只占功能栏以上的高度
//   （根元素的 .side-docked，内容区在它左边、相应变窄；功能栏占满宽度在其下方）；面板太窄（内容区留不出 core/deck.ts STAGE_MIN，docks）时
//   固定也不停靠，按收起时的方式浮出。
// - 宽度：拖动左边缘的调宽手柄（.deck-grip，role="separator"，与阅读界面的缩略图栏的手柄同一手感；聚焦后 ← → 每次 16px）调节，停靠与浮出共用一个宽度，
//   布局类偏好 'deckSide'（SIDE_KEY，install 登记；core/deck.ts sideWidth 归一化），松手（键盘调宽为松开按键或失去焦点）时保存；拖动的上限见 sideRoom（停靠时不会因此变成浮出）。
//   宽度经根元素的 --side 给样式（decklist.css）。
// - 「已完全显示」：.deck-side 上的 .revealed——停靠时始终成立；浮出时淡入结束（transitionend，或超时兜底）才加上，开始收起即去掉。
//   文件详情框据此判断列表里的项能不能弹详情框（淡入完成之前不弹）。
// - 行：固定行高（ROW）的虚拟列表，只渲染可视范围（core/deck.ts span）；列表跨多本书时每段同一本书的项前有一行书名小标题（listRows），也占一行。
//   每项：标记位（有书签时是书签图标——与缩略图的书签角标同一画法 ctx.marks.badge，只有图标、不带数量；
//   没有书签时是音频 / 视频的类型图标；同一个位置、固定宽度，各行的文件名对齐）、文件名（最末一段、不带扩展名，占满到行尾）、
//   带时间范围（页的 a / b）的项在文件名后另有范围「m:ss–m:ss」（rangeText；没有终点时只有起点，如「1:20–」）；
//   「置顶」「置底」「定位」「移除」叠在行的右端（不占文件名的宽度），只在悬停 / 选中 / 聚焦的项上显示，带与该行底色一致的底（左侧渐变过渡）。
//   置顶 / 置底只在这一项所在的一段（连续的同一本书的项）之内移动；书名小标题行尾有「整本书置顶」「整本书置底」（悬停 / 聚焦时显示），
//   把这一段整个移到列表最前 / 最后。已在一端的置灰（占位）。重排后已有的行元素原样复用、只换位置，滚动位置不变（queue.ts toEdge / bookToEdge）。
//   当前曲目高亮，被过滤的项（.filtered）弱化但仍可读、可点。
//   虚拟书（ctx.virtual.is）：书名小标题前带它的标识（ui/virtmark.ts 的 virtMark，.deck-virt，--virt 色），书名也是 --virt 色，它的项（.virt）的类型图标同色；左侧不画线（那里的细线只表示合并进度条）；
//   播放器面板里的这两处样式写在 decklist.css（不依赖 ui/virtmark.css 的位置规则）。
//   合并进度条开着时（merge.ts），与前 / 后一项在同一个合并段里的项左侧有一条连续的细线（.join-up / .join-down），属于同一段的相邻项连成一条。
// - 底部一行（.deck-side-foot）：「全部隐藏」时 deckview.ts 把标题行右端的列表组（过滤、两个整理按钮、收藏列表）搬到这里，随列表浮出；
//   弹出层开着时（busy）列表不收起。
// - 装好时滚到当前曲目，之后当前曲目变了且用户没在列表上悬停、刚滚动过时才跟过去。点击只播放（queue.play，正文不跳转）。
// - 悬停 / 键盘选中显示带缩略图的文件详情框（ctx.fileCard.thumbed()，放不下时退回 title）。
// playlist(ctx, {root, busy}) → {side, foot, relist(), info(), over(e), check(), paint(), reveal(center), track(), move(d), enter(), hover(e, band, box), hide(), pin(), width(), lang(), destroy()}；
// 浮出的状态机见 ui/peeker.ts；busy() 为真时列表不收起（底部一行的弹出层开着），check() 在它变化后补收起；
// pin() 在「固定」切换后调用；hover 的 band 为指针在功能栏的高度范围内、box 为面板的矩形（调用方缓存，指针移动时不读布局）；over(e) 为指针在已显示的列表上；info() → {n 项数, books 书的本数}；
// width() 为列表的当前宽度。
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
import { atEdge } from '../reader/edge.ts';
import type { Book, Page } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { FileCardHook, QueueItem } from './types.ts';

extend({
  deckRemove: ['Remove from the list', '从列表移除', 'リストから外す', '목록에서 제거'],
  deckToTop: ['Move to top', '置顶', '先頭へ移動', '맨 위로 이동'],
  deckToBottom: ['Move to bottom', '置底', '末尾へ移動', '맨 아래로 이동'],
  deckBookTop: ['Move the book to the top', '整本书置顶', '本ごと先頭へ移動', '책 전체를 맨 위로 이동'],
  deckBookBottom: ['Move the book to the bottom', '整本书置底', '本ごと末尾へ移動', '책 전체를 맨 아래로 이동'],
  deckListWidth: ['Play list width', '播放列表宽度', '再生リストの幅', '재생 목록 너비'],
});
const SIDE_KEY = 'deckSide';
// 装配（deckview.ts 的 install 调用）：登记列表宽度的布局类偏好。
export const install = (ctx: Ctx) => ctx.prefs.add(SIDE_KEY, SIDE);
const ROW = 32, // 行高（与 decklist.css 一致）
  FOLLOW = 3000, // 手动滚动列表后这么久之内，当前曲目变了也不把列表滚过去
  SHOWN = 260, // 浮出后最晚这么久算作已完全显示（淡入的 transitionend 没来时的兜底，比 decklist.css 的淡入长）
  KEY_STEP = 16; // 调宽手柄聚焦时 ← → 每次调整的宽度

interface ItemRowEl extends HTMLDivElement {
  item?: QueueItem;
  _top: HTMLButtonElement;
  _bottom: HTMLButtonElement;
  _mk: HTMLSpanElement;
  _rng: HTMLSpanElement;
  _page?: Page;
}
interface HeadRowEl extends HTMLDivElement {
  item?: QueueItem;
  _virt: HTMLElement;
  _name: HTMLSpanElement;
  _top: HTMLButtonElement;
  _bottom: HTMLButtonElement;
}
type DeckRowEl = ItemRowEl | HeadRowEl;

interface VRowsHandle<K, E extends HTMLElement> {
  paint(n: number, top: number, height: number): void;
  rowOf(id: K): E | undefined;
  clear(): void;
}
interface VRowsOptions<K, T extends string, E extends HTMLElement> {
  host: HTMLElement;
  row: number;
  extra?: number;
  key(k: number): K;
  type?(k: number): T;
  build(type: T): E;
  fill(el: E, k: number): void;
}
const asEl = <T extends Element>(el: Element): T => el as T;
const edgeHit = atEdge as unknown as (
  side: 'left' | 'right' | 'top' | 'bottom',
  e: PointerEvent,
  inset?: number,
  box?: DOMRect | null,
) => boolean;
const createVRows = vrows as unknown as <K, T extends string, E extends HTMLElement>(
  opts: VRowsOptions<K, T, E>,
) => VRowsHandle<K, E>;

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
  // 底部一行（.deck-side-foot）：「全部隐藏」时标题行右端的列表组搬到这里（deckview.ts），平时是空的、不显示。
  const foot = make('div', 'deck-side-foot');
  const grip = make('div', 'deck-grip');
  grip.setAttribute('role', 'separator');
  grip.setAttribute('aria-orientation', 'vertical');
  grip.tabIndex = 0;
  side.append(grip, list, foot);

  // ---- 停靠 / 浮出
  let width = sideWidth(ctx.get(SIDE_KEY)),
    resizing = false;
  const docked = (): boolean => root.classList.contains('side-docked');
  const peek = peeker(
    root,
    'list-peek',
    () => resizing || side.matches(':hover') || side.matches(':focus-within') || busy(),
    settle,
  );
  // 是否停靠：固定、且面板放得下（内容区留出 STAGE_MIN）。在 ResizeObserver 里调用时同一帧内重排，不闪。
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
  root.style.setProperty('--side', width + 'px'); // 是否停靠在装好时（文件末尾）判断
  // 调宽手柄：按住拖动（指针捕获），松手保存；聚焦后 ← → 调整。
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
  // 键盘调宽：按住时只改宽度，松开按键或失去焦点时保存一次（不高频写入）。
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
  // 宽度在别的窗口改了：各窗口独立（布局类偏好），这里不跟随。面板尺寸变了：重新判断是否停靠。
  const panelSize = new ResizeObserver(() => dock());
  panelSize.observe(root);
  // 「已完全显示」（.revealed）：停靠时立即成立；浮出时等淡入结束，收起时立即去掉。文件详情框只在它成立时弹出（fileCard.attach 的 ready）：
  // 成立的那一刻补弹指针所在的项（cardHook.recheck）或键盘刚选中的项（keyCard）。
  let shownTimer = 0,
    cardHook: FileCardHook | null = null,
    keyCard: Page | null = null; // 键盘选中、等列表完全显示后再弹详情框的那一项（页对象）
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
  // 「固定」切换之后（deckview.ts）：收起浮出的状态，按新的布局重画。
  function pin(): void {
    unbox();
    peek.want(false, 0);
    dock();
    settle();
    requestAnimationFrame(() => paintRows());
  }
  // 列表的矩形（指针移动时用）：尺寸或布局变了才重取，平时不读布局。
  let sideBox: DOMRect | null = null;
  const unbox = (): void => {
    sideBox = null;
  };
  const sideSize = new ResizeObserver(unbox);
  sideSize.observe(side);
  // 指针移动（deckview.ts 在面板上转发）：靠近右缘或停在浮出的列表上时浮出，否则收起；band（指针在功能栏的高度范围内）时右缘不触发。
  // over(e)：列表已浮出（或停靠）且指针在它上面。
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

  // ---- 行
  let items: QueueItem[] = [],
    flat: DeckListRow<QueueItem>[] = [], // 行：{head: 书} | {item, i}
    at: number[] = [], // 第 i 项所在的行号
    sel = -1, // 选中项（悬停与键盘共用）
    hovering = false,
    scrolled = 0; // 用户上次滚动列表的时间
  const card = ctx.fileCard.thumbed();
  // 行元素（空的，内容由 paintRows 的 fill 写入；vrows 会把滚出范围的行留作备用）。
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
  // 标记位：有书签时是缩略图的书签角标（ctx.marks.badge，只有图标、不带数量），没有时是类型图标；情况变了才重建。
  function marks(slot: HTMLElement, it: QueueItem): void {
    const mark = it.marks !== 'none',
      k = mark ? it.marks : it.kind;
    if (slot.dataset.marks === k) return;
    slot.dataset.marks = k;
    slot.classList.toggle('marked', mark);
    slot.replaceChildren(mark ? ctx.marks.badge({ n: 1 }) : icon(it.kind === 'audio' ? 'music' : 'film'));
  }
  // 行上的按钮（叠在行的右端）：鼠标点击不夺焦点；文字随 deckview.ts 的 labels()（data-label）更新。
  function rowButton(name: string, id: string, label: string, action: () => void): HTMLButtonElement {
    const b: HTMLButtonElement = keepFocus(ctx.iconButton(name, t(label), action, 'deck-ib'));
    b.dataset.id = id;
    b.dataset.label = label;
    return b;
  }
  // 书名小标题（列表跨多本书时）：行尾的「整本书置顶」「整本书置底」作用于这一段（r.item 为这一段的第一项）。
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
  // 小标题与项的名称随它指的书、页换（备用的行带着上一次的内容）。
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
  // 带时间范围的项在文件名后显示范围（core/playlist.ts rangeText），没有范围的不占位。
  function itemRange(r: ItemRowEl, page: Page): void {
    const text = rangeText(page);
    if (r._rng.textContent !== text) r._rng.textContent = text;
    r.classList.toggle('ranged', !!text);
  }
  // 已在一端的置灰（占位）：first / last 为这一项（或这一段）已在最前 / 最后。
  function edges(r: DeckRowEl, first: boolean, last: boolean): void {
    if (r._top.disabled !== first) r._top.disabled = first;
    if (r._bottom.disabled !== last) r._bottom.disabled = last;
  }
  // 每项所在的一段（连续的同一本书的项）[from, to)：置顶 / 置底只在段内，小标题的按钮作用于整段。
  let runAt: ItemRun[] = [],
    books = 0;
  const headKey = (it: QueueItem): string => 'h:' + it.book.id + '\n' + it.page.name; // 小标题按它那一段的第一项指称（重排后同一段的小标题保留）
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
  // 行的键：小标题按它那一段的第一项指称，项按页对象。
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
          first = items[nextI], // 下一行的第一项（项）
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
      // 选中项在小标题之下时连小标题一起露出。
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
  // 键盘（deckview.ts 的按键）：↑ ↓ 移动选中项（收起时先弹出列表，一会儿没有操作再收起），Enter 播放它。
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

  // 当前曲目变了：列表跟过去（用户没在列表上悬停、刚滚动过时）。
  let lastTrack: Page | null = Q().track()?.page ?? null;
  function track(): void {
    const now = Q().track()?.page ?? null;
    relist();
    if (now === lastTrack) return;
    lastTrack = now;
    if (!hovering && Date.now() - scrolled > FOLLOW) requestAnimationFrame(() => reveal(false));
  }
  // 行上按钮的文字随 deckview.ts 的 labels()（data-label）更新。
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
    // 列表的概况（整理按钮的可用状态）：项数、书的本数。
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
