import { shownName, pageKind } from '../core/model.mjs';
import { norm } from '../core/match.mjs';
import { artRatio, knownRatio } from '../media/art.mjs';
import { layout, cell, range, near as nearest } from '../core/tilegrid.mjs';
import { vgrid } from '../ui/vgrid.mjs';
import { FOLD_TILE_FULL } from '../marks/list.mjs';
import { ikey, withFolds } from '../marks/listview.mjs';
import { say } from '../ui/dom.mjs';
import { extend } from '../core/lang.mjs';
// 全屏书架书签：阅读列表里各书的书签按书分组显示（网格或瀑布流），搜索作品名、文件名、书签名称，点击跳转（数据来自 ctx.shelfmarks）。
// 只为可见范围建分组与格子（ui/vgrid.mjs）：排布、滚动定位、键盘导航都按排布数据（core/tilegrid.mjs）计算，不对格子取矩形；
// 书签再多，节点数、读缩略图、视频书签截帧也只与可见范围成正比。
// 折叠（ctx.fold）生效时，所在页被折叠的书签不逐个显示：同一本书里连续的一串（搜索、过滤之后）合成一个带「已折叠」字样的折叠块
// （ctx.marks.foldItem，独占一行的矮横条），随 'fold' 重排；选中它按 Enter / 点击跳到这一串的第一个书签，它没有铅笔按钮与文件详情框。
// 整本（搜索、筛选之后剩下的项）都被折叠的书不再各占「组头 + 一条横条」：连续的若干本这样的书合成一组，组头「已折叠 · N 本书」，
// 组里每本书一格（普通格子的大小，按格子排布、放不下换行）：这本书的折叠块样式（一叠小图 + ×书签数）加书名（最多两行），点击 / Enter 跳到它的第一个书签；
// 只有一本时同样处理；部分被折叠的书保持现状（组内的横条）。
extend({
  ovFoldedBook: ['Folded · 1 book', '已折叠 · 1 本书', '折りたたみ · 1 冊', '접힘 · 1권'],
  ovFoldedBooks: ['Folded · {n} books', '已折叠 · {n} 本书', '折りたたみ · {n} 冊', '접힘 · {n}권'],
});
const MIN = 150,
  GAP = 4,
  SEC = 10, // 与 overview.css 一致：格子的最小宽度与间距；组头与格子之间、组的下边距
  MARGIN = 12; // 键盘选中项滚入视窗时离边缘的距离（.ov-item.sel 的 scroll-margin）
