// 书籍列表的布局与焦点：显示模式（全图显示 / 填充为等大的格子，封面完整显示 / 裁剪铺满；瀑布流按封面比例）、绝对定位、只挂载可见范围附近的卡片（虚拟列表）、
// 选中的卡片（鼠标与键盘同一状态）与方向键导航。卡片内容见 card.ts，何时重画见 shelf.ts 的 draw。
// 图片化列表接入（{HiBako_H}/pwa/docs/guide/ui/tile-ui.md）：列表根 = 网格 .grid，档位 data-tier 在每次排版（place）里按列宽设一次（tilekit 的 setTier，不读 DOM 尺寸）；
// 悬停 / 键盘选中经 tilekit 的 hotTracker 委托在 .grid 上（一份监听，滚动与惯性中不更新，停下后核对一次），卡片的类 is-hot；
// 「选中的卡片」S.activeId（键盘焦点、Delete 与评分快捷键的对象）跟着悬停走，旧类 .active 仍标在它上面。键盘导航时悬停归键盘：
// 滚动停下后不会被静止的鼠标下经过的卡片抢走，鼠标真的动了（pointerover 的屏幕坐标变了）才还给鼠标。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId } from '../types/model.ts';
import type { TileMode } from '../types/prefs.ts';
import type { CardEl, SetActiveOptions, ShelfState } from './state.ts';
import { $ } from '../ui/dom.ts';
import { remove } from './remove.ts';
import { modeOf } from '../ui/viewmode.ts';
import { COVER_RATIO } from './bookcover.ts';
import { hotTracker, setTier } from '../ui/tilekit.ts';

