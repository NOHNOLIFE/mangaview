import { shownName, pageKind } from '../core/model.ts';
import { norm } from '../core/match.ts';
import { artRatio, knownRatio, artBook, ART_RATIO } from '../media/art.ts';
import { layout, cell, range, near as nearest } from '../core/tilegrid.ts';
import type { TileLayout } from '../core/tilegrid.ts';
import { vgrid } from '../ui/vgrid.ts';
import { crossFolds } from '../marks/list.ts';
import { ikey } from '../marks/listview.ts';
import { say } from '../ui/dom.ts';
import { virtMark, bookName } from '../ui/virtmark.ts';
import { slot, chip, setCur, setHot, setTier, tileButton } from '../ui/tilekit.ts';
import type { Book, BookId } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { BookMarkGroup, MarkItem, MarkRef } from '../marks/types.ts';
import type { OverviewSheet, SheetKit } from './overview-sheet.ts';

interface FoldMarkItem extends MarkItem {
  book?: Book;
}
interface FoldTileEntry {
  fold: MarkItem[];
}
type CrossFoldGroup =
  | { book: Book; tiles: Array<MarkItem | FoldTileEntry>; run?: undefined }
  | { run: Array<MarkItem & { book: Book }>; books: Book[] };
interface MarkEntry {
  book: Book;
  x?: MarkItem;
  fold?: FoldMarkItem[];
  n: number;
  key: string;
}
type GroupEntry =
  | { book: Book; n: number; cross?: undefined; key?: undefined }
  | { key: string; cross: true; books: Book[]; n: number; book?: undefined };
type MarkNode = HTMLElement & { _on?: boolean; _cur?: boolean };

const hit = (target: EventTarget | null, sel: string): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>(sel) : null;
// 全屏书架书签：阅读列表里各书的书签按书分组显示（网格或瀑布流），搜索作品名、文件名、书签名称，点击跳转（数据来自 ctx.shelfmarks）。
// 只为可见范围建分组与格子（ui/vgrid.ts）：排布、滚动定位、键盘导航都按排布数据（core/tilegrid.ts）计算，不对格子取矩形；
// 书签再多，节点数、读缩略图、视频书签截帧也只与可见范围成正比。
// 折叠（ctx.fold）生效时，所在页被折叠的书签不逐个显示：各书的书签（搜索、过滤之后）首尾相接，任何一段连续被折叠的合成一个折叠块
// （list.ts 的 crossFolds、ctx.marks.foldItem，与普通书签一样占一格），随 'fold' 重排；选中它按 Enter / 点击跳到这一串的第一个书签，
// 它没有铅笔按钮与文件详情框。一段只在一本书里的留在该书的分组里；跨了书的（含连续多本整本被折叠的书）独立成组、没有书名小标题，
// 无论多少本只占一格，整本都在其中的书没有自己的分组。虚拟书的分组小标题里，书名前带它的标识（ui/virtmark.ts）。
// 格子（图片化列表，规则见 {HiBako_H}/pwa/docs/guide/tile-ui.md，full 轮廓）：根 .ov-item.ov-mark 同时是 .tile（格子内容见 marks/tile.ts 的 face）；选中项（鼠标悬停与键盘共用，.sel）= hot（白环，不缩放）；
// 打开时的最近书签（ctx.shelfmarks.nearest，与书架书签栏的当前标记相同）= cur（强调色环）；BL 槽 = 书签所在页的页码（l 档、hot / cur 时出现）；TR 槽 = 改名按钮。
// 档位由列表根（.ov-marks）的 data-tier 决定，每次排布后按格子宽度切一次。
const MIN = 150,
  GAP = 4,
  SEC = 10, // 与 overview.css 一致：格子的最小宽度与间距；组头与格子之间、组的下边距
  MARGIN = 12; // 键盘选中项滚入视窗时离边缘的距离（reveal）
