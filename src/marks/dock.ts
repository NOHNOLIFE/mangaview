import type { Book, BookId } from '../types/model.ts';
import type { SyncPrefKey } from '../types/prefs.ts';
import type { Ctx } from '../types/ctx.ts';
import type { CrossMarkItem, FoldGroup, FoldedEntry, MarkItem, MarkRef } from './types.ts';
import type { MarksShared } from './bookmarks.ts';
import type { GridItemRef } from './listview.ts';
import { cached, crossFolds, key } from './list.ts';
import { markGrid, isNear, ikey, jumped } from './listview.ts';
import { layout, cell, groupOf, CELL_MIN, SIDE_MIN } from '../core/tilegrid.ts';
import { openDialog, setLabel } from '../ui/dom.ts';
import { toggle as _toggle } from '../panels/settings.ts';
import { addToolButton as _addToolButton } from '../reader/toolbar.ts';
import { atEdge } from '../reader/edge.ts';
import { virtMark } from '../ui/virtmark.ts';

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const toggle = _toggle as (
  ctx: Ctx,
  opts: {
    id: SyncPrefKey;
    group: string;
    label: string;
    hint?: string;
    def?: boolean;
    apply?: (on: boolean) => void;
  },
) => void;
const addToolButton = _addToolButton as (opts: {
  act: string;
  icon: string;
  label: string;
  before?: string;
  after?: string;
  pressed?: boolean;
}) => HTMLButtonElement;

type FadeAsideEl = HTMLElement & { fadeTimer?: ReturnType<typeof setTimeout> };
interface BookDockGroup {
  key: string;
  cross?: false;
  book: Book;
  books?: undefined;
  n: number;
  ents: FoldedEntry<MarkItem>[] | null;
}
interface CrossDockGroup {
  key: string;
  cross: true;
  book: Book;
  books: Book[];
  n: 1;
  ents: [FoldGroup<CrossMarkItem>];
}
type DockGroup = BookDockGroup | CrossDockGroup;

// 书架书签栏（左侧，常驻或左缘弹出）：按阅读列表（ctx.readingList：书架页当前页签 + 筛选 + 书的顺序）集中显示各书的书签、标出最近书签（core/recent.ts）、跨书跳转，以及供全屏书架书签用的 ctx.shelfmarks。
// 列表只为可见范围建分组与格子（ui/vgrid.ts，排布 core/tilegrid.ts）：书签再多，节点数、读缩略图也只与可见范围成正比；
// 切书只改高亮（当前书、最近书签）并定位；阅读位置变化（正文滚动、媒体的播放时间）时当前标记跟随，只改前后两个格子，它不在可见范围时列表滚过去（follow）；
// 增删改书签与 'books' 只重算排布、更新可见范围；各书整理好的书签按书缓存。
// 折叠（ctx.fold）生效时，所在页被折叠的书签不逐个显示：各书的书签首尾相接当作一条长列表，任何一段连续被折叠的书签合成一个折叠块
// （tile.ts 的 foldItem，占一格；list.ts 的 crossFolds）：一段只在一本书里的留在该书的分组里；跨了书的独立成组、不属于任何一本书
// （整本都在这一段里的书不再有自己的分组，没有书名小标题，无论多少本只占一格），小图取这一段前几个书签所在的页（可来自不同的书）。随 'fold' 重排；点击它跳到这一串的第一个书签；
// 当前标记落在折叠块里时高亮折叠块；F / Enter 跨书跳转时跳过被折叠的书签。
// 虚拟书的分组（没有书名小标题）在左上角带实底角标（ui/virtmark.ts，样式 ui/virtmark.css）。
const DWELL = 150; // 与右侧缩略图栏（reader/panel.ts）一致；边缘触发区的距离见 reader/edge.ts 的 atEdge
// 分组的排布，与 bookmarks.css 的 .sm-book 一致：格子无缝拼接（同缩略图栏：组没有内边距、格子之间没有间距），格子的最小宽度
// （106px：栏窄于两列所需的宽度时是一列），组间距。
const PAD = 0,
  CELL = CELL_MIN,
  GAP = 0,
  SPACE = 6;
