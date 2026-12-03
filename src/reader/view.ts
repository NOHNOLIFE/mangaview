import type { Book, Page, ReadingAnchor } from '../types/model.ts';
import type {
  EdgeZoneElement,
  FoldResult,
  FoldRowElement,
  FoldRun,
  PageNodeElement,
  PagePos,
  PageTarget,
  ReaderPane,
  ReaderView,
  ViewHooks,
  ViewPosition,
} from './types.ts';
import { at, point, offsets, shownName, pageKind, videoWidth } from '../core/model.ts';
import { collapse, runAt, FOLD_TILE_H } from '../core/fold.ts';
import { imageJob, release, reading } from './imagequeue.ts';
import { pageKey } from './thumbs.ts';
import { limits, BAR_H, BAR_GAP } from './limits.ts';
import { midName } from '../ui/names.ts';
import { stop as stopFling, dragging } from '../ui/dragscroll.ts';
import { tileRoot as makeTileRoot, slot as tileSlot, setLoad, setBad, setTier } from '../ui/tilekit.ts';

interface HeldAnchor {
  anchor: ReadingAnchor | null;
  end: boolean;
}
interface HaltedState {
  anchor: ReadingAnchor | null;
}

const SHIFT_IDLE = 200; // 滚动停下这么久（毫秒）后再考虑换窗
const FOLD_MS = 200; // 折叠变化时视野内的过渡（毫秒）
// 保险区（见 Reader 的「保险区」）的高度：正文首页之前、末页之后各一段，等于总控栏 / 顶部工具栏的高度加上下各一份边距。
export const ZONE_H = BAR_H + 2 * BAR_GAP;
// 缩略图栏的页节点就是格子根（ui/tilekit.ts，规格 {HiBako_H}/pwa/docs/guide/ui/tile-ui.md）：画面放在它的 .t-bk 里（imageJob 会整个替换槽位里的内容，
// 不能直接用格子根，否则角标、前置标记会被一并清掉）；读图、占位、视频画面、停止读取都以 .t-bk 为槽位（mvBk）；
// 加载中 = .is-load、读不出 = .is-bad（.t-bk 里写文件名）；书签数、刻线、前置标记由 marks/pagemarks.ts 经 hooks.page 画在格子根上。
// 正文的图片页读取 / 解码期间同样是 .is-load（占位扫光 + 页序号），页上叠 hooks.spin 给的加载动画（ui/spinner.ts，延迟约 0.3 秒出现，绝对定位、不改页的尺寸）；
// 读到图（imageJob 换掉槽位里的内容）或读不出时撤掉。缩略图栏的格子太小，不叠加载动画。
const slotOf = (node: PageNodeElement): HTMLElement => node.mvBk ?? node;
// 移除一行折叠行（或缩略图栏里的折叠块）：其中的小图停止读取（release）。
function dropRow(row: FoldRowElement): void {
  for (const c of row.querySelectorAll('.fold-cell')) release(c);
  row.remove();
}

