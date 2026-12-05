import type { Book, BookId } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { CrossMarkItem, FoldGroup, FoldedEntry, MarkItem, MarkRef } from './types.ts';
import type { MarksShared } from './bookmarks.ts';
import type { GridItemRef } from './listview.ts';
import { cached, crossFolds, key } from './list.ts';
import { markGrid, isNear, ikey, jumped } from './listview.ts';
import { layout, cell, groupOf, CELL_MIN, SIDE_MIN } from '../core/tilegrid.ts';
import { openDialog, setLabel } from '../ui/dom.ts';
import { toggle } from '../panels/settings.ts';
import { addToolButton } from '../reader/toolbar.ts';
import { atEdge } from '../reader/edge.ts';
import { virtMark } from '../ui/virtmark.ts';

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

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

const DWELL = 150; // 与右侧缩略图栏保持一致的边缘悬停延迟（ms）
const PAD = 0,
  CELL = CELL_MIN,
  GAP = 0,
  SPACE = 6;
export function install(ctx: Ctx, S: MarksShared): void {
  const { main, t, make } = ctx;
  const dock: FadeAsideEl = make('aside', 'sm-dock'),
    dockHead = make('div', 'sm-head'),
    dockList = make('div', 'sm-list'),
    dockSpace = make('div', 'sm-space'),
    dockGrip = make('div', 'sm-grip');
  const dockOpen = ctx.iconButton(
      'overview',
      '',
      () => {
        if (ctx.overview.shelfmarks.open() && !pinned) float(false);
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
  const shelfBooks = (): Book[] => ctx.readingList();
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
  const marksOf = (book: Book) => cached(book);
  let groups: DockGroup[] = [],
    index = new Map<BookId, number>(),
    crossOf = new Map<BookId, number[]>(); // 最多两个：书头一个、书尾一个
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
        if (ctx.virtual.is(groups[g].book)) section.append(virtMark('virt-corner'));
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
        ).map((g): DockGroup =>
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
  new ResizeObserver(() => {
    if (dock.hidden || !vg.layout || !dockSpace.isConnected) return;
    if (dockSpace.clientWidth !== vg.width) relay();
    else vg.paint();
  }).observe(dockList);
  function markDock(): void {
    jumped();
    if (!dock.hidden) markNear(false);
  }
  function markNear(now = true): void {
    if (dock.hidden || !vg.layout) return;
    lv.near = locate(S.nearest(shelfBooks));
    if (now) vg.paint();
    else vg.soon();
  }
  function follow(): void {
    if (dock.hidden || !vg.layout) return;
    if (lv.mark(locate(S.nearest(shelfBooks)))) reveal();
  }
  S.dockThumbs = (keys) => {
    if (!dock.hidden) vg.refresh((el) => !!el._tk && keys.has(el._tk));
  };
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
  // 用户正在浏览列表时不抢滚动位置；刚显示时（force）除外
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
    const it = S.itemOf(target);
    if (!it?.book || it.gone) return;
    const x = cached(it.book).items.find((x) => x.bm.id === it.id);
    if (x && x.i >= 0) S.goTo(it.book, x);
    main.focus();
  });
  dock.addEventListener('contextmenu', (e) => e.preventDefault());
  ctx.prefs.add('shelfmarks', false); // 窗口级布局偏好，不跨窗同步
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
  ctx.on('fold', renderDock);
  ctx.shelf.addEventListener('close', renderDock); // 书架页可能移动或删除了书目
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
    nearest: () => S.nearest(shelfBooks),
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
