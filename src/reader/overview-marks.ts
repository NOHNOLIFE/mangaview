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
// 全屏书架书签总览：按书分组的虚拟网格/瀑布流，支持单书及跨书折叠块。
const MIN = 150,
  GAP = 4,
  SEC = 10,
  MARGIN = 12;
export function install(ctx: Ctx, { sheet, sheets }: SheetKit): OverviewSheet {
  const { t, fmt, make } = ctx;
  let all: BookMarkGroup[] = [],
    marks: MarkEntry[] = [],
    gl: GroupEntry[] = [],
    count = 0,
    msel = 0,
    mframe = 0,
    mfollow = false,
    curK = -1,
    headH = 0,
    prefer: MarkRef | null = null;
  const ratios = new Map<string, number>(),
    arts = new Map<BookId, number>(),
    hays = new Map<MarkItem, string>();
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
  function hayMark(book: Book, x: MarkItem): string {
    let h = hays.get(x);
    if (h != null) return h;
    const file = (i: number): string => (i >= 0 && book.pages[i] ? shownName(book.pages[i]) : '');
    h = norm([ctx.title(book), book.title ?? '', file(x.i), ctx.marks.name(book, x.bm) ?? ''].join(' '));
    hays.set(x, h);
    return h;
  }
  const first = (m: MarkEntry): FoldMarkItem => (m.fold ? m.fold[0] : m.x!),
    at = (k: number): MarkRef | null =>
      marks[k] ? { book: first(marks[k]).book ?? marks[k].book, id: first(marks[k]).bm.id } : null;
  function build(start: MarkRef | null): void {
    const words = norm(shelfSheet.query()).split(' ').filter(Boolean),
      ks = shelfSheet.kinds(),
      on = words.length || ks.size;
    marks = [];
    gl = [];
    count = 0;
    const keep = (book: Book, x: MarkItem): boolean =>
      (!ks.size || ks.has(pageKind(book.pages[x.i] ?? { name: '' }))) &&
      (!words.length || ((h: string) => words.every((w) => h.includes(w)))(hayMark(book, x)));
    const parts: Array<{ book: Book; items: MarkItem[]; hid: boolean[] | null }> = [],
      ord = new Map<string, number>();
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
    const find = (r: MarkRef): number => {
      const is = (e: FoldMarkItem, book: Book): boolean => e.bm.id === r.id && (e.book ?? book) === r.book;
      return marks.findIndex((m) => (m.fold ? m.fold.some((e) => is(e, m.book)) : is(m.x!, m.book)));
    };
    msel = Math.max(0, start ? find(start) : -1);
    const near = sm()?.nearest?.();
    curK = near ? find(near) : -1;
    shelfSheet.none(!marks.length);
  }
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
  const artFrom = (m: MarkEntry): Book | null => artBook(m.book, m.book.pages[m.x!.i]) as Book | null;
  const artRatioOf = (from: Book | null): number | undefined =>
    from ? (arts.get(from.id) ?? (knownRatio(from) as number | undefined)) : ART_RATIO;
  const ratioOf = (m: MarkEntry): number | undefined =>
    ratios.get(m.key) ?? (isAudio(m) ? artRatioOf(artFrom(m)) : undefined);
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
        parts = (sec.firstChild as HTMLElement).children,
        [mark, name, num] = [parts[0], parts[1], parts[2]] as HTMLElement[],
        text = cross ? '' : ctx.title(entry.book),
        total = cross ? '' : String(n);
      sec.classList.toggle('current', !cross && entry.book === ctx.current);
      sec.classList.toggle('ov-folds', !!cross);
      mark.hidden = !!cross || !ctx.virtual.is(entry.book);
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
        setHot(node, on);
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
    ctx.marks.face(node, img, book, x, 'full');
    if (i >= 0) {
      const idx = chip(null, String(i + 1), { min: 'l' });
      idx.classList.add('t-idx');
      slot(node, 'bl').append(idx);
    }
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
  // 改名期间通过 keep/vgrid 避免回收当前格，结束后焦点回到列表。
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
  // 重排后以可见锚点稳住视窗滚动位置，避免列表跳动。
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
  new ResizeObserver(() => {
    if (!shelfSheet.dialog.open || !vg.layout) return;
    if (body.clientWidth !== vg.width) markSchedule();
    else vg.paint();
  }).observe(sc);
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
  function pick(i: number): void {
    const m = marks[i],
      e = m && first(m);
    if (!e || e.i < 0) return;
    shelfSheet.close();
    sm().go(e.book ?? m.book, e);
  }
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
