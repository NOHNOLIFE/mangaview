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
// 全屏缩略图：整本书的页面排成规整网格或瀑布流，只为可见范围创建元素；书签角标；按文件名搜索、按类型过滤；
// 多选与编辑（右键点选、批量操作菜单、虚拟书的拖动排序，overview-pick.ts）；虚拟书的书名前带虚拟书标识（ui/virtmark.ts）；
// 编辑（移动、移除、添加）使页表变了时（'marks'）按页名对应新旧格子：还在的原地保留（只改序号与位置），没了的撤掉，选中项与阅读位置留在原来的页上；
// 图片化列表的格子（规则见 {HiBako_H}/pwa/docs/guide/tile-ui.md，样式 ui/tilekit.css）：每页是一个格子（.ov-item.tile，full 轮廓，档位随列宽 setTier，全屏恒为 l）：
// bk 画面（.ov-img）、BL 页码（hot / cur 时出现，.ov-n）+ 书签数（.ov-mk）、TL 多选勾（overview-pick.ts）、TR 按钮（虚拟书页的「在原书中显示」，首次 hot 时才建）、
// 图片页的文件名条（hot / cur 时出现）、视频 / 音频的类型胶囊与文件名条在占位小块（ctx.mediaTile）里、el 前置标记、读图失败 = bad、读图中 = load。
// 状态只有四个通道：选中项（鼠标悬停 = 键盘移动，同一时间只有一格）= is-hot，阅读位置页 = is-cur（aria-current="page"），多选 = is-picked；折叠块的状态画在它里面的 .fold-tile 上。
// 悬停经 grid 上的 hotTracker（pointerover / focusin，滚动中不更新）：鼠标真正动过才让选中跟随悬停——键盘 / 程序移动选中后记一个锁（lock），
// 锁住期间指针所在的格子不抢选中（滚动把别的格子移到静止的指针下时不改选中），指针真的动了一下（movementX / Y 非零的第一次 pointermove，只在锁住期间临时挂一个）才解锁并核对一次。
// 虚拟书的每个格子有「在原书中显示」按钮（TR，只在选中 / 悬停或键盘聚焦的格子上显示）：关闭全屏缩略图，切到原书定位到原页（ctx.marks.showOrigin）；
// 视频、音频的格子上按中键进入播放器模式并播放（ui/middle.ts middle，不关闭全屏缩略图）。
// 显示模式（偏好 ovPagesView，ui/viewmode.ts）：全图显示与填充都是规整网格，瀑布流按页面比例排。
// 网格：列宽不小于 MIN_COL；格子比例取本书已知页面比例的中位数（限制在 0.7 ~ 1.6），打开期间不变，图片加载不会挪动格子。
// 全图显示：比格子高出 TALL 倍以上的长条页只显示顶部（裁切、底部渐隐），其余按比例完整显示；填充：等比放大铺满格子（长条页同样取顶部）。
// 瀑布流：每张放进当前最短的一列，高度按页面比例，超长条最多 MAX_RATIO 倍列宽（只显示顶部）；音频按音频的图的比例（关联的封面图，
// 虚拟书的页是原书的封面；没有封面时是占位图的正方形，media/art.ts artBook / artRatio），封面拿到后才知道的，拿到后保持选中项的位置重排。
// 折叠（ctx.fold）：连续被折叠的页（符合搜索与类型过滤的）合成一个折叠块（ctx.fold.tile，带「已折叠」字样），占一格、比格子矮
// （TILE 倍列宽，网格里在行内居中）；它代表段内的这些页（owner），选中、导航、阅读位置都以它为单位；点击 / Enter 正文定位到对应的折叠行，不改模式。
// 折叠规则变化（'fold'）时整体重排。
const GAP = 6,
  MIN_COL = 150,
  TALL = 1.6,
  MAX_RATIO = 3,
  TILE = 0.75;
