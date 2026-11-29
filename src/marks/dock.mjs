import { clipEnd } from '../core/model.mjs';
import { list, entries, folds, key, endKey, FOLD_TILE } from './list.mjs';
import { layout, cell, groupOf } from '../core/tilegrid.mjs';
import { vgrid } from '../ui/vgrid.mjs';
// 书架书签栏（左侧，常驻或左缘弹出）：按阅读列表（ctx.readingList：书架页当前页签 + 筛选 + 书的顺序）集中显示各书的书签、标出最近书签（core/recent.mjs）、跨书跳转，以及供全屏书架书签用的 ctx.shelfmarks。
// 列表只为可见范围建分组与格子（ui/vgrid.mjs，排布 core/tilegrid.mjs）：书签再多，节点数、读缩略图也只与可见范围成正比；
// 切书只改高亮（当前书、最近书签）并定位；阅读位置变化（正文滚动、媒体的播放时间）时当前标记跟随，只改前后两个格子，它不在可见范围时列表滚过去（follow）；
// 增删改书签与 'books' 只重算排布、更新可见范围；各书整理好的书签按书缓存。
// 折叠（ctx.fold）生效时，所在页被折叠的书签不逐个显示：同一本书里连续的一串合成一个折叠块（tile.mjs 的 foldItem，独占一行的矮横条），
// 随 'fold' 重排；点击它跳到这一串的第一个书签；当前标记落在折叠块里时高亮折叠块；F / Enter 跨书跳转时跳过被折叠的书签。
const DWELL = 150,
  BROWSE = 1500; // DWELL：与右侧缩略图栏（reader/panel.mjs）一致；边缘触发区的距离见 ctx.atEdge。BROWSE：手动滚动书架书签列表后这段时间内不自动定位
// 分组的排布，与 bookmarks.css 的 .sm-book 一致：格子无缝拼接（同缩略图栏：组没有内边距、格子之间没有间距），格子的最小宽度
// （106px：栏窄于两列所需的宽度时是一列），组间距。NARROW：格子不宽于它时用窄格子的样式（bookmarks.css 的 .bm-narrow）。
const PAD = 0,
  CELL = 106,
  GAP = 0,
  SPACE = 6,
  NARROW = 110;
