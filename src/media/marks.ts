// 播放器上的书签：进度条上的书签标记与前置标记（标记范围，.mv-front）、「添加书签」「标记范围」按钮（音频卡片与文件栏）。由 marks/bookmarks.ts 安装（S 为书签模块的共享对象）。
// 进度条标记只依赖进度条元素本身（drawBar / wireBar：给一个进度条和它的书、页、时长、定位函数（以及可选的时间轴，core/timeline.ts）就能画、能交互），
// 不依赖它所在的面板；标记的提示建在进度条所在的文档里。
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

const GAP = 3; // 合并进度条上不同文件之间的缝（像素）
const NEAR = 9; // 指针离标记这么多像素以内算指向它（挤在一起时取最近的）

export function install(ctx: Ctx, S: MarksShared): void {
  const { make } = ctx;
  // ---- 进度条上的书签：按时间位置画出时间轴上各文件的全部书签，每个是轨道上的圆点。
  // 指针指向某个标记（标记挤在一起时取最近的）：高亮它并提示时间与名称；点击跳到该标记的时间。键盘聚焦标记同样。
  // 进度条按时间轴画（core/timeline.ts）：tl 省略时是这个文件自己的（带时间范围的页只有范围那一段），宿主可传入别的时间轴
  // （合并进度条，trackbar.ts），这时画出轴上所有文件的标记。
  // 落在 span 之外的标记不画；同一文件相邻的 span 之间画分隔（.mv-sep，样式在 trackbar.css），不同文件之间不画线、轨道留一道小缝（虚线的样子）。
  // seek(t, {book, page})：点击标记时定位（第二个参数是标记所在的文件）。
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
    const sorted = new Map<Book, BookMarkEntry[]>(), // 书 → 整理好的书签列表（一次重画里每本书只整理一次）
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
        b._pct = n.left; // 指针最近的判断用（不读布局）
        marks.push(b);
        out.push(b);
        continue;
      }
      const el = make('i', 'mv-sep');
      el.style.left = at(n.left);
      out.push(el);
    }
    // 前置标记（标记范围）：落在这条轴上它所在文件的 span 里时画一个方括号的前半（--virt），不接收指针。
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
        track.dataset.gaps = String(built.gaps.length); // 缝的数量（测试用）
      else delete track.dataset.gaps;
    }
    layer.replaceChildren(...out);
    layer._marks = marks;
  }
  // 提示：一个浮在最上层（popover）的小条，跟着指向 / 聚焦的标记，不受面板裁切（视频全屏时也在最上层）；
  // 只有一个。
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
  // 指向 / 聚焦的标记（null 为没有）：只高亮它自己。
  function hot(layer: MarksLayerElement, b: MarkButtonElement | null): void {
    if (layer._hot === b) return;
    layer._hot = b;
    for (const el of layer.children) el.classList.toggle('hot', !!b && el === b);
    tip(b);
  }
  // 离指针最近的标记：按到它的距离；NEAR 像素以外为 null。
  function nearest(layer: MarksLayerElement, e: PointerEvent): MarkButtonElement | null {
    let best: MarkButtonElement | null = null,
      gap = NEAR;
    const box = layer.getBoundingClientRect();
    let r: DOMRect | null = null; // 标记的纵向范围只读一次（所有标记大小一样），不逐标记读布局
    for (const b of layer._marks ?? []) {
      r ??= b.getBoundingClientRect();
      const cx = box.left + ((b._pct ?? 0) / 100) * box.width, // 标记所在的时间点（圆点的中心）
        dy = e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0,
        g = Math.hypot(e.clientX - cx, dy);
      if (g < gap) {
        gap = g;
        best = b;
      }
    }
    return best;
  }
  // 交互接在进度条上（标记本身不接收指针）：指向标记时按下不触发进度条的拖动定位，点击跳到该标记的时间；键盘聚焦标记时同样高亮和提示。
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
  // 播放器（media.ts 的 ctx.player）的进度条：音频卡片上的（视频画面内没有）；文件栏、播放器的进度条（trackbar.ts）经
  // ctx.player.drawMarks(进度条, 播放器, 时间轴?, seek?) 画（时间轴省略为它自己的；seek(t, {book, page}) 省略为在这个播放器里定位，
  // 别的文件上的标记不响应），没有播放器时清空。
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
  // 登记到播放器：media.ts 在 bookmarks.ts 之后安装，建好 ctx.player 后调用 ctx.marks.attachPlayer。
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
      id: 'section', // 内部 id 沿用（别组的文件按它找按钮）
      icon: 'bm-section',
      label: 'rangeMark',
      order: 21,
      click: (p) => ctx.safe(S.markRange)(p),
      // 有前置标记时图标左半边亮起，悬停 / 聚焦弹出「跳到前置标记」「取消标记」（marks/rangepop.ts）。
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