export function install(ctx: Ctx, { sheet }: SheetKit): OverviewSheet {
  const { fmt, make, view } = ctx;
  // ---- 全屏缩略图 ----
  // items：每页的位置 {x,y,w,h,c(列),r(列内序号),k(结果内序号),tall}，不符合搜索的页为 null；cols：每列的页序号；shown：符合搜索的页序号。
  // 网格与瀑布流共用这套数据，导航也就一致，且只在结果内移动。
  // pm：每页的书签标记（ctx.marks.pages），格子一角显示角标。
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
    relay = false, // 音频的图的比例变了：只重排总览
    follow = false,
    hays: string[] = [],
    owner = new Map<number, number>(), // 被折叠的页 → 代表它的折叠块（段内第一页）的序号
    names: PageName[] = [], // 排版时各页的页名（页表变了时按页名对应新旧格子）
    pm = new Map<number, { n: number }>(),
    keyed = false; // 这次选中来自键盘移动：选中后为它弹出文件详情框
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
    // 搜索词变化：保留仍在结果里的选中项，否则选中第一个结果；清空后回到当前页。
    filter() {
      if (!book) return;
      const all = !thumbs.filtered();
      layout();
      thumbs.none(!shown.length);
      pk.sync(); // 点选只保留仍在结果里的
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
  // 搜索：文件名（合并作品含卷的文件夹名和路径），多个词须都出现。
  const terms = (s: string): string[] => norm(s).split(' ').filter(Boolean);
  function hayOf(i: number): string {
    const p = book!.pages[i],
      s = sourceOf(book!, p);
    return (hays[i] ??= norm([shownName(p), s?.key ? (s.title ?? '') : '', s?.key ? (s.path ?? '') : ''].join(' ')));
  }
  const sc = thumbs.scroller,
    grid = thumbs.body;
  pk = picks(ctx, thumbs, { book: () => book, items: () => items, shown: () => shown, nodes, sc, grid });
  // 悬停：grid 上一份委托监听（hotTracker，滚动中不更新，停下后核对一次），鼠标悬停与键盘焦点共用选中项（见文件开头）。
  // TODO(type): ui/tilekit.ts 尚未类型化，选项形状按推断取
  const hot = hotTracker(grid, {
    tile: '.ov-item:not(.fold), .ov-item.fold > .fold-tile',
    scroller: sc,
    pin: () => lock,
    onHot(next: HTMLElement | null) {
      if (next) buttons(next); // 悬停层按需建
      if (own) return;
      if (next) {
        const i = +next.closest<HTMLElement>('.ov-item')!.dataset.i!;
        if (i !== sel) {
          follow = false;
          select(i, false, true);
        }
        card(i);
      } else if (nodes.get(sel)) setHot(nodes.get(sel)); // 指针离开列表：选中项仍是 hot
    },
  } as never);
  // 虚拟书页的「在原书中显示」（TR 按钮组，首次 hot 时建）：与文件栏等处的同名按钮同一图标、文案与动作（ctx.marks.originLook / showOrigin）。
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
    let tile: (OverviewItem & { i: number; fold: number[] }) | null = null; // 正在累积的折叠块（被折叠的页连续时同一个）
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
    setTier(grid, w); // 列宽 ≥ MIN_COL，恒为 l 档；仍照规矩在重算列宽处调一次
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
        // 折叠块：小图、「×N」与「已折叠」由 ctx.fold.tile 画，没有书签角标与页码。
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
        // TODO(type): ui/tilekit.ts 尚未类型化，选项形状按推断取
        node = tileRoot(make('div', 'ov-item'), { kind: 'page', av: kind0, profile: 'full' } as never) as PageNode;
        node.dataset.i = String(i);
        node.dataset.name = page.name;
        node.setAttribute('role', 'option');
        slot(node, 'bk').classList.add('ov-img');
        // 页码（BL，hot / cur 时出现，样式 overview.css）；书签数在它后面（count）。
        // TODO(type): ui/tilekit.ts 尚未类型化，选项形状按推断取
        const num = chip(null, String(i + 1), { min: 'l' } as never);
        num.classList.add('ov-n');
        slot(node, 'bl').append(num);
        if (kind0 === 'image') {
          node.title = shownName(page); // 视频、音频显示文件详情框
          // 图片页的文件名条：hot / cur 时出现（视频、音频的在占位小块里，常驻）。
          nameBar(node, nameOf({ kind: 'page', av: 'image', file: shownName(page) }, (grid.dataset.tier || 'l') as Tier));
          setLoad(node, true);
        } else node.classList.add('t-nm-on'); // 占位小块里有常驻的名称条：页码、书签数在它上方
        restate(node, i);
        count(node, i);
        pk.paint(node, i);
        place(node, i);
        grid.append(node);
        nodes.set(i, node);
      }
      // 已在队列里的只更新优先级（imageJob 对同一个槽位不会重复读取）；缓存命中时立即显示。
      // 视频、音频：固定样式的占位（media.ts）；视频叠上真实画面（ctx.frames，持久化，只为可见项生成），音频不读文件。
      const kind = pageKind(page),
        bk = node.firstChild as ImageSlot;
      if (kind !== 'image') {
        if (!bk.firstChild) bk.append(ctx.mediaTile(page, b));
        if (kind === 'video') ctx.frames.show(bk, b, page, visible);
        return;
      }
      imageJob(
        bk,
        () => view.hooks.file!(b, page),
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
  // 解码后补齐的真实尺寸：总览按选中项保持位置重排（网格的格子不变，只更新长条标记），正文也一起重排（与 view.ts 自己测量时一致）。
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
  // 音频的图的比例：先用上次得到的（打开时不跳），取到的不同就重排（已建的格子原地移动，不重建、不闪烁）；封面换了（'cover'）重新取。
  // 虚拟书的音频来自多本原书，各按各的封面。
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
  // 用键盘选中后，补齐尺寸的重排仍保证选中项完整可见；读者自己滚动后不再干预。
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
  // 书签数（BL 的角标，页码之后）：只在个数变化时替换（ctx.on('marks')）。
  function count(node: PageNode, i: number): void {
    const n = pm.get(i)?.n ?? 0;
    if (node._mk === n) return;
    node._mk = n;
    const bl = slot(node, 'bl');
    bl.querySelector(':scope>.ov-mk')?.remove();
    if (!n) return;
    // TODO(type): ui/tilekit.ts 尚未类型化，选项形状按推断取
    const el = chip('bookmark', String(n), { tone: 'accent', fill: true, keep: 'text' } as never);
    el.classList.add('ov-mk');
    bl.append(el);
  }
  // 页表变了（虚拟书的移动、移除、添加，别的窗口的改动）：按页名对应新旧格子，选中项与阅读位置留在原来的页上；
  // 还在的格子原地保留（只改序号与位置，不重读图），没了的撤掉，折叠块按新的段重建。页表没变（只是书签变了）只更新角标与说明。
  function refresh(): void {
    const b = book!,
      was = names,
      off = items[sel] ? items[sel]!.y - sc.scrollTop : null;
    names = b.pages.map((p) => p.name);
    if (!names.length) return thumbs.reload(); // 没有内容了：关闭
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
  // 选中项 = hot（鼠标悬停与键盘共用，同一时间只有一格），阅读位置页 = cur；折叠块的环画在里面的 .fold-tile 上。
  const rootOf = (node: PageNode): HTMLElement => (node.classList.contains('fold') ? (node.firstChild as HTMLElement) : node);
  let own = false, // 正在由选中项去设 hot（不是指针驱动的）
    lock = false; // 键盘 / 程序移动选中后，指针真的动一下之前，指针所在的格子不抢选中
  function setHot(node: PageNode | null | undefined): void {
    own = true;
    const was = lock;
    lock = false;
    hot.set(node ? rootOf(node) : null);
    lock = was;
    own = false;
  }
  function unlock(e: PointerEvent): void {
    if (!e.movementX && !e.movementY) return; // 滚动后浏览器补发的、位置没变的移动不算
    grid.removeEventListener('pointermove', unlock);
    lock = false;
    hot.refresh();
  }
  function lockOn(): void {
    if (lock) return;
    lock = true;
    grid.addEventListener('pointermove', unlock, { passive: true });
  }
  // 一个格子的 cur / hot / aria（建出、重排、选中项或阅读位置变了时）。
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
  // 文件详情框：选中（悬停或键盘移动）的是视频、音频时弹出，其余收起；指针离开列表时收起。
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
  // 上下在同一列里移动（网格即上 / 下一行）；网格末行较短、本列下面没有格子时停在最后一张。Page Up / Down 在同一列跳过约一屏。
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
  // 跳过去：图片停在该页的上沿；视频、音频把该文件放到阅读区中央并落焦（不选中、不播放）。
  function choose(i: number): void {
    const b = book,
      s = (view.panes as unknown as Array<{ starts: number[] }>)[0].starts; // TODO(type): ReaderView.panes 仍是 Todo（view.ts 归 reader1）
    thumbs.close();
    if (b && ctx.current === b && s.length === b.pages.length + 1) {
      view.browsing = false;
      // 折叠块：落在对应的折叠行中央（view.onRow），不改模式。
      if (items[i]?.fold) ctx.motion.to({ i, f: 0.5 }, { owner: 'thumb' });
      else if (pageKind(b.pages[i]) !== 'image') ctx.motion.to({ i, f: 0.5 }, { focus: i, owner: 'thumb' });
      // 落焦到它（书首 / 书尾无法居中时也是它）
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
  // 中键：视频、音频的格子进入播放器模式并播放（ui/middle.ts middle），全屏缩略图不关闭。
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
  // 折叠规则变了：格子与折叠块整体重建，选中项与阅读位置换成代表它们的格子。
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
