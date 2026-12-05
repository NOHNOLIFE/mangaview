import { imageJob, release } from './imagequeue.ts';
import type { ImageSlot } from './imagequeue.ts';
import { pageKey } from './thumbs.ts';
import { shownName, pageKind, cellRatio } from '../core/model.ts';
import { sourceOf } from '../core/sources.ts';
import { norm } from '../core/match.ts';
import { artRatio, knownRatio, artBook, ART_RATIO } from '../media/art.ts';
import { middle } from '../ui/middle.ts';
import { say } from '../ui/dom.ts';
import { virtMark } from '../ui/virtmark.ts';
import {
  tileRoot,
  slot,
  chip,
  nameBar,
  tileButton,
  hotTracker,
  setTier,
  setCur,
  setBad,
  setLoad,
} from '../ui/tilekit.ts';
import { nameOf } from '../core/tilespec.ts';
import type { Tier } from '../core/tilespec.ts';
import { isVirtual } from '../core/virtual.ts';
import { install as picks } from './overview-pick.ts';
import type { PickController } from './overview-pick.ts';
import type { Book, PageName } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { OverviewSheet, SheetKit } from './overview-sheet.ts';

interface OverviewItem {
  x: number;
  y: number;
  w: number;
  h: number;
  c: number;
  r: number;
  k: number;
  tall: boolean;
  i?: number;
  fold?: number[];
}
type PageNode = HTMLDivElement & { _mk?: number };
type FoldChild = Element & { release?: () => void };

const hit = (target: EventTarget | null, sel: string): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>(sel) : null;
// 全屏缩略图总览：基于虚拟网格按书页及折叠块排版，并与多选编辑控制器（overview-pick.ts）协作。
const GAP = 6,
  MIN_COL = 150,
  TALL = 1.6,
  MAX_RATIO = 3,
  TILE = 0.75;