// 正文的窗口化（超长的书）：排版坐标 panes[0].starts 是整本书的坐标（书坐标）；DOM 里的长条高度不超过 limits.strip，
// 窗口起点 base（整数像素）：DOM 坐标 = 书坐标 − base。总高不超过上限时 base 恒为 0，与不窗口化完全相同。
// - 读写正文的滚动位置一律用书坐标的接口：top（读写；写入时夹在 0..max）、height（相当于 scrollHeight）、max、
//   scrollTo(y, smooth)；DOM 里的节点位置（offsetTop 等）换成书坐标时加上 base。按相对位移直接写 scrollTop 的（拖动与惯性）不受影响。
// - 换窗：base 与 scrollTop 同步平移、同一任务内重画槽位，画面不动、书坐标不变，不算用户滚动。书首 / 书尾那一侧不算窗口边缘。
//   滚动停下 SHIFT_IDLE 毫秒（且不在拖动）时离窗口边缘不到 1/4 窗口就换；滚动中离边缘不到 1/8 窗口立即换；
//   写入 top 时目标落在窗口外或 1/8 的边缘带里，直接换到以目标为中心的窗口（跳转、书首 / 书尾、恢复阅读位置）。
// - 缩略图栏（panes[1]）不窗口化。
// 保险区：正文长条在首页之前、末页之后各有一段 ZONE_H 高的区域（.edge-zone），属于长条、随正文滚动，不是页：
// - panes[0].starts 整体下移 ZONE_H（starts[0] = ZONE_H），总高 total() = 末页的下沿 + ZONE_H；top / height / max、窗口化、运动器、
//   自动滚动都按总高算，于是「书首」（top = 0）露出顶部保险区，「书尾」（max）露出底部保险区，打开新书从最顶开始。
//   页序号、阅读位置、书签的坐标（按页 {i, f}）不变；进度 position().ratio 按页算（末页的下沿到视窗底即 100%）。
// - 内容由 hooks.zone(元素, 书, 'top' | 'end') 填充（reader/zones.ts：一整行书的封面，当前书在正中）：
//   进入视窗时、换书后、zonesStale() 标记过期后再次显示时重填。单文件模式没有保险区（total 即末页下沿）。
// 折叠（reader/fold.ts，规则在 core/fold.ts）：hooks.fold(书) 给出当前规则下的折叠结果 {hide, runs, sig}（没有折叠为 null，单文件模式不调用）。
// - 正文里被折叠的页高度为 0，连续的一段共用一行折叠行（.fold-row，行高记在段首页上，collapse）；页序号、书签、阅读位置的坐标不变，
//   at 落在折叠行上时即该段的第一页。跳到被折叠的页（place）落在它所在的折叠行上。
// - 重画按段跳过被折叠的页（不逐页遍历），折叠行放在 rows（段首页序号 → 节点，不在 slots 里：别处按页找节点时不会拿到它），
//   正文里的内容由 hooks.row(行, 书, a, b, visible) 填充。缩略图栏同样：连续的一段合成一个折叠块（.fold-slot，高 FOLD_TILE_H），
//   内容由 hooks.tile(格子, 书, a, b) 填充；点它与点被折叠的页相同，正文落在对应的折叠行上。
// 暂停（pause / resume）：播放器模式（media/deck.ts）盖住阅读区期间，不因尺寸变化重排、不重画（不读图），恢复时按进入前的锚点重排一次。
// - refold()：规则变了之后重排（锚点是阅读位置所在的页，它被折叠时取所在的折叠行），视野内的页与折叠行做位移加淡入的过渡。
export class Reader implements ReaderView {
  main: HTMLElement;
  preview: HTMLElement;
  hooks: ViewHooks;
  fit: boolean;
  panes: [ReaderPane, ReaderPane];
  folded: FoldResult | null;
  base: number;
  goal: number | null;
  go: ((pos: PagePos, focus: number | null) => number | null) | null;
  span: number;
  scrollSubs: Set<() => void>;
  scrolled: boolean;
  zones: EdgeZoneElement[];
  book: Book | null = null;
  previousTop: number | undefined;
  correctedTop = 0;
  up = false;
  browsing = false;
  held: HeldAnchor | null = null;
  heldTimer = 0;
  capTimer = 0;
  shiftTimer = 0;
  viewH: number | undefined;
  relaying = 0;
  frame = 0;
  cap: number;
  single: boolean;
  keep: ReadingAnchor | null;
  halted: HaltedState | null;