interface Slot {
  x: number;
  y: number;
  w: number;
  h: number;
  i: number;
  col: number;
  row: number;
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;

export function install(ctx: Ctx, S: ShelfState): void {
  const { books, make, safe, get } = ctx,
    shelf = ctx.shelf as HTMLDialogElement,
    holder = byId<HTMLDivElement>('books');
  const card = (...a: Parameters<ShelfState['card']>) => S.card(...a);
  const fill = (...a: Parameters<ShelfState['fill']>) => S.fill(...a);
  const sig = (...a: Parameters<ShelfState['sig']>) => S.sig(...a);
  const ratioOf = (...a: Parameters<ShelfState['ratioOf']>) => S.ratioOf(...a);
  // ---- 列表：两种排法，都用绝对定位，只挂载可见范围附近的卡片，数千本书也只有几十个节点。
  // 网格（全图显示、填充）：等宽等高的单元格按行对齐，全图显示时封面完整显示（比例不同时留边），填充（默认）时裁切铺满；
  // 瀑布流：按封面比例，依次放进最短的一列，阅读顺序大体从左到右。
  // 卡片按书 id 复用：删除、移动、改名后只更新受影响的卡片，其余卡片和已加载的封面保持不动，位置变化以过渡移动。
  const MIN = 168,
    grid = make('div', 'grid'),
    empty = make('div', 'shelf-empty');
  grid.setAttribute('role', 'list');
  empty.hidden = true;
  holder.replaceChildren(grid, empty);
  let slots = new Map<BookId, Slot>(),
    columns: Book[][] = [],
    laidWidth = 0,
    moveTimer: ReturnType<typeof setTimeout> | number = 0,
    frame = 0;
  S.shown = [];
  S.activeId = null;
  const nodes = new Map<BookId, CardEl>(); // 书 id → 卡片节点（含已加载的封面）；不在可见范围的节点暂时摘下，超过上限时丢弃最早的
  const innerWidth = (): number => {
    const s = getComputedStyle(holder);
    return holder.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
  };
  // 显示模式：shelfDisplay，默认填充。
  function setViewMode(m: unknown): void {
    S.viewMode = modeOf(m, 'fill') as TileMode;
    grid.classList.toggle('fit', S.viewMode === 'fit');
  }
  setViewMode(get('shelfDisplay'));
  function place(animate = false): void {
    const w = innerWidth(),
      gap = w < 520 ? 10 : 16,
      cols = Math.max(2, Math.floor((w + gap) / (MIN + gap))),
      cw = (w - gap * (cols - 1)) / cols,
      hs = Array<number>(cols).fill(0),
      ch = Math.round(cw * COVER_RATIO),
      masonry = S.viewMode === 'masonry';
    slots = new Map();
    columns = Array.from({ length: cols }, () => []);
    laidWidth = w;
    setTier(grid, cw); // 档位变了才写；卡片内容摘要里带档位，下面的 mount(true) 会按新档位重填受影响的卡片
    S.shown.forEach((b, i) => {
      let k = 0;
      if (!masonry) k = i % cols;
      else for (let j = 1; j < cols; j++) if (hs[j] < hs[k] - 1) k = j;
      const h = masonry ? Math.round(cw * ratioOf(b)) : ch;
      slots.set(b.id, { x: k * (cw + gap), y: hs[k], w: cw, h, i, col: k, row: columns[k].length });
      columns[k].push(b);
      hs[k] += h + gap;
    });
    grid.style.height = Math.max(0, ...hs.map((h) => h - gap)) + 'px';
    clearTimeout(moveTimer);
    grid.classList.toggle('moving', animate);
    if (animate) moveTimer = setTimeout(() => grid.classList.remove('moving'), 420);
    mount(true);
  }
  function position(el: CardEl, s: Slot): void {
    el.style.translate = s.x + 'px ' + s.y + 'px';
    el.style.width = s.w + 'px';
    el.style.height = s.h + 'px';
    el.dataset.i = String(s.i);
    el.style.setProperty('--d', Math.min(s.i, 24) * 14 + 'ms');
  }
  function mount(check = false): void {
    if (!shelf.open) return;
    const top = holder.scrollTop - grid.offsetTop,
      h = holder.clientHeight,
      lo = top - h * 0.75,
      hi = top + h * 1.75,
      want = new Set<BookId>();
    for (const b of S.shown) {
      const s = slots.get(b.id);
      if (s && s.y + s.h >= lo && s.y <= hi) want.add(b.id);
    }
    if (S.activeId && slots.has(S.activeId)) want.add(S.activeId); // 焦点所在的卡片始终挂载
    // 移除含焦点的卡片会同步触发 blur / focusout，处理函数可能挪动节点，remove 随即抛 NotFoundError：先让焦点离开，再逐个移除。
    const gone = [...nodes].filter(([id, el]) => !want.has(id) && el.isConnected).map(([, el]) => el),
      act = document.activeElement;
    if (act instanceof HTMLElement && gone.some((el) => el.contains(act))) act.blur();
    for (const el of gone) if (el.isConnected) el.remove();
    for (const id of want) {
      const b = books.get(id);
      if (!b) continue; // 刚从内存删除、列表还没重画的书（删除时的确认框是异步的，期间可能滚动或调整大小）
      let el = nodes.get(id);
      if (!el) {
        el = card(b);
        nodes.set(id, el);
      } else if (check || !el.isConnected) {
        if (el._sig !== sig(b)) fill(el, b);
      }
      position(el, slots.get(id)!);
      if (!el.isConnected) grid.append(el);
    }
    if (nodes.size > 360)
      for (const [id, el] of nodes) {
        if (nodes.size <= 240) break;
        if (!el.isConnected) nodes.delete(id);
      }
  }
  holder.addEventListener(
    'scroll',
    () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          mount();
        });
    },
    { passive: true },
  );
  let relayout = 0;
  const relayoutSoon = (): void => {
    if (!relayout)
      relayout = requestAnimationFrame(() => {
        relayout = 0;
        if (shelf.open && S.shown.length) place();
      });
  };
  new ResizeObserver(() => {
    if (shelf.open && S.shown.length && Math.abs(innerWidth() - laidWidth) > 0.5) place();
  }).observe(holder);
  // ---- 焦点：同一时间只有一张“选中”的卡片。鼠标移到卡片上和键盘方向键移动是同一个状态，显示相同的书名、进度、标签和操作按钮。
  function mark(el: CardEl, on: boolean): void {
    if (on) S.tools?.(el); // 按钮层按需建（card.ts）
    el.classList.toggle('active', on);
    for (const x of el.querySelectorAll('button')) x.tabIndex = on ? 0 : -1;
  }
  // pointer：来自鼠标悬停（hotTracker 的 onHot）；其余（键盘、重画后接替焦点、打开书架）悬停归键盘。
  function setActive(
    id: BookId | null,
    { focus = false, scroll = null, pointer = false }: SetActiveOptions = {},
  ): void {
    const prev = S.activeId && S.activeId !== id ? nodes.get(S.activeId) : null;
    S.activeId = id ?? null;
    if (prev) mark(prev, false);
    if (!id || !slots.has(id)) return;
    if (scroll) reveal(id, scroll);
    else if (!nodes.get(id)?.isConnected) mount();
    const el = nodes.get(id);
    if (!el) return;
    mark(el, true);
    if (!pointer && (focus || scroll)) {
      kbd = null; // 先放开上一张键盘钉住的，才换得了
      inHot = true; // 悬停是我们自己设的，onHot 不必再回来选一次
      hot.set(el);
      inHot = false;
      kbd = el;
    }
    if (focus) el._pick.focus({ preventScroll: true });
  }
  function reveal(id: BookId, how: 'center' | 'nearest'): void {
    const s = slots.get(id);
    if (!s) return;
    const top = s.y + grid.offsetTop,
      h = holder.clientHeight,
      pad = 12;
    if (how === 'center') holder.scrollTop = top + s.h / 2 - h / 2;
    else if (top < holder.scrollTop + pad) holder.scrollTop = top - pad;
    else if (top + s.h > holder.scrollTop + h - pad) holder.scrollTop = top + s.h - h + pad;
    mount();
  }
  // 悬停：hotTracker 委托在列表根上（pointerover / pointerleave / focusin / focusout + 滚动容器的 scroll，共一份），不用 pointermove、不读布局；
  // 悬停到的卡片同时成为「选中的卡片」（键盘焦点落在它的 .pick 上，除非正在输入框或弹出层里打字）。
  // 钉住（不被别的卡片抢走）：键盘导航到的卡片 kbd、打开着「更多」菜单（.menu-open）或评分弹层的卡片；放开后经 S.unpin 回到指针所在的卡片。
  let kbd: CardEl | null = null, // 键盘导航到的卡片：鼠标真的动之前，滚动停下后的核对不会把悬停换给静止的鼠标下的卡片
    lastXY = '',
    inHot = false;
  const hot = hotTracker(grid, {
    tile: '.book',
    scroller: holder,
    pin: (el) => el === kbd || el.classList.contains('menu-open') || S.rating?.() === el.dataset.id,
    onHot(el) {
      if (!el || inHot) return;
      S.tools?.(el as CardEl);
      if (el.dataset.id === S.activeId && grid.contains(document.activeElement)) return;
      const ae = document.activeElement,
        typing = ae?.matches('input,select,textarea') || !!ae?.closest('[popover]');
      inHot = true;
      setActive(el.dataset.id ?? null, { focus: !typing, pointer: true });
      inHot = false;
    },
  });
  // 鼠标真的动了（屏幕坐标变了）才把悬停还给鼠标；滚动时浏览器补发的 pointerover 坐标不变，不算。捕获阶段，先于 hotTracker 自己的处理。
  grid.addEventListener(
    'pointerover',
    (e) => {
      if (e.pointerType !== 'mouse') return;
      const xy = e.screenX + ',' + e.screenY;
      if (xy !== lastXY) {
        lastXY = xy;
        kbd = null;
      }
    },
    true,
  );
  // 钉住的悬停放开后（菜单、评分弹层收起）：回到指针所在的卡片；指针已不在列表里就熄灭。
  S.unpin = () => {
    hot.refresh();
    const h = hot.hot;
    if (!grid.matches(':hover') && !h?.contains(document.activeElement)) hot.set(null); // 键盘焦点还在这张卡片里时保持（按钮要能收到焦点）
  };
  S.hot = hot;
  function beside(s: Slot, d: number): Book | null {
    const col = columns[s.col + d];
    if (!col) return null;
    const c = s.y + s.h / 2;
    let best: Book | null = null,
      dist = Infinity;
    for (const b of col) {
      const o = slots.get(b.id)!,
        x = Math.abs(o.y + o.h / 2 - c);
      if (x < dist) {
        dist = x;
        best = b;
      }
    }
    return best;
  }
  function near(col: Book[], y: number): Book | null {
    let best: Book | null = null,
      dist = Infinity;
    for (const b of col) {
      const o = slots.get(b.id)!,
        x = Math.abs(o.y - y);
      if (x < dist) {
        dist = x;
        best = b;
      }
    }
    return best;
  }
  grid.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !(e.target instanceof Element) || !e.target.closest('.book')) return;
    const s = S.activeId ? slots.get(S.activeId) : undefined;
    if (!s) return;
    let to: Book | null | undefined;
    switch (e.key) {
      case 'ArrowUp':
        to = columns[s.col][s.row - 1];
        break;
      case 'ArrowDown':
        to = columns[s.col][s.row + 1];
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        const d = e.key === 'ArrowLeft' ? -1 : 1;
        to = beside(s, d) ?? S.shown[s.i + d];
        break;
      }
      case 'PageUp':
      case 'PageDown':
        to = near(columns[s.col], s.y + (e.key === 'PageUp' ? -1 : 1) * holder.clientHeight * 0.85);
        break;
      case 'Home':
        to = S.shown[0];
        break;
      case 'End':
        to = S.shown.at(-1);
        break;
      case 'Delete': {
        e.preventDefault();
        const b = S.activeId ? books.get(S.activeId) : undefined;
        if (b && !e.repeat) safe(remove)(b);
        return;
      }
      default:
        return;
    }
    e.preventDefault();
    if (to) setActive(to.id, { focus: true, scroll: 'nearest' });
  });
  S.grid = grid;
  S.empty = empty;
  S.nodes = nodes;
  S.setViewMode = setViewMode;
  S.place = place;
  S.relayoutSoon = relayoutSoon;
  S.mark = mark;
  S.setActive = setActive;
}