export function install(ctx: Ctx, { sheet }: SheetKit): OverviewSheet {
  const { fmt, make, view } = ctx;
  let book: Book | null = null,
    items: Array<OverviewItem | null> = [],
    cols: number[][] = [],
    shown: number[] = [],
    n = 2,
    ratio = 1.4,
    sel = 0,
    here = -1,
    frame = 0,
    dirty = false,
    relay = false, // 音频封面比例更新：仅重排总览不重排正文
    follow = false,
    hays: string[] = [],
    owner = new Map<number, number>(),
    names: PageName[] = [],
    pm = new Map<number, { n: number }>(),
    keyed = false;
  const nodes = new Map<number, PageNode>();
  let pk: PickController;
  const masonry = (): boolean => thumbs.mode() === 'masonry';
  const thumbs = sheet('overview', ['v', ']'], 'ov-grid', {
    find: 'ovFindPages',
    view: 'ovPagesView',
    bulk: true,
    escape: () => pk.escape(),
    setup() {
      const b = ctx.current;
      if (!b?.pages.length) return false;
      book = b;
      names = b.pages.map((p) => p.name);
      thumbs.name.title = ctx.title(b);
      thumbs.name.replaceChildren(...(isVirtual(b) ? [virtMark()] : []), ctx.title(b));
      thumbs.name.classList.toggle('virt-name', isVirtual(b));
      here = view.position()?.i ?? 0;
      sel = here;
      ratio = cellRatio(b.pages);
      artFor(b);
      hays = [];
      pm = (ctx.marks.pages(b) as Map<number, { n: number }> | null) ?? new Map();
      pk?.reset();
      return true;
    },
    show() {
      follow = false;
      layout();
      pk.sync();
      here = owner.get(here) ?? here;
      sel = owner.get(sel) ?? sel;
      if (!items[sel]) sel = shown[0] ?? sel;
      const it = items[sel];
      sc.scrollTop = it ? it.y + it.h / 2 - sc.clientHeight / 2 : 0;
      thumbs.none(!shown.length);
      select(sel, false);
      paint();
    },
    move(act) {
      const it = items[sel];
      if (!it) return;
      keyed = true;
      select(
        {
          left: shown[it.k - 1] ?? sel,
          right: shown[it.k + 1] ?? sel,
          home: shown[0] ?? sel,
          end: shown.at(-1) ?? sel,
          up: vertical(-1),
          down: vertical(1),
          pageUp: vertical(-1, true),
          pageDown: vertical(1, true),
        }[act],
      );
      keyed = false;
    },
    relayout() {
      keep(layout);
      reveal(sel);
      schedule();
    },
    choose() {
      if (items[sel]) choose(sel);
    },
    filter() {
      if (!book) return;
      const all = !thumbs.filtered();
      layout();
      thumbs.none(!shown.length);
      pk.sync();
      const to = all ? here : items[sel] ? sel : (owner.get(sel) ?? shown[0]);
      if (to != null && items[to]) {
        if (all) {
          const it = items[to]!;
          sc.scrollTop = it.y + it.h / 2 - sc.clientHeight / 2;
          select(to, false);
        } else {
          if (to !== sel) sc.scrollTop = 0;
          select(to);
        }
      }
      paint();
    },
    cleanup() {
      pk?.cleanup();
      ctx.fileCard.hide();
      setHot(null);
      grid.removeEventListener('pointermove', unlock);
      lock = false;
      for (const i of [...nodes.keys()]) drop(i);
      items = [];
      cols = [];
      shown = [];
      hays = [];
      owner = new Map();
      book = null;
    },
  });
  const terms = (s: string): string[] => norm(s).split(' ').filter(Boolean);
  function hayOf(i: number): string {
    const p = book!.pages[i],
      s = sourceOf(book!, p);
    return (hays[i] ??= norm([shownName(p), s?.key ? (s.title ?? '') : '', s?.key ? (s.path ?? '') : ''].join(' ')));
  }
  const sc = thumbs.scroller,
    grid = thumbs.body;
  pk = picks(ctx, thumbs, { book: () => book, items: () => items, shown: () => shown, nodes, sc, grid });
  const hot = hotTracker(grid, {
    tile: '.ov-item:not(.fold), .ov-item.fold > .fold-tile',
    scroller: sc,
    pin: () => lock,
    onHot(next: HTMLElement | null) {
      if (next) buttons(next); // 悬停按钮按需创建以减少初始 DOM
      if (own) return;
      if (next) {
        const i = +next.closest<HTMLElement>('.ov-item')!.dataset.i!;
        if (i !== sel) {
          follow = false;
          select(i, false, true);
        }
        card(i);
      } else if (nodes.get(sel)) setHot(nodes.get(sel)); // 指针离开列表：保持选中项处于 hot
    },
  });
  function buttons(t: HTMLElement): void {
    const node = t.closest<HTMLElement>('.ov-item')!,
      page = book && !node.classList.contains('fold') && isVirtual(book) ? book.pages[+node.dataset.i!] : null;
    if (!page || t.querySelector(':scope>.t-tr')) return;
    const b = tileButton('book-origin', ctx.marks.originLook(book!, page).label);
    b.classList.add('ov-origin');
    slot(t, 'tr').append(b);
  }
  function layout(): void {
    const pages = book?.pages || [],
      W = sc.clientWidth,
      m = masonry(),
      words = terms(thumbs.query()),
      ks = thumbs.kinds();
    n = Math.max(2, Math.floor((W - GAP) / (MIN_COL + GAP)));
    const w = (W - GAP * (n + 1)) / n,
      gh = Math.round(w * ratio),
      heights: number[] = Array(n).fill(GAP);
    cols = Array.from({ length: n }, () => []);
    shown = [];
    owner = new Map();
    const b = book;
    let tile: (OverviewItem & { i: number; fold: number[] }) | null = null;
    items = pages.map((p, i) => {
      const hid = !!ctx.fold.hidden(i, b!);
      if (!hid) tile = null;
      if ((ks.size && !ks.has(pageKind(p))) || (words.length && !words.every((x) => hayOf(i).includes(x)))) return null;
      if (hid && tile) {
        tile.fold.push(i);
        owner.set(i, tile.i);
        return null;
      }
      const k = shown.length;
      shown.push(i);
      let c = k % n;
      if (m) {
        c = 0;
        for (let j = 1; j < n; j++) if (heights[j] < heights[c] - 0.5) c = j;
      }
      const pr =
          !p.w && pageKind(p) === 'audio'
            ? ((knownRatio(artBook(b, p)) as number | undefined) ?? ART_RATIO)
            : (p.h || 1120) / (p.w || 800),
        h = hid ? Math.round(Math.min(gh, w * TILE)) : m ? Math.round(w * Math.min(MAX_RATIO, pr)) : gh;
      const it: OverviewItem = {
        x: GAP + c * (w + GAP),
        y: m ? heights[c] : GAP + Math.floor(k / n) * (gh + GAP) + (hid ? Math.round((gh - h) / 2) : 0),
        w,
        h,
        c,
        r: cols[c].length,
        k,
        tall: !hid && !!p.w && pr > (m ? MAX_RATIO : ratio * TALL),
      };
      if (hid) {
        tile = Object.assign(it, { i, fold: [i] });
        owner.set(i, i);
      }
      heights[c] = (m ? it.y + h : GAP + Math.floor(k / n) * (gh + GAP) + gh) + GAP;
      cols[c].push(i);
      return it;
    });
    grid.style.height = Math.max(...heights) + 'px';
    setTier(grid, w); // 仍统一写入 data-tier
    for (const [i, node] of nodes) place(node, i);
  }
  function place(node: PageNode, i: number): void {
    const it = items[i];
    if (!it) return;
    Object.assign(node.style, { left: it.x + 'px', top: it.y + 'px', width: it.w + 'px', height: it.h + 'px' });
    node.classList.toggle('tall', it.tall);
  }
  function free(node: PageNode): void {
    const f = node.firstChild as (FoldChild & ImageSlot) | null;
    if (f?.release) f.release();
    else if (f) release(f);
    node.remove();
  }
  function drop(i: number): void {
    const node = nodes.get(i);
    if (node) free(node);
    nodes.delete(i);
  }
  function paint(): void {
    if (!book) return;
    const top = sc.scrollTop,
      H = sc.clientHeight,
      lo = top - H * 0.5,
      hi = top + H * 1.5,
      b = book;
    for (const i of [...nodes.keys()]) {
      const it = items[i];
      if (!it || it.y + it.h < lo || it.y > hi) drop(i);
    }
    items.forEach((it, i) => {
      if (!it || it.y + it.h < lo || it.y > hi) return;
      const visible = it.y + it.h >= top && it.y <= top + H,
        page = b.pages[i];
      let node = nodes.get(i);
      if (!node && it.fold) {
        node = make('div', 'ov-item fold');
        node.dataset.i = String(i);
        node.setAttribute('role', 'option');
        node.append(ctx.fold.tile(b, it.fold, { n: it.fold.length, caption: true }));
        place(node, i);
        grid.append(node);
        nodes.set(i, node);
        restate(node, i);
      }
      if (it.fold) return;
      if (!node) {
        const kind0 = pageKind(page);
        node = tileRoot(make('div', 'ov-item'), { kind: 'page', av: kind0, profile: 'full' }) as PageNode;
        node.dataset.i = String(i);
        node.dataset.name = page.name;
        node.setAttribute('role', 'option');
        slot(node, 'bk').classList.add('ov-img');
        const num = chip(null, String(i + 1), { min: 'l' });
        num.classList.add('ov-n');
        slot(node, 'bl').append(num);
        if (kind0 === 'image') {
          node.title = shownName(page);
          nameBar(
            node,
            nameOf({ kind: 'page', av: 'image', file: shownName(page) }, (grid.dataset.tier || 'l') as Tier),
          );
          setLoad(node, true);
        } else node.classList.add('t-nm-on'); // 占位小块自带常驻名称条，页码与书签数须排在其上方
        restate(node, i);
        count(node, i);
        pk.paint(node, i);
        place(node, i);
        grid.append(node);
        nodes.set(i, node);
      }
      const kind = pageKind(page),
        bk = node.firstChild as ImageSlot;
      if (kind !== 'image') {
        if (!bk.firstChild) bk.append(ctx.mediaTile(page, b));
        if (kind === 'video') ctx.frames.show(bk, b, page, visible);
        return;
      }
      imageJob(
        bk,
        (variant) => view.hooks.image(b, page, { variant }),
        visible ? 1 : 3,
        true,
        (w, h) => {
          setLoad(node, false);
          if (page.w !== w || page.h !== h) {
            page.w = w;
            page.h = h;
            dirty = true;
            schedule();
          }
        },
        () => {
          setLoad(node, false);
          setBad(node, true);
        },
        pageKey(b, page),
      );
      if (bk.firstChild && node.classList.contains('is-load')) setLoad(node, false); // 缓存命中：立即显示
    });
  }
  const keep = (fn: () => void): void => {
    const it = items[sel],
      off = it ? it.y - sc.scrollTop : 0;
    fn();
    if (it && items[sel]) sc.scrollTop = items[sel]!.y - off;
  };
  // 解码补齐真实尺寸后同步重排总览与正文，与 view.ts 自己测量时一致。
  function schedule(): void {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!thumbs.dialog.open) return;
        if (dirty || relay) {
          const pages = dirty;
          dirty = relay = false;
          keep(layout);
          if (follow) reveal(sel);
          if (pages) {
            view.layout();
            view.hooks.measured?.();
          }
        }
        paint();
      });
  }
  // 音频封面异步取得比例，不同则原地重排而不重建格子。
  const artBooks = (b: Book): Set<Book> =>
    new Set(
      b.pages
        .filter((p) => pageKind(p) === 'audio')
        .map((p) => artBook(b, p) as Book | null)
        .filter((x): x is Book => Boolean(x)),
    );
  function artFor(b: Book): void {
    for (const from of artBooks(b)) {
      const was = knownRatio(from) ?? ART_RATIO;
      artRatio(ctx, from).then((r: number) => {
        if (b !== book || r === was) return;
        relay = true;
        schedule();
      });
    }
  }
  ctx.on('cover', (from) => {
    if (thumbs.dialog.open && book && artBooks(book).has(from)) artFor(book);
  });
  for (const type of ['wheel', 'pointerdown'])
    sc.addEventListener(
      type,
      () => {
        follow = false;
      },
      { passive: true },
    );
  sc.addEventListener('scroll', schedule, { passive: true });
  new ResizeObserver(() => {
    if (thumbs.dialog.open && book) {
      keep(layout);
      if (follow) reveal(sel);
      schedule();
    }
  }).observe(sc);
  function count(node: PageNode, i: number): void {
    const n = pm.get(i)?.n ?? 0;
    if (node._mk === n) return;
    node._mk = n;
    const bl = slot(node, 'bl');
    bl.querySelector(':scope>.ov-mk')?.remove();
    if (!n) return;
    const el = chip('bookmark', String(n), { tone: 'accent', fill: true, keep: 'text' });
    el.classList.add('ov-mk');
    bl.append(el);
  }
  // 按页名复用原有格子以保留已解码图像，不重复读盘。
  function refresh(): void {
    const b = book!,
      was = names,
      off = items[sel] ? items[sel]!.y - sc.scrollTop : null;
    names = b.pages.map((p) => p.name);
    if (!names.length) return thumbs.reload();
    const at = new Map(names.map((n, i): [PageName, number] => [n, i])),
      selName = was[sel],
      old = [...nodes];
    nodes.clear();
    for (const [i, node] of old) {
      const j = node.classList.contains('fold') ? undefined : at.get(node.dataset.name!);
      if (j === undefined || was[i] !== node.dataset.name) {
        free(node);
        continue;
      }
      node.dataset.i = String(j);
      node.querySelector('.ov-n')!.textContent = String(j + 1);
      nodes.set(j, node);
    }
    hays = [];
    pm = (ctx.marks.pages(b) as Map<number, { n: number }> | null) ?? new Map();
    layout();
    artFor(b); // 编辑可能带进别的原书
    for (const [i, node] of [...nodes]) {
      const it = items[i];
      if (!it || !!it.fold !== node.classList.contains('fold')) drop(i);
      else if (!it.fold) count(node, i);
    }
    here = view.position()?.i ?? 0;
    here = owner.get(here) ?? here;
    sel = at.get(selName) ?? here;
    sel = owner.get(sel) ?? sel;
    if (!items[sel]) sel = shown[0] ?? sel;
    thumbs.none(!shown.length);
    for (const [i, node] of nodes) restate(node, i);
    lockOn();
    if (off != null && items[sel]) sc.scrollTop = items[sel]!.y - off;
    thumbs.pos.textContent = fmt('ovPos', { n: sel + 1, m: items.length });
    pk.sync();
    paint();
  }
  ctx.on('marks', (b) => {
    if (!thumbs.dialog.open || b !== book) return;
    if (b.pages.length !== names.length || b.pages.some((p, i) => p.name !== names[i])) return refresh();
    pm = ctx.marks.pages(b) as Map<number, { n: number }>;
    for (const [i, node] of nodes) if (!node.classList.contains('fold')) count(node, i);
    pk.sync();
  });
  const rootOf = (node: PageNode): HTMLElement =>
    node.classList.contains('fold') ? (node.firstChild as HTMLElement) : node;
  let own = false, // 隔离程序设 hot 与指针触发
    lock = false; // 键盘/程序移动选中后锁住悬停，直到指针真实位移后再解锁
  function setHot(node: PageNode | null | undefined): void {
    own = true;
    const was = lock;
    lock = false;
    hot.set(node ? rootOf(node) : null);
    lock = was;
    own = false;
  }
  function unlock(e: PointerEvent): void {
    if (!e.movementX && !e.movementY) return; // 滚动后浏览器补发的零位移 pointermove 不解锁
    grid.removeEventListener('pointermove', unlock);
    lock = false;
    hot.refresh();
  }
  function lockOn(): void {
    if (lock) return;
    lock = true;
    grid.addEventListener('pointermove', unlock, { passive: true });
  }
  function restate(node: PageNode, i: number): void {
    const on = i === here,
      t = rootOf(node);
    setCur(t, on, { aria: 'page' });
    if (t !== node) {
      t.removeAttribute('aria-current');
      if (on) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
    }
    node.setAttribute('aria-selected', String(i === sel));
    if (i === sel) setHot(node);
  }
  function select(i: number, scroll = true, byPointer = false): void {
    if (!items[i]) return;
    nodes.get(sel)?.setAttribute('aria-selected', 'false');
    sel = i;
    const node = nodes.get(sel);
    node?.setAttribute('aria-selected', 'true');
    setHot(node);
    if (!byPointer) lockOn();
    thumbs.pos.textContent = fmt('ovPos', { n: i + 1, m: items.length });
    if (scroll) {
      follow = true;
      reveal(i);
      schedule();
    }
    if (keyed) {
      keyed = false;
      paint(); // 键盘移到的格子可能刚滚进来，先建出元素
      card(i);
    }
  }
  function card(i: number): void {
    const node = nodes.get(i),
      page = book?.pages[i];
    if (node && book && page && !items[i]?.fold && pageKind(page) !== 'image') ctx.fileCard.show(node, { book, page });
    else ctx.fileCard.hide();
  }
  grid.addEventListener('pointerleave', () => ctx.fileCard.hide());
  function reveal(i: number): void {
    const it = items[i];
    if (!it) return;
    const top = sc.scrollTop,
      H = sc.clientHeight;
    if (it.y < top + GAP || it.h > H - 2 * GAP) sc.scrollTop = it.y - GAP;
    else if (it.y + it.h > top + H - GAP) sc.scrollTop = it.y + it.h - H + GAP;
  }
  function vertical(d: number, far?: boolean): number {
    const it = items[sel]!,
      col = cols[it.c];
    if (!far) {
      const to = col[it.r + d];
      if (to != null) return to;
      return d > 0 && !masonry() && Math.floor(it.k / n) < Math.floor((shown.length - 1) / n) ? shown.at(-1)! : sel;
    }
    const target = it.y + d * sc.clientHeight * 0.9;
    let k = it.r;
    while (col[k + d] != null && (d > 0 ? items[col[k]]!.y < target : items[col[k]]!.y > target)) k += d;
    return col[k];
  }
  function choose(i: number): void {
    const b = book,
      s = view.panes[0].starts;
    thumbs.close();
    if (b && ctx.current === b && s.length === b.pages.length + 1) {
      view.browsing = false;
      if (items[i]?.fold) ctx.motion.to({ i, f: 0.5 }, { owner: 'thumb' });
      else if (pageKind(b.pages[i]) !== 'image') ctx.motion.to({ i, f: 0.5 }, { focus: i, owner: 'thumb' });
      else ctx.motion.to(s[i], { owner: 'thumb' });
    }
  }
  function toOrigin(i: number): void {
    const b = book,
      page = b?.pages[i];
    if (!b || !page) return;
    const { why } = ctx.marks.originLook(b, page);
    if (why) return say(why);
    thumbs.close();
    if (ctx.current === b) ctx.marks.showOrigin(b, page);
  }
  grid.addEventListener('click', (e) => {
    const node = hit(e.target, '.ov-item');
    if (!node) return;
    if (hit(e.target, '.ov-origin')) toOrigin(+node.dataset.i!);
    else choose(+node.dataset.i!);
  });
  middle(
    grid,
    (el: Element) => {
      const node = el.closest<HTMLElement>('.ov-item'),
        page = node && book?.pages[+node.dataset.i!];
      return page && book ? { book, page } : null;
    },
    ctx,
  );
  ctx.on('select', () => {
    if (thumbs.live() && ctx.current !== book) thumbs.reload();
  });
  ctx.on('fold', () => {
    if (!thumbs.dialog.open || !book) return;
    for (const i of [...nodes.keys()]) drop(i);
    layout();
    here = owner.get(here) ?? here;
    sel = owner.get(sel) ?? (items[sel] ? sel : (shown[0] ?? sel));
    thumbs.none(!shown.length);
    select(sel);
    paint();
    pk.sync();
  });
  return thumbs;
}