export function install(ctx: Ctx, { sheet, sheets }: SheetKit): OverviewSheet {
  const { t, fmt, make } = ctx;
  // ---- 全屏书架书签 ----
  // 显示模式（偏好 ovMarksView）：全图显示 / 填充都是等大的格子（比例同书签列表），书签图完整显示或等比放大裁剪（overview.css）；
  // 瀑布流：按缩略图自身比例在每组里逐列排布（还没读到比例的按默认比例，读到后重排，视窗里的内容不跳）；
  // 音频书签按音频的图的比例（书的封面图，虚拟书的页是原书的封面；没有封面时占位图的正方形，media/art.ts artBook / artRatio）。
  // 按书分组并显示书名，当前书高亮。上下按排布找最近的一格。
  // all：打开时的全部书签 [{book, items}]（按书分组，items 为 list.ts 的 list 结果）；搜索只在其中过滤后重排，不重新读取书架。
  // marks：当前结果里的项 [{book, x, n, key}]（n：位置文字里的序号；折叠块为 {book, fold: [项…], n, key}，跨书的折叠块的项各带 .book）；
  // gl：当前结果的分组 [{book, n}]，跨书折叠块的一组是 {key, cross: true, books, n: 1}。
  let all: BookMarkGroup[] = [],
    marks: MarkEntry[] = [],
    gl: GroupEntry[] = [],
    count = 0,
    msel = 0,
    mframe = 0,
    mfollow = false,
    curK = -1, // 打开时的最近书签那一项的序号（折叠块里的最近书签算折叠块；没有为 -1）
    headH = 0,
    prefer: MarkRef | null = null; // prefer：重建时保留的选中项 {book, id}
  const ratios = new Map<string, number>(), // 书签图的比例（高 / 宽，瀑布流用）：项的键 → 比例，图加载后记下
    arts = new Map<BookId, number>(), // 书 id → 音频的图的比例
    hays = new Map<MarkItem, string>(); // 书签（list.ts 的项）→ 搜索用的文字，本次打开期间有效
  const sm = () => ctx.shelfmarks,
    masonry = (): boolean => shelfSheet.mode() === 'masonry';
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
      shelfSheet.body.style.setProperty('--bm-ar', String(sm().ratio()));
      all = groups;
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
      const L = vg.layout as TileLayout | null,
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
      const k = +node.dataset.k!;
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
  // 匹配作品名（含原文件夹名）、书签所在文件的文件名、书签名称；作品名命中即显示该作品的全部书签。
  function hayMark(book: Book, x: MarkItem): string {
    let h = hays.get(x);
    if (h != null) return h;
    const file = (i: number): string => (i >= 0 && book.pages[i] ? shownName(book.pages[i]) : '');
    h = norm([ctx.title(book), book.title ?? '', file(x.i), ctx.marks.name(book, x.bm) ?? ''].join(' '));
    hays.set(x, h);
    return h;
  }
  // 第 k 项是哪一项：{book, id}，重建后据此找回选中项（折叠块是这一串第一个书签）。
  const first = (m: MarkEntry): FoldMarkItem => (m.fold ? m.fold[0] : m.x!),
    at = (k: number): MarkRef | null =>
      marks[k] ? { book: first(marks[k]).book ?? marks[k].book, id: first(marks[k]).bm.id } : null;
  // 按当前搜索词重建结果（只是数据，排布与格子在 relayout / 重画时），start 为要选中的项 {book, id}（打开时为最近书签，见 dock.ts 的 start）。
  // 位置文字按显示的书签数排序号。
  function build(start: MarkRef | null): void {
    const words = norm(shelfSheet.query()).split(' ').filter(Boolean),
      ks = shelfSheet.kinds(),
      on = words.length || ks.size;
    marks = [];
    gl = [];
    count = 0;
    // 类型按书签所在页的类型（媒体书签即所在的视频 / 音频）。
    const keep = (book: Book, x: MarkItem): boolean =>
      (!ks.size || ks.has(pageKind(book.pages[x.i] ?? { name: '' }))) &&
      (!words.length || ((h: string) => words.every((w) => h.includes(w)))(hayMark(book, x)));
    const parts: Array<{ book: Book; items: MarkItem[]; hid: boolean[] | null }> = [],
      ord = new Map<string, number>(); // 各书签的序号：书 id + 书签 id
    for (const { book, items } of all) {
      const pass = on ? items.filter((x) => keep(book, x)) : items;
      if (!pass.length) continue;
      for (const x of pass) ord.set(book.id + ':' + x.bm.id, ++count);
      const hide = ctx.marks.hides?.(book) as ((x: MarkItem) => boolean) | null | undefined;
      parts.push({ book, items: pass, hid: hide ? pass.map(hide) : null });
    }
    const num = (book: Book, x: MarkItem): number => ord.get(book.id + ':' + x.bm.id) ?? 0;
    for (const g of crossFolds(parts) as CrossFoldGroup[]) {
      if (g.run) {
        const f = g.run[0];
        gl.push({ key: ikey(f.book, { fold: g.run }) as string, cross: true, books: g.books, n: 1 });
        marks.push({ book: f.book, fold: g.run, n: num(f.book, f), key: ikey(f.book, { fold: g.run }) as string });
        continue;
      }
      gl.push({ book: g.book, n: g.tiles.length });
      for (const e of g.tiles)
        if ('fold' in e && e.fold)
          marks.push({ book: g.book, fold: e.fold, n: num(g.book, e.fold[0]), key: ikey(g.book, e) as string });
        else
          marks.push({
            book: g.book,
            x: e as MarkItem,
            n: num(g.book, e as MarkItem),
            key: ikey(g.book, e) as string,
          });
    }
    // 第一个包含书签 r（{book, id}）的项的序号（折叠块里的书签算折叠块），没有为 -1。
    const find = (r: MarkRef): number => {
      const is = (e: FoldMarkItem, book: Book): boolean => e.bm.id === r.id && (e.book ?? book) === r.book;
      return marks.findIndex((m) => (m.fold ? m.fold.some((e) => is(e, m.book)) : is(m.x!, m.book)));
    };
    msel = Math.max(0, start ? find(start) : -1);
    const near = sm()?.nearest?.();
    curK = near ? find(near) : -1;
    shelfSheet.none(!marks.length);
  }
  // 组头的高度（字号决定，各组相同）：打开时量一次。
  function measure(): void {
    const probe = make('section', 'ov-sec'),
      head = make('div', 'ov-sec-head');
    head.append(make('strong', '', 'A'), make('span', '', '1'));
    probe.append(head);
    probe.style.visibility = 'hidden';
    body.append(probe);
    headH = head.offsetHeight;
    probe.remove();
  }
  const isAudio = (m: MarkEntry): boolean => !!m.x && m.x.i >= 0 && pageKind(m.book.pages[m.x.i]) === 'audio';
  // 音频书签的图取自哪本书（引用失效为 null）。
  const artFrom = (m: MarkEntry): Book | null => artBook(m.book, m.book.pages[m.x!.i]) as Book | null;
  const artRatioOf = (from: Book | null): number | undefined =>
    from ? (arts.get(from.id) ?? (knownRatio(from) as number | undefined)) : ART_RATIO;
  const ratioOf = (m: MarkEntry): number | undefined =>
    ratios.get(m.key) ?? (isAudio(m) ? artRatioOf(artFrom(m)) : undefined);
  // 按当前宽度与显示模式排布（等大的格子或瀑布流），并补齐可见范围（paint 为 false 时由随后的滚动定位补齐）。
  function relayout(paint = true): void {
    const m = masonry(),
      def = 1 / Number(sm()?.ratio() || 0.75);
    body.classList.toggle('masonry', m);
    vg.lay((w: number) =>
      layout(
        gl.map((g) => g.n),
        {
          width: w - 8, // .ov-marks 左右各 4px 内边距
          min: MIN,
          gap: GAP,
          ratio: def,
          pad: [0, 0, SEC, 0],
          head: (g) => (gl[g].cross ? 0 : headH + SEC), // 跨书的折叠块没有书名小标题
          masonry: m ? (k) => ratioOf(marks[k]) : undefined,
        },
      ),
    );
    const L = vg.layout as TileLayout | null;
    if (L) setTier(body, L.w);
    if (paint) vg.paint();
  }
  const vg = vgrid({
    scroller: sc,
    space: body,
    sized: true,
    extra: 16, // .ov-marks 的下内边距
    gkey: (g: number) => {
      const entry = gl[g];
      return entry.cross ? entry.key : entry.book.id;
    },
    group(_g: number) {
      const sec = make('section', 'ov-sec'),
        head = make('div', 'ov-sec-head');
      head.append(virtMark(), make('strong'), make('span'));
      sec.append(head);
      return sec;
    },
    gplace(sec: HTMLElement, g: number) {
      const entry = gl[g],
        { n, cross } = entry,
        [mark, name, num] = (sec.firstChild as HTMLElement).children as unknown as [
          HTMLElement,
          HTMLElement,
          HTMLElement,
        ],
        text = cross ? '' : ctx.title(entry.book),
        total = cross ? '' : String(n);
      sec.classList.toggle('current', !cross && entry.book === ctx.current);
      sec.classList.toggle('ov-folds', !!cross);
      mark.hidden = !!cross || !ctx.virtual.is(entry.book); // 虚拟书的分组：书名前的标识（ui/virtmark.ts）
      name.classList.toggle('virt-name', !mark.hidden);
      if (name.textContent !== text) name.textContent = text;
      if (num.textContent !== total) num.textContent = total;
    },
    ikey: (k: number) => marks[k]?.key ?? null,
    item: (k: number) => item(marks[k]),
    place(node: MarkNode, k: number) {
      node.dataset.k = String(k);
      const on = k === msel;
      if (node._on !== on) {
        node._on = on;
        node.classList.toggle('sel', on);
        setHot(node, on); // 选中项就是 hot：鼠标悬停与键盘共用（tilekit 的 hot 通道）
        node.setAttribute('aria-selected', String(on));
      }
      const cur = k === curK;
      if (node._cur !== cur) {
        node._cur = cur;
        setCur(node, cur, { aria: 'location' });
      }
    },
    keep: () => [msel],
    drop: (node: HTMLElement) => ctx.marks.release?.(node),
  });
  function item(m: MarkEntry): HTMLElement {
    if (m.fold) {
      const node = ctx.marks.foldItem(m.book, m.fold, 'ov-item ov-fold') as HTMLElement;
      node.setAttribute('role', 'option');
      return node;
    }
    const { book } = m,
      x = m.x!,
      node = make('div', 'ov-item ov-mark'),
      img = make('img'),
      i = x.i;
    img.alt = '';
    img.draggable = false;
    node.dataset.id = x.bm.id;
    node.setAttribute('role', 'option');
    label(node, book, x);
    img.onload = () => {
      const r = Math.min(2.5, Math.max(0.4, img.naturalHeight / img.naturalWidth));
      if (ratios.get(m.key) === r) return;
      if (ratios.size > 50000) ratios.clear();
      ratios.set(m.key, r);
      if (masonry()) markSchedule();
    };
    if (isAudio(m)) {
      node.classList.add('ov-audio');
      artFit(artFrom(m));
    }
    // 画面（视频为书签时间点的画面，懒生成；音频为音频的图）、类型胶囊、名称条（marks/tile.ts 的 face）。
    ctx.marks.face(node, img, book, x, 'full');
    // BL：页码（l 档、hot / cur 时出现，bookmarks.css）。
    if (i >= 0) {
      // TODO(type): ui/tilekit.ts 尚未类型化，选项形状按推断取
      const idx = chip(null, String(i + 1), { min: 'l' } as never);
      idx.classList.add('t-idx');
      slot(node, 'bl').append(idx);
    }
    // TR：改名按钮（就地重命名，与 F2 相同）。
    const ren = tileButton('pencil', t('bmRename'));
    ren.classList.add('bm-ren');
    ren.onclick = ctx.safe(() => rename(node));
    slot(node, 'tr').append(ren);
    return node;
  }
  function label(node: HTMLElement, book: Book, x: MarkItem): void {
    node.setAttribute(
      'aria-label',
      ctx.title(book) + ' · ' + (ctx.marks.where(book, x) ?? fmt('bmPage', { n: x.i + 1 })),
    );
  }
  // 重命名选中的书签（F2 或铅笔按钮），改完后更新名称；焦点回到列表。改名期间这一格不回收（ui/vgrid.ts）。
  function rename(node: HTMLElement): void {
    const m = marks[+node.dataset.k!];
    if (!m || m.fold || !m.x || !ctx.marks) return;
    const mx = m.x;
    if (+node.dataset.k! !== msel) mark(+node.dataset.k!);
    ctx.marks.edit(node, m.book, mx.bm, () => {
      vg.each((o: HTMLElement) => {
        const p = marks[+o.dataset.k!];
        if (p?.x?.bm === mx.bm) {
          ctx.marks.named(o, p.book, p.x.bm);
          label(o, p.book, p.x);
        }
      });
      hays.delete(mx);
      if (shelfSheet.dialog.open) shelfSheet.scroller.focus({ preventScroll: true });
    });
  }
  shelfSheet.dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'F2' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !marks[msel] || marks[msel].fold) return;
    e.preventDefault();
    e.stopPropagation();
    const node = vg.node(msel) as HTMLElement | undefined;
    if (!e.repeat && node) rename(node);
  });
  // 书架关闭后回到下面的全屏界面：全屏书签按书架的最新状态（移动、删除、筛选）重排并保留选中，焦点回到列表。
  ctx.shelf.addEventListener('close', () => {
    if ((ctx.shelf as HTMLDialogElement).open) return;
    const s = sheets.find((o) => o.live());
    if (!s) return;
    if (s === shelfSheet) {
      prefer = at(msel);
      s.reload();
    }
    if (s.live()) s.scroller.focus({ preventScroll: true });
  });
  // 选中第 i 项（键盘、悬停共用）：选中样式与成对高亮在格子定位时按数据画上（之后才滚入可见范围的格子也带上）。
  function mark(i: number, paint = true): void {
    if (!marks.length) {
      shelfSheet.pos.textContent = '';
      return;
    }
    msel = Math.max(0, Math.min(marks.length - 1, i));
    const m = marks[msel];
    if (paint) vg.paint();
    const where = fmt('bmN', { n: m.n, m: count }) + ' · ',
      name = make('span');
    bookName(name, ctx.title(m.book), ctx.virtual.is(m.book));
    shelfSheet.pos.title = where + ctx.title(m.book);
    shelfSheet.pos.replaceChildren(where, name);
  }
  // 把第 k 项滚入视窗：center 居中；nearest 已完整可见（含边距）就不动，否则贴近最近的一边。
  function reveal(k: number, how: 'center' | 'nearest'): void {
    const L = vg.layout as TileLayout | null;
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
  function keepView(fn: () => void): void {
    const L = vg.layout as TileLayout | null;
    if (!L || !marks.length) return fn();
    const top = sc.scrollTop - vg.offset,
      H = sc.clientHeight,
      inView = (q: number): boolean => {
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
    const L2 = vg.layout as TileLayout | null;
    if (L2 && marks[k]) {
      sc.scrollTop = cell(L2, k).top + vg.offset - off;
      vg.paint();
    }
  }
  // 音频书签的比例：先用已知的，取到后（或封面换了）不同就重排。
  function artFit(book: Book | null): void {
    if (!book) return;
    artRatio(ctx, book).then((r: number) => {
      const was = arts.get(book.id) ?? knownRatio(book);
      arts.set(book.id, r);
      if (was !== r && shelfSheet.dialog.open && masonry()) markSchedule();
    });
  }
  ctx.on('cover', (b) => {
    if (shelfSheet.dialog.open && marks.some((m) => isAudio(m) && artFrom(m) === b)) {
      arts.delete(b.id);
      artFit(b);
    }
  });
  // 缩略图加载出真实比例后重排；键盘选中的项保持可见（读者自己滚动、悬停后不再干预）。
  function markSchedule(): void {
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
  // 文件详情框：选中（悬停或键盘移动）的是视频、音频书签时弹出，其余收起；指针离开列表时收起。
  function card(k: number): void {
    const m = marks[k],
      x = m?.x,
      node = vg.node(k) as HTMLElement | undefined;
    const page = x && x.i >= 0 ? m.book.pages[x.i] : null;
    if (node && page && x && pageKind(page) !== 'image')
      ctx.fileCard.show(node, { book: m.book, page, mark: { id: x.bm.id } });
    else ctx.fileCard.hide();
  }
  body.addEventListener('pointerleave', () => ctx.fileCard.hide());
  // 折叠块跳到这一串的第一个书签（正文落在对应的折叠行上）。
  function pick(i: number): void {
    const m = marks[i],
      e = m && first(m);
    if (!e || e.i < 0) return;
    shelfSheet.close();
    sm().go(e.book ?? m.book, e);
  }
  // 折叠规则变了：开着时按新的折叠结果重排，保留选中项（落进折叠块时选中折叠块）。
  ctx.on('fold', () => {
    if (!shelfSheet.live()) return;
    prefer = at(msel);
    shelfSheet.reload();
  });
  body.addEventListener('click', (e) => {
    if (hit(e.target, '.bm-ren,.bm-edit')) return;
    const node = hit(e.target, '.ov-mark,.ov-fold');
    if (node) pick(+node.dataset.k!);
  });
  return shelfSheet;
}