// 左右两侧栏（这里与右侧缩略图栏 reader/panel.mjs）拖宽度的共同下限，只在这里定义：书架书签栏刚好放下一列最窄的格子——
// 格子 CELL + 列表右侧给调宽手柄留的 5px（bookmarks.css .sm-list）+ 细滚动条（约 10–11px）+ 右边框 1px（共 123px）。
// 已保存的更小的宽度读入时夹到它（width）。
export const SIDE_MIN = CELL + 5 + 11 + 1;
export function install(ctx, S) {
  const { main, t, fmt, notice, make } = ctx;
  // 书架书签：开关打开后在左侧常驻一列（正文让出宽度），按阅读列表的顺序集中显示列表里所有书的书签。
  // 悬停不跳转，点击才跳转（可跨书）；此时短按 F / Enter（Shift 反向）也按这个列表跳到下一个书签，必要时切换书。
  const dock = make('aside', 'sm-dock'),
    dockHead = make('div', 'sm-head'),
    dockList = make('div', 'sm-list'),
    dockSpace = make('div', 'sm-space'),
    dockGrip = make('div', 'sm-grip');
  // 头部是一个占满整行的块状按钮：打开全屏书架书签（overview.mjs），按钮里有图标、文字和书签数；浮动时点开后先收起列表。没有书签时不可用。
  const dockOpen = ctx.iconButton(
      'overview',
      '',
      () => {
        if (ctx.overview?.shelfmarks.open() && !pinned) float(false);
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
  const mate = S.cards(dockList, { ready: () => ctx.settled(dock) }); // 浮出时淡入完成后才弹文件详情框
  document.getElementById('toolbar').before(dock);
  // 阅读列表里的书（书架页当前选中的页签 + 筛选，不含过期书），顺序与上一本 / 下一本相同。
  const shelfBooks = () => ctx.readingList();
  // 书架上没有可显示的书签时的提示：书架页的筛选生效时，说明可能是筛选导致的（有清除筛选的接口时附一个按钮）；没有筛选才说书架上还没有书签。
  const emptyKey = () => (ctx.filtering?.() ? 'smFiltered' : 'smEmpty');
  function emptyNote() {
    const p = make('p', 'bm-empty', t(emptyKey()));
    if (emptyKey() === 'smFiltered' && ctx.clearFilters) {
      const b = make('button', 'link-btn', t('clearFilters'));
      b.type = 'button';
      b.onclick = () => {
        ctx.clearFilters();
        renderDock();
      };
      p.append(make('br'), b);
    }
    return p;
  }
  // 每本书整理好的书签（list.mjs 的 list 与 entries）按书缓存：页表与书签（含区段书签、位置）没变就沿用，重画不重新整理全部书的书签。
  // tiles：列表里的项（折叠生效时连续被折叠的合成折叠块，list.mjs 的 folds），各项是否被折叠也算进签名（fsig），变了才重新合并。
  const cache = new WeakMap();
  const sigOf = (bms) =>
    JSON.stringify(bms.map((b) => [b.id, b.name, b.t ?? b.f, b.end ? [b.end.name, b.end.t ?? b.end.f] : 0]));
  function marksOf(book) {
    const bms = book.bookmarks || [],
      sig = sigOf(bms);
    let c = cache.get(book);
    if (!c || c.pages !== book.pages || c.n !== book.pages.length || c.sig !== sig) {
      const items = list(book);
      cache.set(book, (c = { pages: book.pages, n: book.pages.length, sig, items, ents: entries(items) }));
    }
    const hide = S.hides(book),
      fsig = hide ? c.ents.map((e) => (hide(e) ? 1 : 0)).join('') : '';
    if (c.fsig !== fsig || !c.tiles) {
      c.fsig = fsig;
      c.tiles = fsig.includes('1') ? folds(c.ents, hide) : c.ents;
    }
    return c;
  }
  // 列表的数据：groups 为有书签的书 [{book, n 项数, ents 这次重画取到的项（含折叠块）}]，排布只要各组的项数（书签数 + 区段书签数；
  // 折叠生效时先合并折叠块），项的内容到它进入可见范围时才取。bands：折叠块的序号（排布里的横条）。
  // nearRef / near：最近书签 {book, id, end} 与它的序号（在折叠块里时是折叠块的序号；没有为 -1）。
  let groups = [],
    index = new Map(), // 书 id → 组序号
    bands = new Set(),
    nearRef = null,
    near = -1;
  const count = (book) => book.bookmarks.reduce((n, b) => n + (b.end ? 2 : 1), 0);
  const at = (k) => {
    const L = vg.layout,
      g = groupOf(L, k),
      G = groups[g],
      ents = (G.ents ??= marksOf(G.book).tiles);
    return { book: G.book, e: ents[k - L.groups[g].start] };
  };
  const match = (r) => (e) => e.x.bm.id === r.id && e.end === !!r.end;
  const vg = vgrid({
    scroller: dockList,
    space: dockSpace,
    gkey: (g) => groups[g].book.id,
    group(g) {
      const section = make('section', 'sm-book');
      section.dataset.book = groups[g].book.id;
      return section;
    },
    gplace(section, g) {
      const name = ctx.title(groups[g].book);
      if (section.getAttribute('aria-label') !== name) section.setAttribute('aria-label', name);
      section.classList.toggle('current', groups[g].book === ctx.current);
    },
    ikey(k) {
      const { book, e } = at(k),
        f = e?.fold?.[0];
      return e
        ? book.id + (f ? '/fold/' + f.x.bm.id + (f.end ? '/end' : '') : '/' + e.x.bm.id + (e.end ? '/end' : ''))
        : null;
    },
    isig(k) {
      const { book, e } = at(k);
      return e.fold ? S.foldSig(book, e.fold) : S.tileSig(book, e.x, true, e.end);
    },
    item(k) {
      const { book, e } = at(k);
      if (e.fold) {
        const el = S.foldItem(book, e.fold, 'bm-fold');
        el.style.height = FOLD_TILE + 'px';
        return el;
      }
      const el = S.tile(book, e.x, true, e.end);
      mate.apply(el);
      return el;
    },
    place: (el, k) => el.classList.toggle('active', k === near),
    keep: () => [near],
    drop: S.release,
  });
  // 最近书签在列表里的序号。
  function locate(r) {
    const g = r ? index.get(r.book.id) : undefined,
      L = vg.layout;
    if (g == null || !L) return -1;
    const G = groups[g],
      is = match(r),
      j = (G.ents ??= marksOf(G.book).tiles).findIndex((e) => (e.fold ? e.fold.some(is) : is(e)));
    return j < 0 ? -1 : L.groups[g].start + j;
  }
  // 重画：按阅读列表重建数据、重算排布（等大的格子，列数按宽度，同 CSS 的 auto-fill），只为可见范围建格子；已建的格子内容没变就原样保留。
  function renderDock() {
    if (dock.hidden) return;
    if (S.editing(dockList)) return S.later(renderDock); // 正在就地改名：改完再重画
    const books = shelfBooks().filter((b) => b.bookmarks?.length),
      folding = !!ctx.fold?.on;
    bands = new Set();
    let k = 0;
    groups = books.map((book) => {
      const ents = folding ? marksOf(book).tiles : null,
        n = ents ? ents.length : count(book);
      if (ents && ents !== marksOf(book).ents) ents.forEach((e, j) => e.fold && bands.add(k + j));
      k += n;
      return { book, n, ents };
    });
    index = new Map(books.map((b, g) => [b.id, g]));
    dock.setAttribute('aria-label', t('shelfmarks'));
    dockGrip.title = t('smWidth');
    dockGrip.setAttribute('aria-label', t('smWidth'));
    dockOpen.title = t('smOvOpen');
    dockOpen.setAttribute('aria-label', dockOpen.title);
    dockOpen.disabled = !books.some((b) => marksOf(b).items.some((x) => x.i >= 0));
    dockLabel.textContent = t('smOpenLabel');
    dockCount.textContent = books.reduce((n, b) => n + b.bookmarks.length, 0) || '';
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
  function relay() {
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
          band: bands.size ? (k) => bands.has(k) : null,
          bandH: FOLD_TILE,
        },
      ),
    );
    dockList.classList.toggle('bm-narrow', vg.layout?.w <= NARROW);
    markNear(false);
  }
  // 列表显示、改变宽度时重排；变高只补齐可见范围。
  new ResizeObserver(() => {
    if (dock.hidden || !vg.layout || !dockSpace.isConnected) return;
    if (dockSpace.clientWidth !== vg.width) relay();
    else vg.paint();
  }).observe(dockList);
  // 标出当前书的一组，以及最近书签（当前标记，.active；core/recent.mjs：阅读位置之前最近的一项，本书前面没有时是列表里前面某本书的最后一项；
  // 起点与区段书签各是一项，只高亮最近的那一项）。只改样式，不滚动列表；最近书签不在可见范围时也建出它那一格（列表定位、F2 用）。
  function markDock() {
    if (!dock.hidden) markNear(false);
  }
  function markNear(now = true) {
    if (dock.hidden || !vg.layout) return;
    nearRef = (ctx.current && S.nearest(shelfBooks())) || null;
    near = locate(nearRef);
    if (now) vg.paint();
    else vg.soon();
  }
  // 阅读位置变了（正文滚动、媒体的播放时间）：当前标记没变就什么都不做；变了只改前后两个格子，
  // 新的一项不在列表的可见范围内时把它滚到居中（reveal：用户正在浏览列表时不抢，只建出那一格）。
  function follow() {
    if (dock.hidden || !vg.layout) return;
    const r = (ctx.current && S.nearest(shelfBooks())) || null,
      k = locate(r);
    nearRef = r;
    if (k === near) return;
    vg.node(near)?.classList.remove('active');
    near = k;
    const el = vg.node(k);
    el?.classList.add('active');
    if (k >= 0 && (!el || !seen(k))) reveal();
  }
  // 第 k 项是否完整地在列表的可见范围内（按排布数据算）。
  function seen(k) {
    const { top, h } = cell(vg.layout, k),
      y = top + vg.offset;
    return y >= dockList.scrollTop && y + h <= dockList.scrollTop + dockList.clientHeight;
  }
  S.dockThumbs = (keys) => {
    if (!dock.hidden) vg.refresh((el) => keys.has(el._tk));
  };
  // 当前标记跟随阅读位置（书架书签栏与书签面板）：正文滚动，以及阅读位置所在的视频、音频的播放时间变化（播放、定位：
  // ctx.on('media', 'time')，由媒体元素的 timeupdate / seeked 经 media/driver.mjs 转来，这里不另挂监听；换了当前曲目 'track'）时，
  // 节流到每 200ms 至多一次；两个列表都没显示时什么都不做。
  let nearTimer = 0;
  function moved() {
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
  let browsedAt = -Infinity;
  for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart'])
    dockList.addEventListener(
      type,
      () => {
        browsedAt = performance.now();
      },
      { passive: true },
    );
  function reveal(force = false) {
    const L = vg.layout;
    if (dock.hidden || !L) return;
    if (force || (!dock.matches(':hover') && performance.now() - browsedAt >= BROWSE)) {
      const g = index.get(ctx.current?.id),
        { top, h } = near >= 0 ? cell(L, near) : g != null ? { top: L.groups[g].y, h: L.groups[g].h } : {};
      const y = top + vg.offset,
        H = dockList.clientHeight;
      if (top != null && (y < dockList.scrollTop || y + h > dockList.scrollTop + H))
        dockList.scrollTop = y - Math.max(0, (H - h) / 2);
    }
    vg.paint();
  }
  // 跳到某本书的某个书签；不是当前书时先打开那本书（select 会先恢复它的阅读位置，同一帧内再跳转）。
  function goShelf(book, x, end = false) {
    if (book !== ctx.current) ctx.select(book);
    if (ctx.current === book && S.starts()) (end ? S.goEnd : S.go)(x);
  }
  // 短按 F / Enter：当前书里位于屏幕中心之后的书签，没有则依次是后面各书的书签，最后回到列表开头。
  // d=-1（Shift）反向：屏幕中心之前的书签，没有则是前面各书的书签，最后回到列表末尾。
  // 当前书不在阅读列表里（被筛选掉、在别的页签里）时仍按本书内的书签循环。所在页被折叠的书签跳过（同 actions.mjs 的 next）。
  function nextShelf(d = 1) {
    const book = ctx.current,
      order = shelfBooks(),
      rank = new Map(order.map((b, i) => [b, i]));
    if (!rank.has(book)) return S.next(d);
    const all = order.flatMap((b) => list(b).map((x) => ({ ...x, book: b }))),
      valid = all.filter((x) => x.i >= 0),
      hides = new Map(),
      flat = valid.filter((x) => {
        if (!hides.has(x.book)) hides.set(x.book, S.hides(x.book));
        return !hides.get(x.book)?.({ x, end: false });
      });
    if (!flat.length) {
      notice(null, t(valid.length ? 'bmAllFolded' : all.length ? 'bmAllGone' : emptyKey()));
      return;
    }
    const s = S.starts();
    if (!s) return;
    let k = -1,
      found = false;
    if (S.repeat(book)) {
      const j = flat.findIndex((x) => x.bm.id === S.last.id);
      if (j >= 0) {
        k = j + d;
        found = true;
      }
    }
    if (!found) {
      const r = rank.get(book),
        c = S.cursor();
      k =
        d > 0
          ? flat.findIndex((x) => rank.get(x.book) > r || (x.book === book && c(x) > 0))
          : flat.findLastIndex((x) => rank.get(x.book) < r || (x.book === book && c(x) < 0));
    }
    const wrap = k < 0 || k >= flat.length;
    if (wrap) k = d > 0 ? 0 : flat.length - 1;
    const x = flat[k],
      moved = x.book !== book;
    goShelf(x.book, x);
    notice(
      null,
      wrap
        ? t(d > 0 ? 'bmWrap' : 'bmWrapBack')
        : fmt('bmN', { n: k + 1, m: flat.length }) + (moved ? ' · ' + clipEnd(ctx.title(x.book)) : ''),
    );
  }
  dockList.addEventListener('click', (e) => {
    if (e.target.closest('.bm-del,.bm-ren,.bm-edit')) return;
    const section = e.target.closest('.sm-book'),
      book = section && ctx.books.get(section.dataset.book);
    if (!book) return;
    // 点哪项跳到哪里：区段书签那一项跳到区段书签；折叠块跳到这一串的第一个书签（data-id / data-end）。
    const item = e.target.closest('.bm-item,.bm-fold'),
      end = !!item && 'end' in item.dataset;
    if (!item || item.classList.contains('gone')) return;
    const x = list(book).find((x) => x.bm.id === item.dataset.id);
    if (x && (end ? x.e >= 0 : x.i >= 0)) goShelf(book, x, end);
    main.focus();
  });
  dock.addEventListener('contextmenu', (e) => e.preventDefault());
  // 与右侧缩略图栏相同：默认不常驻，鼠标贴近左缘稍作停留即浮动弹出，离开后淡出收起；常驻时停靠在左侧，正文让出宽度。
  let pinned = ctx.get('shelfmarks', false) === true;
  const pressed = () =>
    document.querySelector('#bar [data-act="shelfmarks"]')?.setAttribute('aria-pressed', String(pinned));
  // later：安装时先只定好开合状态，格子等其他模块（如封面 ctx.coverBg）都装好后再建（复用的格子不会再补画）。
  function setDock(pin, later = false) {
    pinned = pin;
    dock.classList.toggle('floating', !pin);
    document.body.classList.toggle('shelfmarks', pin);
    pressed();
    if (pin) {
      clearTimeout(dock.fadeTimer);
      dock.classList.remove('leaving');
      dock.hidden = false;
    } else dock.hidden = true;
    const show = () => {
      renderDock();
      reveal(true);
    };
    if (later) queueMicrotask(show);
    else show();
  }
  function float(open) {
    if (pinned) return;
    const was = !dock.hidden;
    ctx.fade(dock, open);
    if (open && !was) {
      renderDock();
      reveal(true);
    }
  }
  ctx.actions.shelfmarks = () => {
    ctx.put('shelfmarks', !pinned);
    setDock(!pinned);
  };
  let edgeTimer = 0;
  const cancelEdge = () => {
    clearTimeout(edgeTimer);
    edgeTimer = 0;
  };
  document.addEventListener('pointermove', (e) => {
    const near =
      e.pointerType === 'mouse' &&
      !e.buttons &&
      !pinned &&
      ctx.atEdge('left', e) &&
      !ctx.showing(dock) &&
      !document.querySelector('dialog[open]') &&
      ctx.get('edgeLeft', true);
    if (!near) cancelEdge();
    else if (!edgeTimer)
      edgeTimer = setTimeout(() => {
        edgeTimer = 0;
        if (!pinned && !document.querySelector('dialog[open]')) float(true);
      }, DWELL);
    // 与右侧缩略图栏相同的兜底：在静止的指针下弹出后没有 pointerleave，指针离开列表和左缘即收起。
    if (
      e.pointerType === 'mouse' &&
      !pinned &&
      !resizing &&
      ctx.showing(dock) &&
      !ctx.atEdge('left', e) &&
      !dock.contains(e.target)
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
  const width = (v) => {
    const w = Math.round(Math.max(SIDE_MIN, Math.min(innerWidth * 0.45, v)));
    document.documentElement.style.setProperty('--sm-w', w + 'px');
    return w;
  };
  width(ctx.get('shelfmarksWidth', 260));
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
  // 供全屏书架书签（overview.mjs）使用：有效书签按书分组、跳转、缩略图 key、显示比例，以及打开时默认选中的书签。
  ctx.shelfmarks = {
    groups: () =>
      shelfBooks()
        .filter((book) => book.bookmarks?.length)
        .map((book) => ({ book, items: marksOf(book).items.filter((x) => x.i >= 0) }))
        .filter((g) => g.items.length),
    go: goShelf,
    goEnd: (book, x) => goShelf(book, x, true),
    thumbKey: key,
    endKey,
    ratio: S.ratio,
    emptyKey,
    // 打开时选中最近书签 {book, id, end}（与书架书签列表的当前标记相同）；没有时选中当前书的第一个书签，当前书也没有为 null。
    start() {
      const book = ctx.current;
      if (!book) return null;
      const r = S.nearest(shelfBooks());
      if (r) return r;
      const first = list(book).find((x) => x.i >= 0);
      return first ? { book, id: first.bm.id, end: false } : null;
    },
  };
  ctx.settings.push({
    id: 'edgeLeft',
    group: 'reading',
    label: 'smEdgeLeft',
    type: 'toggle',
    get: () => ctx.get('edgeLeft', true),
    set: (v) => ctx.put('edgeLeft', !!v),
  });
  Object.assign(S, { dock, renderDock, markDock, reveal, nextShelf, pinned: () => pinned });
}