  constructor(main: HTMLElement, preview: HTMLElement, hooks: ViewHooks) {
    this.main = main;
    this.preview = preview;
    this.hooks = hooks;
    this.fit = true;
    const makePane = (el: HTMLElement): ReaderPane => ({
      el,
      strip: el.firstElementChild as HTMLElement,
      slots: new Map(),
      rows: new Map(),
      starts: [0],
    });
    this.panes = [makePane(main), makePane(preview)];
    // 缩略图栏：画面一出现（img / canvas 放进 .t-bk）就撤掉 .is-load（imageJob 的 ready 在拖动、滚动中会推迟到停下后，不能靠它）；整个栏一个观察者。
    new MutationObserver((records) => {
      for (const r of records) {
        const target = r.target;
        if (
          target instanceof HTMLElement &&
          target.classList.contains('t-bk') &&
          target.parentElement?.classList.contains('is-load')
        )
          for (const n of r.addedNodes)
            if (n instanceof Element && (n.localName === 'img' || n.localName === 'canvas'))
              setLoad(target.parentElement, false);
      }
    }).observe(this.panes[1].strip, { childList: true, subtree: true });
    this.folded = null; // 当前排版用的折叠结果（见类前的「折叠」）
    this.base = 0; // 窗口起点（书坐标，整数像素）
    this.goal = null; // 运动器正在滑向的视窗顶部（reader/motion.ts；缩略图栏直接对准它）
    this.go = null; // 运动器的跳转（reader/motion.ts 接上，fromPreview 用）
    this.span = 0; // 正文长条在 DOM 里的高度
    this.scrollSubs = new Set(); // onScroll 的订阅
    this.scrolled = false;
    // 两个保险区（见类前的「保险区」）：不在视窗里时 mvShown 为假，下次进入视窗时重填。
    this.zones = (['top', 'end'] as const).map((which) => {
      const z = document.createElement('div') as EdgeZoneElement;
      z.className = 'edge-zone ' + which;
      z.mvWhich = which;
      z.hidden = true;
      return z;
    });
    main.addEventListener(
      'scroll',
      () => {
        const top = this.top;
        this.edges();
        if (top === this.previousTop) return this.schedule(); // 只是换窗：书坐标没变
        if (top !== this.correctedTop) {
          this.up = top < (this.previousTop || 0);
          this.browsing = false;
        }
        // 用户滚动结束缩放锚定；靠近书尾时浏览器把校正后的位置夹到最大值，不算用户滚动。
        if (this.held && Math.abs(top - this.correctedTop) >= 1 && !(this.correctedTop > top && top >= this.max - 1))
          this.held = null;
        this.previousTop = top;
        this.follow();
        this.scrolled = true;
        this.schedule();
        hooks.progress();
      },
      { passive: true },
    );
    for (const type of ['wheel', 'pointerdown'])
      preview.addEventListener(
        type,
        () => {
          this.browsing = true;
        },
        { passive: true },
      );
    preview.addEventListener('scroll', () => this.schedule(), { passive: true });
    const resize = new ResizeObserver(() => this.resized());
    resize.observe(main);
    resize.observe(preview);
    this.cap = Infinity;
    // 单文件模式（single.ts）：每页的槽高 = 视窗高度，图片按窗口完整显示，视频、音频面板在槽内居中。
    // keep：最近一次按页内位置跳转（书签、缩略图、进入单文件模式时的阅读位置）的 {name, f}，仍在该页时 anchor() 原样返回，退出后回到同一处。
    this.single = false;
    this.keep = null;
    this.halted = null; // 播放器模式期间暂停（pause / resume）：{anchor}
    main.style.setProperty('--vh', main.clientHeight + 'px');
  }
  // ---- 书坐标的滚动位置（见类前的「窗口化」）
  get top(): number {
    return this.base + this.main.scrollTop;
  }
  set top(y: number) {
    const main = this.main;
    if (this.whole()) {
      main.scrollTop = y; // 不窗口化：与直接写 scrollTop 相同（浏览器夹在可滚动范围内）
      return;
    }
    y = Math.min(Math.max(0, +y || 0), this.max);
    const dom = y - this.base,
      band = limits.strip / 8;
    if (dom < (this.base > 0 ? band : 0) || dom + main.clientHeight > this.span - (this.base < this.last() ? band : 0))
      this.rebase(y);
    else main.scrollTop = dom;
  }
  // 总高（相当于 scrollHeight）：窗口在书尾（或不窗口化）时取浏览器的实际值。
  get height(): number {
    const T = this.total();
    return this.base + this.span < T - 0.5 ? Math.round(T) : this.base + this.main.scrollHeight;
  }
  get max(): number {
    return Math.max(0, this.height - this.main.clientHeight);
  }
  // 滚到 y：smooth 时目标在当前窗口里就平滑滚动，否则直接定位。
  scrollTo(y: number, smooth = false): void {
    const dom = y - this.base;
    if (smooth && dom >= 0 && dom + this.main.clientHeight <= this.span + 0.5)
      this.main.scrollTo({ top: dom, behavior: 'smooth' });
    else this.top = y;
  }
  whole(): boolean {
    return !this.base && this.span >= this.total() - 0.5;
  }
  last(): number {
    return Math.max(0, Math.ceil(this.total() - limits.strip));
  }
  // 保险区的高度（单文件模式、没有页时为 0）与正文的总高（书坐标，含两个保险区）。
  get pad(): number {
    return this.single || !this.book?.pages.length ? 0 : ZONE_H;
  }
  total(): number {
    return (this.panes[0].starts.at(-1) ?? 0) + this.pad;
  }
  // 保险区的内容过期了（书名、前后两本书变化）：显示着的立即重填，其余下次进入视窗时重填。
  zonesStale(): void {
    for (const z of this.zones) z.mvStale = true;
    this.schedule();
  }
  // 换到以 y 为视窗顶部时视窗居中的窗口：base 与 scrollTop 同步平移，同一任务内重画槽位。
  rebase(y = this.top): void {
    const p = this.panes[0],
      T = this.total(),
      L = limits.strip,
      H = this.main.clientHeight;
    clearTimeout(this.shiftTimer);
    this.shiftTimer = 0;
    this.base = Math.min(this.last(), Math.max(0, Math.round(y + H / 2 - L / 2)));
    this.span = Math.min(L, T - this.base);
    p.strip.style.height = this.span + 'px';
    this.main.scrollTop = y - this.base;
    this.paint();
  }
  // 滚动中检查离窗口边缘的距离：不到 1/8 窗口立即换窗，不到 1/4 窗口等滚动停下后再换。
  room(): number {
    const dom = this.main.scrollTop;
    return Math.min(
      this.base > 0 ? dom : Infinity,
      this.base < this.last() ? this.span - dom - this.main.clientHeight : Infinity,
    );
  }
  edges(): void {
    if (this.whole()) return;
    const room = this.room();
    if (room < limits.strip / 8) return this.rebase();
    clearTimeout(this.shiftTimer);
    this.shiftTimer = room < limits.strip / 4 ? setTimeout(() => this.idleShift(), SHIFT_IDLE) : 0;
  }
  idleShift(): void {
    this.shiftTimer = 0;
    if (this.whole() || this.room() >= limits.strip / 4) return;
    if (dragging()) this.shiftTimer = setTimeout(() => this.idleShift(), SHIFT_IDLE);
    else this.rebase();
  }
  // 视频的高度封顶值（阅读视窗高度）：窗口尺寸停止变化约 200ms 后才重新计算，拖动过程中占位高度不变；
  // 期间视窗变矮时，画面在原占位里按 --vh 临时等比缩小（media/shell.css）。重算时沿用缩放锚点（held）。
  recap(): void {
    const h = this.main.clientHeight;
    if (this.halted || !h || h === this.cap) return;
    const had = this.cap !== Infinity;
    this.cap = h;
    if (had && this.book?.pages.some((p) => pageKind(p) === 'video')) {
      this.layout();
      this.paint();
    }
  }
  // 媒体读到帧尺寸后：与图片解码后相同，按锚点重排并保存。
  sized(page: Page, w: number, h: number): void {
    if (page.w === w && page.h === h) return;
    const anchor = this.held ? this.held.anchor : this.anchor();
    page.w = w;
    page.h = h;
    this.layout(anchor);
    this.hooks.measured();
  }
  // 暂停 / 恢复（播放器模式盖住了阅读区，media/deck.ts）：暂停期间不因尺寸变化重排、不重画（不读图、不挂媒体源），记下进入前的锚点；
  // 恢复时按这个锚点重排、重画一次。
  pause(): void {
    if (this.halted) return;
    this.halted = { anchor: this.held ? this.held.anchor : this.anchor() };
  }
  resume(): void {
    const h = this.halted;
    if (!h) return;
    this.halted = null;
    this.held = null;
    clearTimeout(this.heldTimer);
    this.main.style.setProperty('--vh', this.main.clientHeight + 'px');
    this.cap = this.main.clientHeight || Infinity;
    this.layout(h.anchor);
    this.paint();
  }
  // 阅读区尺寸变化（窗口缩放、侧栏停靠或调宽、进出全屏）：视窗中心处的内容不动。
  // 一次连续缩放的锚点在开始时按变化前的视窗高度取一次，沿用到停下（约 500ms 无变化）或用户滚动，不从已经漂移的滚动位置重新推导；
  // 重排后在同一帧内重画页面位置，不留一帧"滚动位置已更新、页面还在旧位置"的画面（缩放时来回跳动的原因）。
  resized(): void {
    if (this.halted) return; // 播放器模式期间不重排（pause / resume）
    const main = this.main,
      top = this.top,
      h = this.viewH ?? main.clientHeight;
    if (!this.held)
      this.held = {
        anchor: this.anchor(h),
        end: top >= 1 && this.height - top - Math.max(h, main.clientHeight) <= 1,
      };
    clearTimeout(this.heldTimer);
    this.heldTimer = setTimeout(() => {
      this.held = null;
    }, 500);
    main.style.setProperty('--vh', main.clientHeight + 'px');
    clearTimeout(this.capTimer);
    this.capTimer = setTimeout(() => this.recap(), 200);
    this.layout();
    this.paint();
  }
  clear(p: ReaderPane): void {
    for (const el of p.slots.values()) release(slotOf(el));
    p.slots.clear();
    for (const row of p.rows.values()) dropRow(row);
    p.rows.clear();
    p.strip.replaceChildren();
    if (p === this.panes[0]) for (const z of this.zones) z.mvShown = false;
  }
  // 换上新的折叠结果 next：新被折叠的页卸下节点（媒体页随之卸载、当前曲目停放），折叠行与缩略图栏的折叠块全部重建。
  refit(next: FoldResult | null): void {
    for (const p of this.panes) {
      for (const [i, node] of p.slots)
        if (next?.hide[i]) {
          release(slotOf(node));
          node.remove();
          p.slots.delete(i);
        }
      for (const row of p.rows.values()) dropRow(row);
      p.rows.clear();
    }
  }
  // 折叠规则变了（reader/fold.ts）：按锚点 anchor（省略为当前的阅读位置）重排，fix() 在重排之后、重画之前再调整位置（如图片上沿对齐视窗顶），
  // 视野内的页与折叠行做位移加淡入的过渡（约 200ms，减少动态效果时没有）。结果没变时返回 false。
  refold(anchor?: ReadingAnchor | null, fix?: (() => void) | null): boolean {
    if (!this.book) return false;
    const next = (!this.single && this.hooks.fold?.(this.book)) || null;
    if ((next?.sig ?? null) === (this.folded?.sig ?? null)) {
      this.folded = next;
      return false;
    }
    const p = this.panes[0],
      main = this.main,
      H = main.clientHeight,
      moving = H > 0 && !matchMedia('(prefers-reduced-motion: reduce)').matches,
      before = new Map<HTMLElement, number>(),
      nodes = (): HTMLElement[] => [
        ...p.slots.values(),
        ...p.rows.values(),
        ...this.zones.filter((z) => z.isConnected && !z.hidden),
      ];
    if (moving) for (const n of nodes()) before.set(n, n.offsetTop - main.scrollTop);
    this.layout(anchor ?? undefined);
    if (fix) {
      fix();
      this.correctedTop = this.top; // 重排的一部分，不算用户滚动
    }
    this.paint();
    if (moving)
      for (const n of nodes()) {
        const y = n.offsetTop - main.scrollTop;
        if (y > H || y + n.offsetHeight < 0) continue;
        const prevY = before.get(n);
        if (prevY === undefined) {
          n.animate(
            [
              { opacity: 0, transform: 'translateY(8px)' },
              { opacity: 1, transform: 'none' },
            ],
            {
              duration: FOLD_MS,
              easing: 'ease-out',
            },
          );
          continue;
        }
        const d = prevY - y;
        if (Math.abs(d) > 0.5)
          n.animate([{ transform: 'translateY(' + d + 'px)' }, { transform: 'none' }], {
            duration: FOLD_MS,
            easing: 'cubic-bezier(.2,.7,.3,1)',
          });
      }
    return true;
  }
  // 正文是否还有图在排队或读取：后台生成视频画面让位于阅读（frames.ts）。
  busy(): boolean {
    return reading();
  }
  // 第一屏还没显示出来：返回视窗里第一张还没画出（重画在下一帧）或仍在读取（.is-load）的图片页，都显示了（或读不出）为 null。
  // 视频、音频页不算（各自的画面上有加载状态），被折叠的页不算；没有书、没有页、暂停中（播放器模式）、阅读区没有尺寸时为 null。
  // 打开书的弹窗（reader/bookload.ts）据此判断打开完成。
  loading(): Page | null {
    const book = this.book,
      p = this.panes[0],
      H = this.main.clientHeight;
    if (!book?.pages.length || this.halted || !H || p.starts.length !== book.pages.length + 1) return null;
    const top = this.top,
      first = at(p.starts, top).i,
      last = at(p.starts, top + H - 1).i;
    for (let i = first; i <= last; i++) {
      const page = book.pages[i];
      if (!page || this.folded?.hide[i] || pageKind(page) !== 'image') continue;
      const node = p.slots.get(i);
      if (!node || node.classList.contains('is-load')) return page;
    }
    return null;
  }
  show(book: Book | null, anchor?: ReadingAnchor | null): void {
    for (const p of this.panes) this.clear(p);
    this.book = book;
    this.browsing = false;
    this.held = null;
    this.keep = null;
    stopFling();
    clearTimeout(this.shiftTimer);
    this.base = 0;
    this.main.scrollTop = 0;
    this.preview.scrollTop = 0;
    this.cap = this.main.clientHeight || Infinity;
    this.layout(anchor || null);
  }
  anchor(h = this.main.clientHeight): ReadingAnchor | null {
    if (this.single) return this.singleAnchor(h);
    if (!this.book?.pages.length || this.panes[0].starts.length !== this.book.pages.length + 1 || this.top < 1)
      return null;
    const { i, f } = at(this.panes[0].starts, this.top + h / 2);
    return { name: this.book.pages[i].name, f };
  }
  // 单文件模式下的阅读位置：视窗中心所在的页（书首也不返回 null）；f 取 keep（仍在那一页时），否则取该页在长条里"上沿对齐视窗顶部、
  // 不高于视窗的页居中"的位置。保存的位置、书签因此在退出单文件模式后、或在长条模式下打开时同样有效。
  singleAnchor(h: number): ReadingAnchor | null {
    const pages = this.book?.pages,
      starts = this.panes[0].starts;
    if (!pages?.length || starts.length !== pages.length + 1) return null;
    const page = pages[at(starts, this.top + h / 2).i];
    if (this.keep?.name === page.name) return this.keep;
    return { name: page.name, f: this.stripF(page) };
  }
  stripF(page: Page): number {
    const H = this.main.clientHeight,
      h = this.stripH(page);
    return h > H ? H / 2 / h : 0.5;
  }
  // 该页在长条里的显示高度（与 layout 的长条排版同一规则）。
  stripH(page: Page): number {
    return offsets([page], Math.max(1, this.main.clientWidth), this.fit, this.cap)[1];
  }
  // 进入 / 退出单文件模式：停在同一页。进入时取视窗中心所在的页（含页内位置，退出时没翻页就回到原处）；退出时回到该页在长条里的位置。
  setSingle(on: boolean): void {
    on = !!on;
    if (this.single === on) return;
    const pages = this.book?.pages,
      starts = this.panes[0].starts;
    let anchor: ReadingAnchor | null = null;
    if (pages?.length && starts.length === pages.length + 1) {
      if (on) {
        const { i, f } = at(starts, this.top + this.main.clientHeight / 2);
        anchor = { name: pages[i].name, f };
      } else anchor = this.anchor();
    }
    stopFling();
    this.held = null;
    clearTimeout(this.heldTimer);
    this.single = on;
    this.keep = null;
    this.main.classList.toggle('single-file', on);
    this.layout(anchor, false);
    this.paint(); // 同一帧内按新版面重画：页的位置与滚动位置一致（当前媒体按页的位置判定）
  }
  // stick：已滚到书尾时重排后仍停在书尾（单文件模式下不需要：每页的位置是确定的；进出单文件模式时也不用，要停在同一页）。
  layout(anchor: ReadingAnchor | null = this.held ? this.held.anchor : this.anchor(), stick = !this.single): void {
    const nav = this.panes[1],
      H = this.preview.clientHeight,
      main = this.main;
    // 已滚到书尾时，补齐图片尺寸后仍停在书尾，“再按一次切书”才可靠。
    const end = stick && (this.held ? this.held.end : this.top >= 1 && this.height - this.top - main.clientHeight <= 1);
    if (!H) this.browsing = false;
    // 读者正在独立浏览缩略图时，补齐图片尺寸不能把导航拉回正文。
    const navPos = this.browsing && nav.starts.length > 1 ? at(nav.starts, this.preview.scrollTop + H / 2) : null;
    main.classList.toggle('natural-size', this.single && !this.fit);
    const fold = (!this.single && this.book && this.hooks.fold?.(this.book)) || null;
    if ((fold?.sig ?? null) !== (this.folded?.sig ?? null)) this.refit(fold);
    this.folded = fold;
    for (const [k, p] of this.panes.entries()) {
      if (!k && this.single) {
        const vh = Math.max(1, main.clientHeight);
        p.starts = Array.from({ length: (this.book?.pages.length || 0) + 1 }, (_, i) => i * vh);
        this.fitWindow(p);
        continue;
      }
      p.starts = offsets(
        this.book?.pages || [],
        Math.max(1, p.el.clientWidth),
        k === 1 || this.fit,
        k ? Infinity : this.cap,
        k === 1,
      );
      if (fold) p.starts = collapse(p.starts, fold.runs, k ? FOLD_TILE_H : undefined);
      if (k) {
        p.strip.style.height = (p.starts.at(-1) ?? 0) + 'px';
        setTier(p.el, Math.max(1, p.el.clientWidth)); // 格子宽 = 栏宽（本来就要重算页高的地方切一次档位）
      } else {
        const pad = this.pad;
        if (pad) p.starts = p.starts.map((y) => y + pad); // 首页之前的保险区
        this.fitWindow(p);
      }
    }
    const i = anchor ? (this.book?.pages.findIndex((p) => p.name === anchor.name) ?? -1) : -1;
    if (i >= 0 && anchor) this.place({ i, f: anchor.f });
    else this.top = 0;
    if (end && i >= 0) this.top = this.height;
    this.correctedTop = this.top;
    this.viewH = main.clientHeight;
    if (navPos) this.preview.scrollTop = point(nav.starts, navPos) - H / 2;
    this.follow();
    this.schedule();
    this.hooks.laid?.();
  }
  // 重排后正文长条在 DOM 里的高度：不超过上限时就是全书（base 为 0），否则沿用当前窗口（夹在新的范围内），由随后的定位决定是否换窗。
  fitWindow(p: ReaderPane): void {
    const T = this.total();
    this.base = T <= limits.strip ? 0 : Math.min(this.base, this.last());
    this.span = Math.min(T, T - this.base, limits.strip);
    p.strip.style.height = this.span + 'px';
  }
  // 下一帧按当前锚点重排一次（多张缩略图补齐尺寸时合并）。
  relayout(): void {
    if (this.relaying) return;
    this.relaying = requestAnimationFrame(() => {
      this.relaying = 0;
      if (!this.book) return;
      this.layout(this.held ? this.held.anchor : this.anchor());
      this.paint(); // 同一帧内按新版面重画：不留一帧「滚动位置已更新、页面还在旧位置」
      this.hooks.measured();
    });
  }
  // 页码与整体进度，供页码浮标、工具栏和书架显示。进度按页算：首页的上沿在视窗顶及以上为 0，末页的下沿到视窗底即 1（不含保险区）。
  position(): ViewPosition | null {
    const n = this.book?.pages.length || 0,
      starts = this.panes[0].starts;
    if (!n || starts.length !== n + 1) return null;
    const top = this.top,
      H = this.main.clientHeight,
      { i } = at(starts, top + H / 2),
      span = starts[n] - starts[0] - H;
    return { i, n, ratio: span > 0 ? Math.min(1, Math.max(0, (top - starts[0]) / span)) : 1 };
  }
  // 跳到页内位置 pos 时实际的落点：被折叠的页落在它所在的折叠行中央（运动器 reader/motion.ts 的 to 也经它），其余原样。
  onRow(pos: PagePos): PagePos;
  onRow(pos: PageTarget): PageTarget;
  onRow(pos: PageTarget): PageTarget {
    const run = !this.single && this.folded ? runAt(this.folded.runs, pos.i) : null;
    return run && run[0] !== pos.i ? { i: run[0], f: 0.5 } : pos;
  }
  // 跳到页内位置（书签、媒体、缩略图栏）：先停住拖动后的惯性。
  jump(pos: PageTarget): void {
    stopFling();
    this.place(pos);
  }
  // 只定位、不打断惯性：补齐尺寸后的重排保持锚点也走这里，惯性在新位置上继续。
  // 单文件模式下页内位置 f 只决定落在哪一页（停在该页的上沿），带 f 的位置记为 keep，退出单文件模式时回到它。
  place(pos: PageTarget): void {
    pos = this.onRow(pos);
    if (this.single) {
      const page = this.book?.pages[pos.i];
      if (page && pos.f != null) this.keep = { name: page.name, f: pos.f };
      this.top = this.panes[0].starts[pos.i] ?? 0;
      return;
    }
    this.top = point(this.panes[0].starts, { i: pos.i, f: pos.f ?? 0 }) - this.main.clientHeight / 2;
  }
  // 点击缩略图栏：图片按点击处在缩略图里的位置定位；视频、音频把该文件放到阅读区中央并落焦（不选中、不播放）。
  // 有运动器（go，reader/motion.ts 接上：go(位置, 落焦的页序号或 null)）时经它滑过去，否则直接定位。
  fromPreview(y: number): void {
    if (!this.book) return;
    this.browsing = false;
    const pos = at(this.panes[1].starts, this.preview.scrollTop + y),
      page = this.book.pages[pos.i],
      media = !!page && pageKind(page) !== 'image',
      to = media || this.folded?.hide[pos.i] ? { i: pos.i, f: 0.5 } : pos; // 折叠块：落在对应的折叠行中央
    if (this.go) {
      this.go(to, media ? pos.i : null);
      return;
    }
    this.jump(to);
    this.follow();
  }
  // 缩略图栏跟随阅读位置：视窗中心对应的位置滚到缩略图栏中央（读者正在独立浏览缩略图栏时不动）。不画视窗对应的区域。
  follow(): void {
    if (!this.book?.pages.length || !this.preview.clientWidth || this.browsing) return;
    const [body, nav] = this.panes,
      mid = (this.goal ?? this.top) + this.main.clientHeight / 2; // 正文在滑动时直接对准目标（goal），运动期间不逐帧跟随
    this.preview.scrollTop = point(nav.starts, at(body.starts, mid)) - this.preview.clientHeight / 2;
  }
  schedule(): void {
    if (!this.frame && !this.halted)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.paint();
        if (this.scrolled) {
          this.scrolled = false;
          for (const fn of this.scrollSubs) fn();
        }
      });
  }
  // 正文滚动的订阅：用户滚动（或运动器、惯性带动的滚动，不含换窗）之后，每帧至多调用一次 fn（在这一帧的重画之后），
  // 其余模块不必各自在 #reader 上挂 scroll 监听。返回取消订阅的函数。
  onScroll(fn: () => void): () => void {
    this.scrollSubs.add(fn);
    return () => {
      this.scrollSubs.delete(fn);
    };
  }
  // 一段被折叠的页 [a, b)：正文里是一行折叠行（.fold-row，内容由 hooks.row 填充），缩略图栏里是一个折叠块（.fold-slot，hooks.tile），
  // 位置与段首页相同（reader/fold.ts）。
  row(p: ReaderPane, [a, b]: FoldRun, base: number, visible: boolean): void {
    const book = this.book;
    if (!book) return;
    let row: FoldRowElement | undefined = p.rows.get(a);
    const nav = p === this.panes[1];
    if (row && row.mvEnd !== b) {
      dropRow(row);
      row = undefined;
    }
    if (!row) {
      row = document.createElement('div') as FoldRowElement;
      row.className = nav ? 'fold-slot' : 'fold-row';
      row.mvEnd = b;
      p.strip.append(row);
      p.rows.set(a, row);
    }
    row.style.top = p.starts[a] - base + 'px';
    row.style.height = p.starts[a + 1] - p.starts[a] + 'px';
    if (nav) this.hooks.tile?.(row, book, a, b, visible);
    else this.hooks.row?.(row, book, a, b, visible);
  }
  // 两个保险区的位置与内容（见类前的「保险区」）：只在当前窗口里放得下时显示；进入视窗、换书或过期时经 hooks.zone 重填。
  edgeZones(top: number, H: number): void {
    const p = this.panes[0],
      pad = this.pad,
      book = this.book;
    for (const z of this.zones) {
      const y = z.mvWhich === 'top' ? 0 : (p.starts.at(-1) ?? 0),
        dom = y - this.base,
        on = pad > 0 && dom >= -0.5 && dom + pad <= this.span + 0.5;
      if (!on) {
        z.hidden = true;
        z.mvShown = false;
        continue;
      }
      if (z.parentNode !== p.strip) p.strip.append(z);
      z.hidden = false;
      z.style.top = dom + 'px';
      z.style.height = pad + 'px';
      const visible = y + pad > top && y < top + H;
      if (book && visible && (!z.mvShown || z.mvBook !== book || z.mvStale)) {
        z.mvBook = book;
        z.mvStale = false;
        this.hooks.zone?.(z, book, z.mvWhich);
      }
      z.mvShown = visible;
    }
  }
  paint(): void {
    if (this.halted) return;
    const book = this.book;
    for (const [k, p] of this.panes.entries()) {
      const { el, starts, slots } = p,
        H = el.clientHeight,
        base = k ? 0 : this.base,
        top = base + el.scrollTop;
      if (!book?.pages.length || !H) {
        if (slots.size || p.rows.size) this.clear(p);
        if (!k) for (const z of this.zones) z.hidden = true;
        continue;
      }
      if (!k) this.edgeZones(top, H);
      // 被折叠的页按段跳过：可见范围、前后各一项都以「页或折叠行（折叠块）」为单位（unit：段内的页即段首）。
      const fold = this.folded,
        hide = fold?.hide,
        n = book.pages.length,
        unit = (i: number): number => (fold && hide?.[i] ? (runAt(fold.runs, i)?.[0] ?? i) : i);
      // 单文件模式下停在整页上时，下一页的上沿正好在视窗下缘：不算可见（不为它挂媒体源）。
      const first = unit(at(starts, top).i),
        last = unit(at(starts, top + H - (!k && this.single ? 1 : 0)).i);
      const lo = first > 0 ? unit(first - 1) : 0,
        hi = Math.min(n - 1, fold && hide?.[last] ? (runAt(fold.runs, last)?.[1] ?? last + 1) : last + 1);
      for (const [i, node] of slots)
        if (i < lo || i > hi || hide?.[i]) {
          release(slotOf(node));
          node.remove();
          slots.delete(i);
        }
      for (const [a, row] of p.rows)
        if (a < lo || a > hi || !fold || !hide?.[a] || runAt(fold.runs, a)?.[0] !== a) {
          dropRow(row);
          p.rows.delete(a);
        }
      for (let i = lo; i <= hi; i++) {
        if (fold && hide?.[i]) {
          const r = runAt(fold.runs, i);
          if (r) {
            this.row(p, r, base, i >= first && i <= last);
            i = r[1] - 1;
            continue;
          }
        }
        const page = book.pages[i];
        let node = slots.get(i);
        if (!node) {
          node = document.createElement('div') as PageNodeElement;
          node.className = 'page';
          node.dataset.name = page.name;
          node.dataset.n = String(i + 1);
          // 缩略图栏里的图片悬停时显示文件名；视频、音频显示文件详情框（media/filecard.ts，overview.ts 接上），不设提示。
          if (k && pageKind(page) === 'image') node.title = shownName(page);
          if (k) {
            const av = pageKind(page);
            makeTileRoot(node, { kind: 'page', av: av === 'image' ? undefined : av, profile: 'lite' });
            node.mvBk = tileSlot(node, 'bk');
            if (av === 'image')
              setLoad(node, true); // 占位扫光，读到图（ready）或读不出（fail）时撤掉
            else node.classList.add('t-nm-on'); // 占位小块自带常驻名称条：书签数角标让到它上方
            this.hooks.page?.(node, i, page); // 书签数、页内刻线、前置标记（marks/pagemarks.ts）
          } else if (pageKind(page) === 'image') {
            // 正文的图片页：读取中 = .is-load（占位扫光）+ 加载动画；imageJob 换上图或失败说明时一并清掉动画（见类前）。
            node.classList.add('is-load');
            const spin = this.hooks.spin?.();
            if (spin) node.append(spin);
          }
          p.strip.append(node);
          slots.set(i, node);
        }
        const target = slotOf(node); // 画面的槽位：缩略图栏是格子里的 .t-bk，正文是页节点自己
        node.style.top = starts[i] - base + 'px';
        node.style.height = starts[i + 1] - starts[i] + 'px';
        const kind = pageKind(page);
        // 视频、音频页交给 media.ts（hooks.media）：正文里是播放器，缩略图栏里是固定样式的占位；视频的占位上再叠真实画面（hooks.frame，持久化，只为可见项生成）。
        // visible：与视窗相交；只有它们持有媒体源，相邻页不预加载。
        if (kind !== 'image') {
          node.style.maxWidth =
            !k && kind === 'video' && !this.single ? videoWidth(page, el.clientWidth, this.fit, this.cap) + 'px' : '';
          this.hooks.media?.(target, book, page, kind, k, i >= first && i <= last);
          if (k && kind === 'video') this.hooks.frame?.(target, book, page, i >= first && i <= last); // 缩略图栏里的视频叠上真实画面（frames.ts）
          continue;
        }
        if (!k && !this.fit && page.w && !this.single) node.style.maxWidth = page.w + 'px';
        else node.style.maxWidth = '';
        const ahead = this.up ? i < first : i > last;
        const priority = (k ? 8 : 0) + (ahead ? 2 : i < first || i > last ? 4 : 0);
        imageJob(
          target,
          (variant) => this.hooks.image(book, page, { variant }),
          priority,
          !!k,
          (w: number, h: number) => {
            if (!k) node.classList.remove('is-load');
            if (page.w === w && page.h === h) return;
            // 缩略图栏补齐的尺寸（view.ts 已推迟到停下后才报告）：同一帧里的多张合并为一次重排。
            if (k) {
              page.w = w;
              page.h = h;
              return this.relayout();
            }
            const anchor = this.held ? this.held.anchor : this.anchor();
            page.w = w;
            page.h = h;
            this.layout(anchor);
            this.hooks.measured();
          },
          (e: unknown) => {
            node.classList.add('failed');
            node.classList.remove('is-load');
            node.title = shownName(page);
            if (k) {
              setLoad(node, false);
              setBad(node, true);
            }
            target.replaceChildren(this.hooks.invalid(), midName(shownName(page)));
            this.hooks.error(e, page);
          },
          pageKey(book, page),
        );
      }
    }
  }
}