export function install(ctx, { sheet, sheets }) {
  const { t, fmt, make } = ctx;
  // ---- 全屏书架书签 ----
  // 显示模式（偏好 ovMarksView）：全图显示 / 填充都是等大的格子（比例同书签列表），书签图完整显示或等比放大裁剪（overview.css）；
  // 瀑布流：按缩略图自身比例在每组里逐列排布（还没读到比例的按默认比例，读到后重排，视窗里的内容不跳）；
  // 音频书签按音频的图的比例（书的封面图，没有封面时占位图的正方形，media/art.mjs artRatio）。
  // 按书分组并显示书名，当前书高亮。上下按排布找最近的一格。
  // all：打开时的全部书签 [{book, items, ents}]（按书分组，ents 为列表里的项）；搜索只在其中过滤后重排，不重新读取书架。
  // marks：当前结果里的项 [{book, x, end, n, key}]（n：位置文字里的序号；折叠块为 {book, fold: [项…], n, key}，整本被折叠的书那一格另有 cell: true）；
  // gl：当前结果的分组 [{book, n}]，整本被折叠的书的一组是 {key, folded: true, books, n}。
  let all = [],
    marks = [],
    gl = [],
    count = 0,
    msel = 0,
    mframe = 0,
    mfollow = false,
    headH = 0,
    mateId = null, // 选中项是生效区段的一项时，它的书签 id（两项一起高亮）
    prefer = null; // prefer：重建时保留的选中项 {book, id, end}
  const ratios = new Map(), // 书签图的比例（高 / 宽，瀑布流用）：项的键 → 比例，图加载后记下
    arts = new Map(), // 书 id → 音频的图的比例
    hays = new Map(); // 书签（list.mjs 的项）→ 搜索用的文字，本次打开期间有效
  const sm = () => ctx.shelfmarks,
    masonry = () => shelfSheet.mode() === 'masonry';
  const shelfSheet = sheet('shelfOverview', ['c', '['], 'ov-marks', {
    find: 'ovFindMarks',
    view: 'ovMarksView',
    setup(quiet) {
      const groups = sm()?.groups() || [];
      if (!groups.length) {
        if (!quiet) say(t(sm()?.emptyKey() ?? 'smEmpty'));
        return false;
      }
      shelfSheet.name.textContent = t('shelfmarks');
      shelfSheet.body.style.setProperty('--bm-ar', sm().ratio());
      all = groups.map(({ book, items }) => ({
        book,
        items,
        ents: ctx.marks.entries(items) ?? items.map((x) => ({ x, end: false })),
      }));
      hays.clear();
      const start = prefer ?? sm().start();
      prefer = null;
      build(start);
      return true;
    },
    show() {
      measure();
      relayout(false);
      mark(msel, false);
      mfollow = true;
      reveal(msel, 'center');
    },
    // 搜索词变化：保留仍在结果里的选中项，否则选中第一个结果；清空后回到当前位置附近的书签。
    filter() {
      const whole = !shelfSheet.filtered();
      build(whole ? sm().start() : at(msel));
      relayout(false);
      mark(msel, false);
      mfollow = true;
      reveal(msel, whole ? 'center' : 'nearest');
    },
    move(act) {
      const L = vg.layout,
        H = sc.clientHeight,
        to = {
          left: msel - 1,
          right: msel + 1,
          home: 0,
          end: marks.length - 1,
          up: L ? nearest(L, msel, -1, false, H) : msel,
          down: L ? nearest(L, msel, 1, false, H) : msel,
          pageUp: L ? nearest(L, msel, -1, true, H) : msel,
          pageDown: L ? nearest(L, msel, 1, true, H) : msel,
        }[act];
      mark(to);
      mfollow = true;
      reveal(msel, 'nearest');
      card(msel);
    },
    relayout() {
      keepView(relayout);
      reveal(msel, 'nearest');
    },
    hover(node) {
      const k = +node.dataset.k;
      if (k !== msel) {
        mfollow = false;
        mark(k);
      }
      card(k);
    },
    choose() {
      pick(msel);
    },
    cleanup() {
      ctx.fileCard.hide();
      cancelAnimationFrame(mframe);
      mframe = 0;
      vg.clear();
      shelfSheet.body.replaceChildren();
      all = [];
      marks = [];
      gl = [];
      hays.clear();
    },
  });
  const sc = shelfSheet.scroller,
    body = shelfSheet.body;
  // 匹配作品名（含原文件夹名）、书签所在文件和区段终点所在文件的文件名、书签名称；作品名命中即显示该作品的全部书签。
  function hayMark(book, x) {
    let h = hays.get(x);
    if (h != null) return h;
    const file = (i) => (i >= 0 && book.pages[i] ? shownName(book.pages[i]) : '');
    h = norm(
      [ctx.title(book), book.title ?? '', file(x.i), x.bm.end ? file(x.e) : '', ctx.marks.name(book, x.bm) ?? ''].join(
        ' ',
      ),
    );
    hays.set(x, h);
    return h;
  }
  // 第 k 项是哪一项：{book, id, end}（end：区段书签那一项），重建后据此找回选中项。
  const first = (m) => (m.fold ? m.fold[0] : m),
    at = (k) => (marks[k] ? { book: marks[k].book, id: first(marks[k]).x.bm.id, end: !!first(marks[k]).end } : null);
  // 按当前搜索词重建结果（只是数据，排布与格子在 relayout / 重画时），start 为要选中的项 {book, id, end}（打开时为最近书签，见 dock.mjs 的 start）。
  // 与书签列表相同，区段的起点和区段书签各是一项，按位置排序（ctx.marks.entries）；键盘导航把区段书签当作单独的一项，
  // 选中其中一项时两项一起高亮（.mate，区段配色），Enter / 空格或点击跳到选中的那一项。位置文字只数书签（区段书签显示它起点的序号）。
  function build(start) {
    const words = norm(shelfSheet.query()).split(' ').filter(Boolean),
      ks = shelfSheet.kinds(),
      on = words.length || ks.size;
    marks = [];
    gl = [];
    count = 0;
    // 类型按书签所在页的类型（媒体书签即所在的视频 / 音频）。
    const keep = (book, x) =>
      (!ks.size || ks.has(pageKind(book.pages[x.i] ?? { name: '' }))) &&
      (!words.length || ((h) => words.every((w) => h.includes(w)))(hayMark(book, x)));
    let shut = null; // 连续的整本被折叠的书所在的组
    for (const { book, items, ents } of all) {
      const pass = on ? new Set(items.filter((x) => keep(book, x))) : null;
      if (pass && !pass.size) continue;
      const own = new Map(); // 本组里各书签的序号（区段书签那一项沿用它起点的）
      for (const x of items) if (!pass || pass.has(x)) own.set(x.bm.id, ++count);
      const list = pass ? ents.filter((e) => pass.has(e.x)) : ents,
        tiles = withFolds(list, ctx.marks.hides?.(book));
      if (tiles.length === 1 && tiles[0].fold) {
        if (!shut) gl.push((shut = { key: 'folded:' + book.id, folded: true, books: [], n: 0 }));
        shut.books.push(book);
        shut.n++;
        marks.push({
          book,
          fold: tiles[0].fold,
          n: own.get(tiles[0].fold[0].x.bm.id),
          key: ikey(book, tiles[0]),
          cell: true,
        });
        continue;
      }
      shut = null;
      gl.push({ book, n: tiles.length });
      for (const e of tiles) {
        if (e.fold) marks.push({ book, fold: e.fold, n: own.get(e.fold[0].x.bm.id), key: ikey(book, e) });
        else marks.push({ book, x: e.x, end: e.end, n: own.get(e.x.bm.id), key: ikey(book, e) });
      }
    }
    const is = (e) => e.x.bm.id === start.id && !!e.end === !!start.end;
    msel = Math.max(
      0,
      marks.findIndex((m) => !!start && m.book === start.book && (m.fold ? m.fold.some(is) : is(m))),
    );
    shelfSheet.none(!marks.length);
  }
  // 组头的高度（字号决定，各组相同）：打开时量一次。
  function measure() {
    const probe = make('section', 'ov-sec'),
      head = make('div', 'ov-sec-head');
    head.append(make('strong', '', 'A'), make('span', '', '1'));
    probe.append(head);
    probe.style.visibility = 'hidden';
    body.append(probe);
    headH = head.offsetHeight;
    probe.remove();
  }
  const isAudio = (m) => {
    if (!m.x) return false;
    const i = m.end ? m.x.e : m.x.i;
    return i >= 0 && pageKind(m.book.pages[i]) === 'audio';
  };
  const ratioOf = (m) => ratios.get(m.key) ?? (isAudio(m) ? (arts.get(m.book.id) ?? knownRatio(m.book)) : undefined);
  // 按当前宽度与显示模式排布（等大的格子或瀑布流），并补齐可见范围（paint 为 false 时由随后的滚动定位补齐）。
  function relayout(paint = true) {
    const m = masonry(),
      def = 1 / Number(sm()?.ratio() || 0.75);
    body.classList.toggle('masonry', m);
    vg.lay((w) =>
      layout(
        gl.map((g) => g.n),
        {
          width: w - 8, // .ov-marks 左右各 4px 内边距
          min: MIN,
          gap: GAP,
          ratio: def,
          pad: [0, 0, SEC, 0],
          head: headH + SEC,
          masonry: m ? (k) => ratioOf(marks[k]) : null,
          band: marks.some((x) => x.fold && !x.cell) ? (k) => !!marks[k]?.fold && !marks[k].cell : null,
          bandH: FOLD_TILE_FULL,
        },
      ),
    );
    if (paint) vg.paint();
  }
  const vg = vgrid({
    scroller: sc,
    space: body,
    sized: true,
    extra: 16, // .ov-marks 的下内边距
    gkey: (g) => gl[g].key ?? gl[g].book.id,
    group(g) {
      const sec = make('section', 'ov-sec'),
        head = make('div', 'ov-sec-head');
      head.append(make('strong'), make('span'));
      sec.append(head);
      return sec;
    },
    gplace(sec, g) {
      const { book, n, folded } = gl[g],
        [name, num] = sec.firstChild.children,
        text = folded ? (n === 1 ? t('ovFoldedBook') : fmt('ovFoldedBooks', { n })) : ctx.title(book),
        total = folded ? '' : String(n);
      sec.classList.toggle('current', !folded && book === ctx.current);
      if (name.textContent !== text) name.textContent = text;
      if (num.textContent !== total) num.textContent = total;
    },
    ikey: (k) => marks[k]?.key ?? null,
    item: (k) => item(marks[k]),
    place(node, k) {
      node.dataset.k = k;
      const on = k === msel;
      if (node._on !== on) {
        node._on = on;
        node.classList.toggle('sel', on);
        node.setAttribute('aria-selected', String(on));
      }
      node.classList.toggle('mate', !!mateId && !node.dataset.fold && node.dataset.id === mateId);
    },
    keep: () => [msel],
    drop: (node) => ctx.marks.release?.(node),
  });
  function item(m) {
    if (m.fold) {
      const node = m.cell
        ? ctx.marks.foldItem(m.book, m.fold, 'ov-item ov-fold ov-foldbook', false, ctx.title(m.book))
        : ctx.marks.foldItem(m.book, m.fold, 'ov-item ov-fold', true);
      node.setAttribute('role', 'option');
      return node;
    }
    const { book, x, end } = m,
      node = make(
        'div',
        'ov-item ov-mark' + (x.live ? (end ? ' sec-end' : ' sec-start') : '') + (end && !x.live ? ' off' : ''),
      ),
      img = make('img'),
      i = end ? x.e : x.i;
    img.alt = '';
    img.draggable = false;
    node.dataset.id = x.bm.id;
    if (end) node.dataset.end = '';
    node.setAttribute('role', 'option');
    label(node, book, x, end);
    img.onload = () => {
      const r = Math.min(2.5, Math.max(0.4, img.naturalHeight / img.naturalWidth));
      if (ratios.get(m.key) === r) return;
      if (ratios.size > 50000) ratios.clear();
      ratios.set(m.key, r);
      if (masonry()) markSchedule();
    };
    node.append(img, make('span', 'ov-n', i >= 0 ? String(i + 1) : ''));
    if (isAudio(m)) {
      node.classList.add('ov-audio');
      artFit(book);
    }
    // 画面（视频为书签时间点的画面，懒生成；音频为音频的图）、类型角标、区段标记、名称（bookmarks.mjs）。
    ctx.marks.face(node, img, book, x, end);
    // 铅笔按钮：就地重命名（与 F2 相同）。
    node.append(ctx.iconButton('pencil', t('bmRename'), () => rename(node), 'bm-ren'));
    return node;
  }
  function label(node, book, x, end) {
    node.setAttribute(
      'aria-label',
      ctx.title(book) +
        ' · ' +
        (end
          ? t('secEnd') + ' · ' + (ctx.marks.where(book, x, true) ?? fmt('bmPage', { n: x.e + 1 }))
          : (ctx.marks.where(book, x) ?? fmt('bmPage', { n: x.i + 1 })) + (x.bm.end ? ' · ' + t('secStart') : '')),
    );
  }
  // 重命名选中的书签（F2 或铅笔按钮），改完后同一书签的两项都更新名称；焦点回到列表。改名期间这一格不回收（ui/vgrid.mjs）。
  function rename(node) {
    const m = marks[+node.dataset.k];
    if (!m || m.fold || !ctx.marks) return;
    if (+node.dataset.k !== msel) mark(+node.dataset.k);
    ctx.marks.edit(node, m.book, m.x.bm, () => {
      vg.each((o) => {
        const p = marks[+o.dataset.k];
        if (p?.x.bm === m.x.bm) {
          ctx.marks.named(o, p.book, p.x.bm);
          label(o, p.book, p.x, p.end);
        }
      });
      hays.delete(m.x);
      if (shelfSheet.dialog.open) shelfSheet.scroller.focus({ preventScroll: true });
    });
  }
  shelfSheet.dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'F2' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !marks[msel] || marks[msel].fold) return;
    e.preventDefault();
    e.stopPropagation();
    const node = vg.node(msel);
    if (!e.repeat && node) rename(node);
  });
  // 书架关闭后回到下面的全屏界面：全屏书签按书架的最新状态（移动、删除、筛选）重排并保留选中，焦点回到列表。
  ctx.shelf.addEventListener('close', () => {
    if (ctx.shelf.open) return;
    const s = sheets.find((o) => o.live());
    if (!s) return;
    if (s === shelfSheet) {
      prefer = at(msel);
      s.reload();
    }
    if (s.live()) s.scroller.focus({ preventScroll: true });
  });
  // 选中第 i 项（键盘、悬停共用）：选中样式与成对高亮在格子定位时按数据画上（之后才滚入可见范围的格子也带上）。
  function mark(i, paint = true) {
    if (!marks.length) {
      shelfSheet.pos.textContent = '';
      return;
    }
    msel = Math.max(0, Math.min(marks.length - 1, i));
    const m = marks[msel];
    mateId = m.x?.live ? m.x.bm.id : null;
    if (paint) vg.paint();
    shelfSheet.pos.textContent = shelfSheet.pos.title = fmt('bmN', { n: m.n, m: count }) + ' · ' + ctx.title(m.book);
  }
  // 把第 k 项滚入视窗：center 居中；nearest 已完整可见（含边距）就不动，否则贴近最近的一边。
  function reveal(k, how) {
    const L = vg.layout;
    if (L && marks[k]) {
      const c = cell(L, k),
        y = c.top + vg.offset,
        H = sc.clientHeight;
      if (how === 'center') sc.scrollTop = y + c.h / 2 - H / 2;
      else if (y - MARGIN < sc.scrollTop) sc.scrollTop = y - MARGIN;
      else if (y + c.h + MARGIN > sc.scrollTop + H) sc.scrollTop = y + c.h + MARGIN - H;
    }
    vg.paint();
  }
  // 重排时视窗里的内容不跳：以选中项（在视窗里时）或视窗里最上面的一项为锚，重排后保持它在视窗里的位置。
  function keepView(fn) {
    const L = vg.layout;
    if (!L || !marks.length) return fn();
    const top = sc.scrollTop - vg.offset,
      H = sc.clientHeight,
      inView = (q) => {
        const c = cell(L, q);
        return c.top + c.h > top && c.top < top + H;
      };
    let k = msel;
    if (!inView(k)) {
      const seen = range(L, top, top + H).items;
      k = seen.find((q) => cell(L, q).top >= top) ?? seen[0] ?? msel;
    }
    const off = cell(L, k).top - top;
    fn();
    if (vg.layout && marks[k]) {
      sc.scrollTop = cell(vg.layout, k).top + vg.offset - off;
      vg.paint();
    }
  }
  // 音频书签的比例：先用已知的，取到后（或封面换了）不同就重排。
  function artFit(book) {
    artRatio(ctx, book).then((r) => {
      const was = arts.get(book.id) ?? knownRatio(book);
      arts.set(book.id, r);
      if (was !== r && shelfSheet.dialog.open && masonry()) markSchedule();
    });
  }
  ctx.on('cover', (b) => {
    if (shelfSheet.dialog.open && marks.some((m) => m.book === b && isAudio(m))) {
      arts.delete(b.id);
      artFit(b);
    }
  });
  // 缩略图加载出真实比例后重排；键盘选中的项保持可见（读者自己滚动、悬停后不再干预）。
  function markSchedule() {
    if (!mframe)
      mframe = requestAnimationFrame(() => {
        mframe = 0;
        if (!shelfSheet.dialog.open) return;
        keepView(relayout);
        if (mfollow) reveal(msel, 'nearest');
      });
  }
  for (const type of ['wheel', 'pointerdown'])
    sc.addEventListener(
      type,
      () => {
        mfollow = false;
      },
      { passive: true },
    );
  // 宽度变了（窗口缩放）：列数随之变化，保持视窗里的内容重排。
  new ResizeObserver(() => {
    if (!shelfSheet.dialog.open || !vg.layout) return;
    if (body.clientWidth !== vg.width) markSchedule();
    else vg.paint();
  }).observe(sc);
  // 文件详情框：选中（悬停或键盘移动）的是视频、音频书签时弹出（区段书签那一项是区段书签那一端），其余收起；指针离开列表时收起。
  function card(k) {
    const m = marks[k],
      x = m?.x,
      end = !!m?.end,
      node = vg.node(k);
    const i = x ? (end ? x.e : x.i) : -1,
      page = i >= 0 ? m.book.pages[i] : null;
    if (node && page && pageKind(page) !== 'image')
      ctx.fileCard.show(node, { book: m.book, page, mark: { id: x.bm.id, end } });
    else ctx.fileCard.hide();
  }
  body.addEventListener('pointerleave', () => ctx.fileCard.hide());
  // 区段书签那一项跳到区段书签；折叠块跳到这一串的第一个书签（正文落在对应的折叠行上）。
  function pick(i) {
    const m = marks[i],
      e = m && first(m);
    if (!e || (e.end ? e.x.e : e.x.i) < 0) return;
    shelfSheet.close();
    sm()[e.end ? 'goEnd' : 'go'](m.book, e.x);
  }
  // 折叠规则变了：开着时按新的折叠结果重排，保留选中项（落进折叠块时选中折叠块）。
  ctx.on('fold', () => {
    if (!shelfSheet.live()) return;
    prefer = at(msel);
    shelfSheet.reload();
  });
  body.addEventListener('click', (e) => {
    if (e.target.closest('.bm-ren,.bm-edit')) return;
    const node = e.target.closest('.ov-mark,.ov-fold');
    if (node) pick(+node.dataset.k);
  });
  return shelfSheet;
}
