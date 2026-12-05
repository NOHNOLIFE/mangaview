import type { Book, Bookmark, MediaBookmark, Page, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { BarMarkSeek, MediaPlayer, MediaTimeline, PlayerApi } from './types.ts';
import { clock } from '../core/model.ts';
import { EMPTY, ownLine, length, files, at as axisAt, sig as sigOf } from '../core/timeline.ts';
import { layoutBar } from '../core/barmarks.ts';
import { list, isMedia } from '../marks/list.ts';
import { lit, rangePop } from '../marks/rangepop.ts';

interface BookMarkEntry {
  bm: Bookmark;
  i: number;
}
interface MediaMarkEntry {
  bm: MediaBookmark;
  i: number;
}
interface MarkButtonElement extends HTMLButtonElement {
  _file?: { book: Book | null | undefined; page: Page };
  _pct?: number;
}
interface MarksLayerElement extends HTMLDivElement {
  _seek?: BarMarkSeek | null;
  _sig?: string | null;
  _marks?: MarkButtonElement[];
  _hot?: MarkButtonElement | null;
  _wired?: boolean;
}
interface RangeButtonElement extends HTMLButtonElement {
  _range?: boolean;
}
export interface MarksShared {
  name(book: Book, bm: Bookmark): string;
  add(p?: MediaPlayer): unknown;
  markRange(p?: MediaPlayer): unknown;
  drawPlayer?: (p: MediaPlayer) => void;
  drawBar?: (
    bar: HTMLElement,
    book: Book | null,
    page: Page | null,
    d: Seconds | null | undefined,
    seek: BarMarkSeek | null,
    tl?: MediaTimeline | null,
  ) => void;
  attachPlayer?: (player: PlayerApi) => void;
}

const $ = <T extends Element>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T | null;

const GAP = 3;
const NEAR = 9;

export function install(ctx: Ctx, S: MarksShared): void {
  const { make } = ctx;
  function drawBar(
    bar: HTMLElement,
    book: Book | null,
    page: Page | null,
    d: Seconds | null | undefined,
    seek: BarMarkSeek | null,
    tl: MediaTimeline | null = null,
  ): void {
    let layer = $<MarksLayerElement>(':scope>.mv-marks', bar);
    if (!layer) bar.append((layer = make('div', 'mv-marks')));
    wireBar(bar, layer);
    layer._seek = seek;
    const sorted = new Map<Book, BookMarkEntry[]>(),
      itemsOf = (bk: Book | null | undefined, pg: Page): MediaMarkEntry[] => {
        if (!bk?.bookmarks?.length) return [];
        let all = sorted.get(bk);
        if (!all) sorted.set(bk, (all = list(bk) as BookMarkEntry[]));
        return all.filter((x): x is MediaMarkEntry => x.i >= 0 && isMedia(x.bm) && x.bm.page === pg.name);
      };
    const own = !tl,
      mine = d && page ? itemsOf(book, page) : [];
    if (own) tl = page ? ownLine(book, page, d) : EMPTY;
    const L = length(tl),
      groups: Array<{ book?: Book | null | undefined; page: Page; items: MediaMarkEntry[] }> = own
        ? page && L
          ? [{ book, page, items: mine }]
          : []
        : files(tl).map((f) => ({ ...f, items: itemsOf(f.book, f.page) }));
    const front = ctx.range?.front(),
      frontT = front?.t,
      fronts = front && frontT != null ? groups.filter((g) => g.book === front.book && g.page === front.page) : [];
    const sig =
      sigOf(tl) +
      '|' +
      groups.map((g) => g.items.map((x) => [x.bm.id, x.bm.t, S.name(g.book!, x.bm)].join(',')).join(';')).join('/') +
      '|' +
      (fronts.length ? frontT : '');
    if (layer._sig === sig) return;
    layer._sig = sig;
    hot(layer, null);
    const built = layoutBar(
      tl,
      groups.map((g) => ({ book: g.book, page: g.page, items: g.items.map((x) => ({ t: x.bm.t, id: x.bm.id })) })),
    );
    const out: HTMLElement[] = [],
      marks: MarkButtonElement[] = [];
    const at = (left: number) => left + '%';
    for (const n of built.nodes) {
      if (n.type === 'mark') {
        const g = groups[n.g],
          x = g.items[n.k],
          nm = S.name(g.book!, x.bm),
          name = nm ? ' · ' + nm : '',
          tipText = clock(x.bm.t) + name,
          b: MarkButtonElement = make('button', 'mv-mk mark');
        b.setAttribute('aria-label', tipText);
        b.style.left = at(n.left);
        b.dataset.t = String(n.t);
        b.dataset.tip = tipText;
        b._file = { book: g.book, page: g.page };
        b._pct = n.left; // 供最近距离命中判定使用，避免逐个读取布局
        marks.push(b);
        out.push(b);
        continue;
      }
      const el = make('i', 'mv-sep');
      el.style.left = at(n.left);
      out.push(el);
    }
    if (frontT != null)
      for (const g of fronts) {
        const u = axisAt(tl, g.book, g.page, frontT);
        if (u == null || !L) continue;
        const el = make('i', 'mv-front');
        el.style.left = at((u / L) * 100);
        out.push(el);
      }
    const track = $<HTMLElement>('.mv-track', bar);
    if (track) {
      const h = GAP / 2 + 'px',
        mask = built.gaps.length
          ? 'linear-gradient(to right,#000 0,' +
            built.gaps
              .map(
                (p) =>
                  `#000 calc(${p}% - ${h}),transparent calc(${p}% - ${h}),transparent calc(${p}% + ${h}),#000 calc(${p}% + ${h})`,
              )
              .join(',') +
            ',#000 100%)'
          : '';
      track.style.maskImage = mask;
      track.style.webkitMaskImage = mask;
      if (built.gaps.length)
        track.dataset.gaps = String(built.gaps.length); // 供测试断言缝数量
      else delete track.dataset.gaps;
    }
    layer.replaceChildren(...out);
    layer._marks = marks;
  }
  let tipEl: HTMLDivElement | null = null;
  function tip(b: MarkButtonElement | null): void {
    if (!tipEl?.isConnected) {
      tipEl = document.createElement('div');
      tipEl.className = 'mv-tip';
      tipEl.popover = 'manual';
      tipEl.setAttribute('aria-hidden', 'true');
      document.body.append(tipEl);
    }
    if (!b) {
      if (tipEl.matches(':popover-open')) tipEl.hidePopover();
      return;
    }
    tipEl.textContent = b.dataset.tip ?? '';
    if (!tipEl.matches(':popover-open')) tipEl.showPopover();
    const r = b.getBoundingClientRect(),
      w = tipEl.offsetWidth,
      h = tipEl.offsetHeight;
    tipEl.style.left = Math.round(Math.min(innerWidth - w - 4, Math.max(4, r.left + r.width / 2 - w / 2))) + 'px';
    tipEl.style.top = Math.round(r.top - h - 6 < 4 ? r.bottom + 6 : r.top - h - 6) + 'px';
  }
  function hot(layer: MarksLayerElement, b: MarkButtonElement | null): void {
    if (layer._hot === b) return;
    layer._hot = b;
    for (const el of layer.children) el.classList.toggle('hot', !!b && el === b);
    tip(b);
  }
  function nearest(layer: MarksLayerElement, e: PointerEvent): MarkButtonElement | null {
    let best: MarkButtonElement | null = null,
      gap = NEAR;
    const box = layer.getBoundingClientRect();
    let r: DOMRect | null = null; // 标记尺寸相同，纵向范围只读一次避免循环内读布局
    for (const b of layer._marks ?? []) {
      r ??= b.getBoundingClientRect();
      const cx = box.left + ((b._pct ?? 0) / 100) * box.width,
        dy = e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0,
        g = Math.hypot(e.clientX - cx, dy);
      if (g < gap) {
        gap = g;
        best = b;
      }
    }
    return best;
  }
  // 交互接在进度条上（标记本身不接收指针）；命中标记时拦截 pointerdown，避免触发进度条拖动定位。
  function wireBar(bar: HTMLElement, layer: MarksLayerElement): void {
    if (layer._wired) return;
    layer._wired = true;
    let down: MarkButtonElement | null = null;
    bar.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' && !e.buttons) hot(layer, nearest(layer, e));
    });
    bar.addEventListener('pointerleave', () => {
      const f = document.activeElement;
      hot(layer, f instanceof HTMLButtonElement && layer.contains(f) ? (f as MarkButtonElement) : null);
    });
    bar.addEventListener(
      'pointerdown',
      (e) => {
        down = e.button === 0 ? nearest(layer, e) : null;
        if (!down) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        hot(layer, down);
      },
      true,
    );
    bar.addEventListener(
      'click',
      (e) => {
        const b = (e.target instanceof Element ? e.target.closest<MarkButtonElement>('.mv-mk') : null) ?? down;
        down = null;
        if (!b || !layer.contains(b)) return;
        e.stopPropagation();
        layer._seek?.(Number(b.dataset.t), b._file ?? null);
      },
      true,
    );
    layer.addEventListener('focusin', (e) =>
      hot(layer, e.target instanceof Element ? e.target.closest<MarkButtonElement>('.mv-mk') : null),
    );
    layer.addEventListener('focusout', (e) => {
      if (!(e.relatedTarget instanceof Node && layer.contains(e.relatedTarget))) hot(layer, null);
    });
  }
  const drawFor = (
    bar: HTMLElement,
    p: MediaPlayer | null,
    tl: MediaTimeline | null = null,
    seek: BarMarkSeek | null = null,
  ): void =>
    p
      ? drawBar(
          bar,
          p.book,
          p.page,
          ctx.player.api.duration(p),
          seek ?? ((s, f) => (!f || f.page === p.page) && ctx.player.api.seek(p, s)),
          tl,
        )
      : drawBar(bar, null, null, 0, null);
  const drawPlayer = (p: MediaPlayer): void => {
    if (p.bar) drawFor(p.bar, p);
  };
  function attachPlayer(player: PlayerApi): void {
    player.drawMarks = drawFor;
    player.decorate(drawPlayer);
    player.add({
      id: 'bookmark',
      icon: 'bookmark',
      label: 'bmAdd',
      order: 20,
      click: (p) => ctx.safe(S.add)(p),
    });
    player.add({
      id: 'section', // 保留历史 id，其他模块按此查找按钮
      icon: 'bm-section',
      label: 'rangeMark',
      order: 21,
      click: (p) => ctx.safe(S.markRange)(p),
      state: (_p, _api, b: RangeButtonElement) => {
        if (!b._range) {
          b._range = true;
          rangePop(ctx, b);
        }
        lit(ctx, b);
        return {};
      },
    });
  }
  Object.assign(S, { drawPlayer, drawBar, attachPlayer });
}