// 左右两侧栏拖宽度的共同下限 SIDE_MIN 与格子最小宽度 CELL_MIN 在 core/tilegrid.ts；已保存的更小的宽度读入时夹到它（width）。
export function install(ctx: Ctx, S: MarksShared): void {
  const { main, t, make } = ctx;
  // 书架书签：开关打开后在左侧常驻一列（正文让出宽度），按阅读列表的顺序集中显示列表里所有书的书签。
  // 悬停不跳转，点击才跳转（可跨书）；此时短按 F / Enter（Shift 反向）也按这个列表跳到下一个书签，必要时切换书。
  const dock: FadeAsideEl = make('aside', 'sm-dock'),
    dockHead = make('div', 'sm-head'),
    dockList = make('div', 'sm-list'),
    dockSpace = make('div', 'sm-space'),
    dockGrip = make('div', 'sm-grip');
  // 头部是一个占满整行的块状按钮：打开全屏书架书签（overview.ts），按钮里有图标、文字和书签数；浮动时点开后先收起列表。没有书签时不可用。
  const dockOpen = ctx.iconButton(
      'overview',
      '',
      () => {
        if ((ctx.overview.shelfmarks as unknown as { open(): boolean }).open() && !pinned) float(false);
      },
      'side-open',
    ),
    dockLabel = make('span', 'side-title'),
    dockCount = make('span', 'count');
  dockOpen.append(dockLabel, dockCount);
  dock.id = 'shelfmarks';
  dock.hidden = true;
  dockGrip.setAttribute('role', 'separator');
  dockGrip.setAttribute('aria-orientation', 'vertical');
  dockGrip.tabIndex = 0;
  dock.append(dockHead, dockList, dockGrip);
  S.cards(dockList, { ready: () => ctx.settled(dock) }); // 浮出时淡入完成后才弹文件详情框
  byId('toolbar').before(dock);
  // 阅读列表里的书（书架页当前选中的页签 + 筛选，不含过期书），顺序与上一本 / 下一本相同。
  const shelfBooks = (): Book[] => ctx.readingList();
  // 书架上没有可显示的书签时的提示：书架页的筛选生效时，说明可能是筛选导致的（有清除筛选的接口时附一个按钮）；没有筛选才说书架上还没有书签。
  const emptyKey = (): string => (ctx.filtering() ? 'smFiltered' : 'smEmpty');
  function emptyNote(): HTMLParagraphElement {
    const p = make('p', 'bm-empty', t(emptyKey()));
    if (emptyKey() === 'smFiltered') {
      const b = make('button', 'link-btn', t('clearFilters'));
      b.onclick = () => {
        ctx.clearFilters();
        renderDock();
      };
      p.append(make('br'), b);
    }
    return p;
  }
  // 各书整理好的书签（list.ts 的 cached）：items 为列表里的项（按位置排序）。
  const marksOf = (book: Book) => cached(book);
  // 列表的数据：groups 为分组 [{key, book, n 项数, ents 这次重画取到的项（含折叠块）, cross, books}]：有书签的书各一组（book），
  // 折叠生效时另有跨书的折叠块（cross：独占一组，只有一项 {fold: 各项（带 .book）}，book 是第一项所在的书，books 是涉及的书）。
  // 排布只要各组的项数（书签数；折叠生效时先合并折叠块），项的内容到它进入可见范围时才取。
  // 最近书签那一项的序号在 lv.near。
  let groups: DockGroup[] = [],
    index = new Map<BookId, number>(), // 书 id → 书的分组序号
    crossOf = new Map<BookId, number[]>(); // 书 id → 含它的跨书折叠块的组序号（最多两个：书头一个、书尾一个；整本被折叠的在其中一个）
  const count = (book: Book): number => book.bookmarks.length;
  const at = (k: number): GridItemRef => {
    const L = lv.vg.layout!,
      g = groupOf(L, k),
      G = groups[g],
      ents = G.cross ? G.ents : (G.ents ??= marksOf(G.book).items);
    return { book: G.book, e: ents[k - L.groups[g].start] };
  };
  const lv = markGrid(S, {
    scroller: dockList,
    space: dockSpace,
    withBook: true,
    at,
    gkey: (g) => groups[g].key,
    group(g) {
      const section = make('section', 'sm-book');
      if (groups[g].cross) section.classList.add('sm-folds');
      else {
        section.dataset.book = groups[g].book.id;
        if (ctx.virtual.is(groups[g].book)) section.append(virtMark('virt-corner')); // 虚拟书的分组：左上角的实底角标（ui/virtmark.css）
      }
      return section;
    },
    gplace(section, g) {
      const G = groups[g],
        name = G.cross ? ctx.fmt('bmFoldedBooks', { n: G.ents[0].fold.length, m: G.books.length }) : ctx.title(G.book);
      if (section.getAttribute('aria-label') !== name) section.setAttribute('aria-label', name);
      section.classList.toggle('current', !G.cross && G.book === ctx.current);
    },
  });
  const vg = lv.vg;
  // 最近书签在列表里的序号（先找它所在书的分组，被折叠时可能在跨书折叠块里）。
  function locate(r: MarkRef | null): number {
    const L = vg.layout;
    if (!r || !L) return -1;
    const near = isNear(r),
      g = index.get(r.book.id);
    if (g != null) {
      const G = groups[g];
      if (!G.cross) {
        const j = (G.ents ??= marksOf(G.book).items).findIndex(near);
        if (j >= 0) return L.groups[g].start + j;
      }
    }
    for (const c of crossOf.get(r.book.id) ?? []) {
      const G = groups[c];
      if (G.cross && near(G.ents[0])) return L.groups[c].start;
    }
    return -1;
  }
  // 重画：按阅读列表重建数据、重算排布（等大的格子，列数按宽度，同 CSS 的 auto-fill），只为可见范围建格子；已建的格子内容没变就原样保留。
  function renderDock(): void {
    if (dock.hidden) return;
    if (S.editing(dockList)) return S.later(renderDock); // 正在就地改名：改完再重画
    const books = shelfBooks().filter((b) => b.bookmarks?.length);
    groups = ctx.fold.on
      ? crossFolds(
          books.map((book) => {
            const { items } = marksOf(book),
              hide = S.hides(book);
            return { book, items, hid: hide ? items.map(hide) : null };
          }),
        ).map(
          (g): DockGroup =>
            g.run
              ? {
                  key: ikey(g.run[0].book, { fold: g.run }),
                  cross: true,
                  book: g.run[0].book,
                  books: g.books,
                  n: 1,
                  ents: [{ fold: g.run }],
                }
              : { key: g.book.id, book: g.book, n: g.tiles.length, ents: g.tiles },
        )
      : books.map((book): BookDockGroup => ({ key: book.id, book, n: count(book), ents: null }));
    index = new Map();
    crossOf = new Map();
    groups.forEach((G, g) => {
      if (!G.cross) index.set(G.book.id, g);
      else
        for (const b of G.books) {
          if (!crossOf.has(b.id)) crossOf.set(b.id, []);
          crossOf.get(b.id)!.push(g);
        }
    });
    dock.setAttribute('aria-label', t('shelfmarks'));
    setLabel(dockGrip, t('smWidth'));
    setLabel(dockOpen, t('smOvOpen'));
    dockOpen.disabled = !books.some((b) => marksOf(b).items.some((x) => x.i >= 0));
    dockLabel.textContent = t('smOpenLabel');
    dockCount.textContent = String(books.reduce((n, b) => n + b.bookmarks.length, 0) || '');
    if (!dockOpen.isConnected) dockHead.append(dockOpen);
    dock.style.setProperty('--bm-ar', S.ratio());
    if (!groups.length) {
      vg.clear();
      dockList.replaceChildren(emptyNote());
      return;
    }
    if (!dockSpace.isConnected) dockList.replaceChildren(dockSpace);
    relay();
  }
  // 格子在下一帧建出（vg.soon）：随后的列表定位（reveal）先滚到位就只建那里的格子。
  function relay(): void {
    const ratio = 1 / (parseFloat(dock.style.getPropertyValue('--bm-ar')) || 0.75);
    vg.lay((w) =>
      layout(
        groups.map((g) => g.n),
        {
          width: w,
          min: CELL,
          gap: GAP,
          ratio,
          pad: [PAD, PAD, PAD, PAD],
          space: SPACE,
        },
      ),
    );
    if (vg.layout) lv.tier(vg.layout.w);
    markNear(false);
  }
  // 列表显示、改变宽度时重排；变高只补齐可见范围。
  new ResizeObserver(() => {
    if (dock.hidden || !vg.layout || !dockSpace.isConnected) return;
    if (dockSpace.clientWidth !== vg.width) relay();
    else vg.paint();
  }).observe(dockList);
  // 标出当前书的一组，以及最近书签（当前标记，.active；core/recent.ts：阅读位置之前最近的一项，本书前面没有时是列表里前面某本书的最后一项；
  // 只高亮最近的那一项）。只改样式，不滚动列表；最近书签不在可见范围时也建出它那一格（列表定位、F2 用）。
  function markDock(): void {
    jumped(); // 刚跳转（点书签、F / Enter）：最近书签的新格子播一次内光（listview.ts）
    if (!dock.hidden) markNear(false);
  }
  function markNear(now = true): void {
    if (dock.hidden || !vg.layout) return;
    lv.near = locate(S.nearest(shelfBooks));
    if (now) vg.paint();
    else vg.soon();
  }
  // 阅读位置变了（正文滚动、媒体的播放时间）：当前标记没变就什么都不做；变了只改前后两个格子，
  // 新的一项不在列表的可见范围内时把它滚到居中（reveal：用户正在浏览列表时不抢，只建出那一格）。
  function follow(): void {
    if (dock.hidden || !vg.layout) return;
    if (lv.mark(locate(S.nearest(shelfBooks)))) reveal();
  }
  S.dockThumbs = (keys) => {
    if (!dock.hidden) vg.refresh((el) => !!el._tk && keys.has(el._tk));
  };
  // 当前标记跟随阅读位置（书架书签栏与书签面板）：正文滚动，以及阅读位置所在的视频、音频的播放时间变化（播放、定位：
  // ctx.on('media', 'time')，由媒体元素的 timeupdate / seeked 经 media/driver.ts 转来，这里不另挂监听；换了当前曲目 'track'）时，
  // 节流到每 200ms 至多一次；两个列表都没显示时什么都不做。
  let nearTimer: ReturnType<typeof setTimeout> | 0 = 0;
  function moved(): void {
    if (!nearTimer && (!dock.hidden || !S.panel.hidden))
      nearTimer = setTimeout(() => {
        nearTimer = 0;
        follow();
        S.followPanel();
      }, 200);
  }
  main.addEventListener('scroll', moved, { passive: true });
  ctx.on('media', (why) => {
    if (why === 'time' || why === 'track') moved();
  });
  // 列表定位：切书、跳转书签、列表弹出 / 显示，以及当前标记跟随阅读位置变化后（follow）不在可见范围时，
  // 把当前标记（可能在前面某本书的一组里；没有时为当前书那一组）滚到居中；都没有则不动。
  // 用户正在浏览列表（指针在列表上，或刚手动滚动过）时不抢滚动位置；列表刚显示时（force）除外。只滚动列表本身，不影响正文。
  // 位置按排布数据算（不必等格子建出）。
  function reveal(force = false): void {
    const L = vg.layout;
    if (dock.hidden || !L) return;
    if (force || (!dock.matches(':hover') && !lv.browsing())) {
      const curId = ctx.current?.id,
        g = curId != null ? (index.get(curId) ?? crossOf.get(curId)?.[0]) : undefined,
        box = lv.near >= 0 ? cell(L, lv.near) : g != null ? { top: L.groups[g].y, h: L.groups[g].h } : null;
      if (box) lv.center(box.top, box.h);
    }
    vg.paint();
  }
  dockList.addEventListener('click', (e) => {
    const target = e.target as Element | null;
    if (target?.closest('.bm-del,.bm-ren,.bm-edit')) return;
    // 点哪项跳到哪里；折叠块跳到这一串的第一个书签（data-id）。
    const it = S.itemOf(target);
    if (!it?.book || it.gone) return;
    const x = cached(it.book).items.find((x) => x.bm.id === it.id);
    if (x && x.i >= 0) S.goTo(it.book, x);
    main.focus();
  });
  dock.addEventListener('contextmenu', (e) => e.preventDefault());
  // 与右侧缩略图栏相同：默认不常驻，鼠标贴近左缘稍作停留即浮动弹出，离开后淡出收起；常驻时停靠在左侧，正文让出宽度。
  ctx.prefs.add('shelfmarks', false); // 布局类偏好：书架书签栏是否常驻、宽度，各窗口各用各的
  ctx.prefs.add('shelfmarksWidth', 260);
  let pinned = ctx.get('shelfmarks') === true;
  const pressed = (): void =>
    document.querySelector('#bar [data-act="shelfmarks"]')?.setAttribute('aria-pressed', String(pinned));
  // later：安装时先只定好开合状态，格子等其他模块（如封面 ctx.coverBg）都装好后再建（复用的格子不会再补画）。
  function setDock(pin: boolean, later = false): void {
    pinned = pin;
    dock.classList.toggle('floating', !pin);
    document.body.classList.toggle('shelfmarks', pin);
    pressed();
    if (pin) {
      clearTimeout(dock.fadeTimer);
      dock.classList.remove('leaving');
      dock.hidden = false;
    } else dock.hidden = true;
    const show = (): void => {
      renderDock();
      reveal(true);
    };
    if (later) queueMicrotask(show);
    else show();
  }
  function float(open: boolean): void {
    if (pinned) return;
    const was = !dock.hidden;
    ctx.fade(dock, open);
    if (open && !was) {
      renderDock();
      reveal(true);
    }
  }
  addToolButton({ act: 'shelfmarks', icon: 'shelfmarks', label: 'shelfmarks', before: 'preview', pressed: true });
  ctx.actions.shelfmarks = () => {
    ctx.put('shelfmarks', !pinned);
    setDock(!pinned);
  };
  let edgeTimer: ReturnType<typeof setTimeout> | 0 = 0;
  const cancelEdge = (): void => {
    clearTimeout(edgeTimer);
    edgeTimer = 0;
  };
  document.addEventListener('pointermove', (e) => {
    const near =
      e.pointerType === 'mouse' &&
      !e.buttons &&
      !pinned &&
      atEdge('left', e) &&
      !ctx.showing(dock) &&
      !openDialog() &&
      ctx.get('edgeLeft');
    if (!near) cancelEdge();
    else if (!edgeTimer)
      edgeTimer = setTimeout(() => {
        edgeTimer = 0;
        if (!pinned && !openDialog()) float(true);
      }, DWELL);
    // 与右侧缩略图栏相同的兜底：在静止的指针下弹出后没有 pointerleave，指针离开列表和左缘即收起。
    if (
      e.pointerType === 'mouse' &&
      !pinned &&
      !resizing &&
      ctx.showing(dock) &&
      !atEdge('left', e) &&
      !dock.contains(e.target as Node | null)
    )
      float(false);
  });
  document.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget) cancelEdge();
  });
  dock.addEventListener('pointerleave', () => {
    if (!pinned && !resizing) float(false);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pinned && !S.editing(dock)) float(false);
  });
  ctx.on('books', renderDock);
  ctx.on('fold', renderDock); // 折叠规则变了：折叠块重新合并
  ctx.shelf.addEventListener('close', renderDock); // 在书架页移动、删除书目后同步
  // 拖动右缘或用左右方向键调整宽度，与右侧缩略图栏的拖动条一致。
  const width = (v: number): number => {
    const w = Math.round(Math.max(SIDE_MIN, Math.min(innerWidth * 0.45, v)));
    document.documentElement.style.setProperty('--sm-w', w + 'px');
    return w;
  };
  width(ctx.get('shelfmarksWidth'));
  let resizing = false;
  dockGrip.onpointerdown = (e) => {
    if (e.button !== 0) return;
    resizing = true;
    dockGrip.setPointerCapture(e.pointerId);
  };
  dockGrip.onpointermove = (e) => {
    if (resizing) width(e.clientX);
  };
  dockGrip.onlostpointercapture = () => {
    resizing = false;
    ctx.put('shelfmarksWidth', width(dock.offsetWidth));
    renderDock();
  };
  dockGrip.onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      ctx.put('shelfmarksWidth', width(dock.offsetWidth + (e.key === 'ArrowRight' ? 16 : -16)));
    }
  };
  setDock(pinned, true);
  // 供全屏书架书签（overview.ts）使用：有效书签按书分组、跳转、缩略图 key、显示比例，以及打开时默认选中的书签。
  ctx.shelfmarks = {
    groups: () =>
      shelfBooks()
        .filter((book) => book.bookmarks?.length)
        .map((book) => ({ book, items: marksOf(book).items.filter((x) => x.i >= 0) }))
        .filter((g) => g.items.length),
    go: S.goTo,
    thumbKey: key,
    ratio: S.ratio,
    emptyKey,
    // 最近书签 {book, id}（全屏书架书签的 cur，与书架书签列表的当前标记相同），没有为 null。
    nearest: () => S.nearest(shelfBooks),
    // 打开时选中最近书签 {book, id}（与书架书签列表的当前标记相同）；没有时选中当前书的第一个书签，当前书也没有为 null。
    start() {
      const book = ctx.current;
      if (!book) return null;
      const r = S.nearest(shelfBooks);
      if (r) return r;
      const first = cached(book).items.find((x) => x.i >= 0);
      return first ? { book, id: first.bm.id } : null;
    },
  };
  toggle(ctx, { id: 'edgeLeft', group: 'edge', label: 'smEdgeLeft' });
  Object.assign(S, {
    dock,
    renderDock,
    markDock,
    reveal,
    shelfBooks,
    emptyKey,
    pinned: () => pinned,
  } satisfies Partial<MarksShared>);
}
