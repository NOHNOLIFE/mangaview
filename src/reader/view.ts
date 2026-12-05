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

const SHIFT_IDLE = 200;
const FOLD_MS = 200;
export const ZONE_H = BAR_H + 2 * BAR_GAP;
// 缩略图栏画面放在 .t-bk（mvBk），避免 imageJob 的 replaceChildren 清掉格子根上的角标与前置标记；
// 缩略图栏格子过小，仅正文图片页在 .is-load 期间叠加载动画。
const slotOf = (node: PageNodeElement): HTMLElement => node.mvBk ?? node;
function dropRow(row: FoldRowElement): void {
  for (const c of row.querySelectorAll('.fold-cell')) release(c);
  row.remove();
}

// 超长书的正文长条超过 limits.strip 时按书坐标窗口化（DOM 坐标 = 书坐标 - base），首尾各留 ZONE_H 保险区；
// 折叠段按段挂进 rows 以免占 slots，播放器盖住阅读区期间暂停重排与读图。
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
    this.folded = null;
    this.base = 0;
    this.goal = null;
    this.go = null;
    this.span = 0;
    this.scrollSubs = new Set();
    this.scrolled = false;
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
    // keep 保留按页内位置跳转的 {name, f}，仍在该页时直接返回，以便退出单文件模式回到原处。
    this.single = false;
    this.keep = null;
    this.halted = null;
    main.style.setProperty('--vh', main.clientHeight + 'px');
  }
  get top(): number {
    return this.base + this.main.scrollTop;
  }
  set top(y: number) {
    const main = this.main;
    if (this.whole()) {
      main.scrollTop = y;
      return;
    }
    y = Math.min(Math.max(0, +y || 0), this.max);
    const dom = y - this.base,
      band = limits.strip / 8;
    if (dom < (this.base > 0 ? band : 0) || dom + main.clientHeight > this.span - (this.base < this.last() ? band : 0))
      this.rebase(y);
    else main.scrollTop = dom;
  }
  get height(): number {
    const T = this.total();
    return this.base + this.span < T - 0.5 ? Math.round(T) : this.base + this.main.scrollHeight;
  }
  get max(): number {
    return Math.max(0, this.height - this.main.clientHeight);
  }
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
  get pad(): number {
    return this.single || !this.book?.pages.length ? 0 : ZONE_H;
  }
  total(): number {
    return (this.panes[0].starts.at(-1) ?? 0) + this.pad;
  }
  zonesStale(): void {
    for (const z of this.zones) z.mvStale = true;
    this.schedule();
  }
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
  // 视频高度封顶延迟 200ms 重算以免拖动卡顿，期间靠 --vh 在原占位内临时等比缩小。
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
  sized(page: Page, w: number, h: number): void {
    if (page.w === w && page.h === h) return;
    const anchor = this.held ? this.held.anchor : this.anchor();
    page.w = w;
    page.h = h;
    this.layout(anchor);
    this.hooks.measured();
  }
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
  // 连续缩放沿用开始前取得的锚点直到停下或用户滚动，避免从漂移的位置重算；同帧内重画防止跳动。
  resized(): void {
    if (this.halted) return;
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
  // 后台视频截帧据此让位于正文读图。
  busy(): boolean {
    return reading();
  }
  // 供加载弹窗判断首屏就绪：返回视窗中首张尚未画出或仍在加载的图片页。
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
  // 单文件模式下也返回长条等效阅读位置（优先 keep），使书签与进度在退出后仍有效。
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
  stripH(page: Page): number {
    return offsets([page], Math.max(1, this.main.clientWidth), this.fit, this.cap)[1];
  }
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
    this.paint(); // 同帧按新版面重画，确保页位置与滚动位置一致
  }
  // stick 为真时滚到书尾重排后仍贴底（「再按一次切书」才可靠）；进出单文件模式时需停在同一页故关闭。
  layout(anchor: ReadingAnchor | null = this.held ? this.held.anchor : this.anchor(), stick = !this.single): void {
    const nav = this.panes[1],
      H = this.preview.clientHeight,
      main = this.main;
    const end = stick && (this.held ? this.held.end : this.top >= 1 && this.height - this.top - main.clientHeight <= 1);
    if (!H) this.browsing = false;
    // 读者正在独立浏览缩略图时，图片补齐尺寸不把导航拉回正文。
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
        setTier(p.el, Math.max(1, p.el.clientWidth)); // 顺带在重算页高处更新 data-tier
      } else {
        const pad = this.pad;
        if (pad) p.starts = p.starts.map((y) => y + pad);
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
  fitWindow(p: ReaderPane): void {
    const T = this.total();
    this.base = T <= limits.strip ? 0 : Math.min(this.base, this.last());
    this.span = Math.min(T, T - this.base, limits.strip);
    p.strip.style.height = this.span + 'px';
  }
  relayout(): void {
    if (this.relaying) return;
    this.relaying = requestAnimationFrame(() => {
      this.relaying = 0;
      if (!this.book) return;
      this.layout(this.held ? this.held.anchor : this.anchor());
      this.paint(); // 同帧重画，避免「滚动位置已更新但页面还在旧位置」的闪烁
      this.hooks.measured();
    });
  }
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
  // 被折叠的页落在其所在折叠行中央，其余直接返回。
  onRow(pos: PagePos): PagePos;
  onRow(pos: PageTarget): PageTarget;
  onRow(pos: PageTarget): PageTarget {
    const run = !this.single && this.folded ? runAt(this.folded.runs, pos.i) : null;
    return run && run[0] !== pos.i ? { i: run[0], f: 0.5 } : pos;
  }
  jump(pos: PageTarget): void {
    stopFling();
    this.place(pos);
  }
  // 重排保锚走 place 而非 jump 以保留拖动后的惯性；单文件模式按页对齐但仍记 keep 供退出时还原。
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
  fromPreview(y: number): void {
    if (!this.book) return;
    this.browsing = false;
    const pos = at(this.panes[1].starts, this.preview.scrollTop + y),
      page = this.book.pages[pos.i],
      media = !!page && pageKind(page) !== 'image',
      to = media || this.folded?.hide[pos.i] ? { i: pos.i, f: 0.5 } : pos;
    if (this.go) {
      this.go(to, media ? pos.i : null);
      return;
    }
    this.jump(to);
    this.follow();
  }
  follow(): void {
    if (!this.book?.pages.length || !this.preview.clientWidth || this.browsing) return;
    const [body, nav] = this.panes,
      mid = (this.goal ?? this.top) + this.main.clientHeight / 2; // 运动中直接对准目标 goal，不逐帧跟随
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
  // 其余模块通过 onScroll 复用 #reader 滚动事件，每帧重画后至多触发一次。
  onScroll(fn: () => void): () => void {
    this.scrollSubs.add(fn);
    return () => {
      this.scrollSubs.delete(fn);
    };
  }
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
      const fold = this.folded,
        hide = fold?.hide,
        n = book.pages.length,
        unit = (i: number): number => (fold && hide?.[i] ? (runAt(fold.runs, i)?.[0] ?? i) : i);
      // 单文件模式下下一页上沿紧贴视窗下缘，不算可见，避免提前挂媒体源。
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
          if (k && pageKind(page) === 'image') node.title = shownName(page);
          if (k) {
            const av = pageKind(page);
            makeTileRoot(node, { kind: 'page', av: av === 'image' ? undefined : av, profile: 'lite' });
            node.mvBk = tileSlot(node, 'bk');
            if (av === 'image') setLoad(node, true);
            else node.classList.add('t-nm-on'); // 占位小块自带常驻名称条，书签角标须让到其上方
            this.hooks.page?.(node, i, page);
          } else if (pageKind(page) === 'image') {
            node.classList.add('is-load');
            const spin = this.hooks.spin?.();
            if (spin) node.append(spin);
          }
          p.strip.append(node);
          slots.set(i, node);
        }
        const target = slotOf(node);
        node.style.top = starts[i] - base + 'px';
        node.style.height = starts[i + 1] - starts[i] + 'px';
        const kind = pageKind(page);
        if (kind !== 'image') {
          node.style.maxWidth =
            !k && kind === 'video' && !this.single ? videoWidth(page, el.clientWidth, this.fit, this.cap) + 'px' : '';
          this.hooks.media?.(target, book, page, kind, k, i >= first && i <= last);
          if (k && kind === 'video') this.hooks.frame?.(target, book, page, i >= first && i <= last);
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
