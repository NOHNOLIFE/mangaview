// 悬停/聚焦媒体格子或书签时弹出的不可交互文件详情框（含可选缩略图实例 thumbed）。
import type { Book, Page, PageKind } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type {
  FileCardAttachHandle,
  FileCardAttachOptions,
  FileCardInfo,
  FileCardInstance,
  FileCardResolved,
  SeekBarParts,
} from './types.ts';
import { shownName, pageKind, isAvPage, clock } from '../core/model.ts';
import { midLines, fitLines } from '../ui/names.ts';
import { audioArt } from './art.ts';
import { EMPTY, ownLine, length, toAxis } from '../core/timeline.ts';

interface TipElement extends HTMLElement {
  fcTip?: boolean;
}
interface PicElement extends HTMLDivElement {
  _page?: Page;
}
interface MarksLayerElement extends HTMLElement {
  _sig?: string | null;
}
interface CardState {
  el: TipElement;
  book: Book;
  page: Page;
  mark: { id: string } | null;
  box: HTMLElement | null;
}
interface LiveCard extends FileCardInstance {
  lang(): void;
  thumbs(keys: string[]): void;
  marks(book: Book): void;
}

const $ = <T extends Element>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T | null;

const GAP = 8,
  EDGE = 4,
  TICK = 250;
const isAv = (page: Page | null | undefined): page is Page => !!page && isAvPage(page);

export function install(ctx: Ctx): void {
  const { t, make, icon } = ctx;
  const live = new Set<LiveCard>();
  function instance(fallback = false, thumb = false): LiveCard {
    let card: HTMLDivElement | null = null,
      pic: PicElement | null = null,
      head: HTMLDivElement | null = null,
      parts: SeekBarParts | null = null,
      pin: HTMLElement | null = null,
      note: HTMLDivElement | null = null,
      cur: CardState | null = null,
      wanted: AbortController | null = null,
      timer = 0,
      frame = 0;
    // 延迟到首次弹出时创建，进度条依赖播放器模块先就绪。
    function build(): void {
      card = make('div', 'fc');
      card.popover = 'manual';
      card.inert = true;
      card.setAttribute('aria-hidden', 'true');
      head = make('div', 'fc-name');
      parts = ctx.player?.seekBar(() => null) ?? null;
      note = make('div', 'fc-mark');
      if (thumb) card.append((pic = make('div', 'fc-thumb')));
      card.append(head);
      if (parts) {
        parts.bar.tabIndex = -1;
        pin = make('i', 'fc-pin');
        parts.bar.append(pin);
        card.append(parts.bar);
      }
      card.append(note);
      document.body.append(card);
    }
    const same = (a: CardState, b: CardState): boolean =>
      a.el === b.el && a.book === b.book && a.page === b.page && (a.mark?.id ?? null) === (b.mark?.id ?? null);
    function show(
      el: TipElement | null | undefined,
      info: FileCardInfo | null | undefined,
      box: HTMLElement | null = null,
    ): void {
      if (!el?.isConnected || !info?.book || !isAv(info.page)) return hide();
      const next: CardState = { el, book: info.book, page: info.page, mark: info.mark ?? null, box };
      if (cur && same(cur, next) && card?.matches(':popover-open')) {
        cur.box = box;
        return;
      }
      if (!card) build();
      const c = card!;
      cur = next;
      render(true);
      // 重新放进 top layer，确保后打开的 dialog 也盖不住它。
      if (c.matches(':popover-open')) c.hidePopover();
      c.showPopover();
      fit();
      if (!place() && fallback) {
        hide();
        if (!el.title) {
          el.title = shownName(info.page);
          el.fcTip = true;
        }
        return;
      }
      if (el.fcTip) {
        el.removeAttribute('title');
        el.fcTip = false;
      }
      clearInterval(timer);
      timer = setInterval(tick, TICK);
    }
    // 需在详情框显示并排版后测量截断宽度。
    function fit(): void {
      const n = head?.firstElementChild;
      if (n) fitLines(n as HTMLElement);
    }
    function hide(): void {
      cur = null;
      wanted?.abort();
      wanted = null;
      clearInterval(timer);
      timer = 0;
      if (card?.matches(':popover-open')) card.hidePopover();
    }
    function tick(): void {
      if (!cur) return;
      if (!cur.el.isConnected) return hide();
      render(false);
    }
    function render(full: boolean): void {
      if (!cur || !card || !head || !note) return;
      const { book, page, mark } = cur,
        kind = pageKind(page),
        pos = ctx.player?.position?.(book, page) ?? { t: 0, d: page.d ?? null, playing: false },
        d = pos.d != null && Number.isFinite(pos.d) && pos.d > 0 ? pos.d : null,
        now = Math.max(0, pos.t || 0),
        tl = d ? ownLine(book, page, d) : EMPTY;
      if (full && pic) picture(book, page, kind);
      if (full) {
        const name = shownName(page);
        head.replaceChildren(
          midLines(name.slice(name.lastIndexOf('/') + 1), {
            lead: icon(kind === 'audio' ? 'music' : 'film'),
          }),
        );
        if (card.matches(':popover-open')) fit();
      }
      card.classList.toggle('playing', !!pos.playing);
      if (parts) {
        parts.bar.hidden = !d;
        if (d) {
          ctx.player.paintLine(parts, tl, book, page, Math.min(d, now));
          if (full || !$<MarksLayerElement>('.mv-marks', parts.bar)?._sig)
            ctx.marks.drawBar(parts.bar, book, page, d, null);
        }
      }
      const bm = mark ? (book.bookmarks?.find((b) => b.id === mark.id) ?? null) : null,
        at = bm && bm.t != null && Number.isFinite(bm.t) ? bm.t : null;
      if (pin && parts) {
        pin.hidden = at == null || !d;
        if (at != null && d) {
          const L = length(tl);
          pin.style.left = Math.min(100, Math.max(0, L ? ((toAxis(tl, book, page, at) ?? 0) / L) * 100 : 0)) + '%';
        }
        const layer = $<MarksLayerElement>('.mv-marks', parts.bar);
        for (const el of layer?.children ?? [])
          el.classList.toggle(
            'hot',
            !!bm && el.classList.contains('mark') && el instanceof HTMLElement && Number(el.dataset.t) === bm.t,
          );
      }
      note.hidden = at == null;
      if (full && at != null) {
        const name: string = ctx.marks?.name(book, bm) ?? '';
        note.replaceChildren(
          icon('bookmark'),
          make('span', '', t('bmWord') + ' ' + clock(at) + (name ? ' · ' + name : '')),
        );
      }
    }
    // 同文件重画时保留旧画面直到新图就绪，避免闪烁。
    function picture(book: Book, page: Page, kind: PageKind): void {
      if (!pic) return;
      const box = pic;
      wanted?.abort();
      wanted = null;
      const same = box._page === page;
      box._page = page;
      if (kind === 'audio') {
        box.replaceChildren(audioArt(ctx, make('span', 'fc-art'), book, page));
        return;
      }
      if (!same || !box.querySelector('.fc-frame')) box.replaceChildren(icon('film'));
      const ctl = (wanted = new AbortController());
      const put = (th: { url?: string } | null | undefined) => {
        if (!th?.url || cur?.page !== page || ctl.signal.aborted) return th;
        const img = make('img', 'fc-frame');
        img.alt = '';
        img.src = th.url;
        box.replaceChildren(img);
        return th;
      };
      Promise.resolve(ctx.frames?.cached?.(book, page))
        .then(put)
        .then((th) => {
          if (th || !ctx.frames?.want || ctl.signal.aborted) return;
          return ctx.frames.want(book, page, ctl.signal).then(put);
        })
        .catch(() => {})
        .finally(() => {
          if (wanted === ctl) wanted = null;
        });
    }
    function place(): boolean {
      if (!cur || !card) return false;
      const r = cur.el.getBoundingClientRect(),
        W = window.innerWidth,
        H = window.innerHeight;
      if (!cur.el.isConnected || !r.width || r.bottom < 0 || r.top > H || r.right < 0 || r.left > W) {
        hide();
        return true;
      }
      const w = card.offsetWidth,
        h = card.offsetHeight,
        midY = r.top + r.height / 2 - h / 2,
        midX = r.left + r.width / 2 - w / 2;
      let x: number,
        y: number,
        fits = w + 2 * EDGE <= W && h + 2 * EDGE <= H;
      if (r.right + GAP + w <= W - EDGE) [x, y] = [r.right + GAP, midY];
      else if (r.left - GAP - w >= EDGE) [x, y] = [r.left - GAP - w, midY];
      else if (r.bottom + GAP + h <= H - EDGE) [x, y] = [midX, r.bottom + GAP];
      else {
        [x, y] = [midX, r.top - GAP - h];
        if (y < EDGE) fits = false;
      }
      card.style.left = Math.round(Math.min(W - w - EDGE, Math.max(EDGE, x))) + 'px';
      card.style.top = Math.round(Math.min(H - h - EDGE, Math.max(EDGE, y))) + 'px';
      return fits;
    }
    // 面板淡入未完成（ready 为假）时不弹，等动画/过渡结束后补弹。
    function attach(
      box: HTMLElement,
      resolve: (target: Element) => FileCardResolved | null,
      { ready = null }: FileCardAttachOptions = {},
    ): FileCardAttachHandle {
      let over: Element | null = null,
        inside: Element | null = null;
      const pick = (target: EventTarget | null) => {
        if (ready && !ready()) {
          if (cur?.box === box) hide();
          return;
        }
        const info = target instanceof Element ? resolve(target) : null;
        if (info?.el && isAv(info.page)) show(info.el, info, box);
        else if (cur?.box === box) hide();
      };
      const recheck = () => {
        if (cur?.box === box || (ready && !ready())) return;
        const target = over?.isConnected && box.contains(over) ? over : inside?.isConnected ? inside : null;
        if (target) pick(target);
      };
      box.addEventListener('pointerover', (e) => {
        if (e.pointerType === 'touch') return;
        over = e.target instanceof Element ? e.target : null;
        pick(over);
      });
      box.addEventListener('pointerleave', () => {
        over = null;
        if (cur?.box === box) hide();
      });
      box.addEventListener('focusin', (e) => {
        inside = e.target instanceof Element ? e.target : null;
        pick(inside);
      });
      box.addEventListener('focusout', (e) => {
        if (e.relatedTarget instanceof Node && box.contains(e.relatedTarget)) return;
        inside = null;
        if (cur?.box === box) hide();
      });
      if (ready) {
        const settle = (e: Event) => {
          if ((over || inside) && e.target instanceof Element && e.target.contains(box)) recheck();
        };
        for (const type of ['animationend', 'transitionend'] as const) document.addEventListener(type, settle, true);
      }
      return { recheck };
    }
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener(
      'scroll',
      () => {
        if (cur && !frame)
          frame = requestAnimationFrame(() => {
            frame = 0;
            place();
          });
      },
      { capture: true, passive: true },
    );
    addEventListener('blur', hide);
    addEventListener('resize', hide);
    const it: LiveCard = {
      attach,
      show: (el, info) => show(el, info),
      hide,
      current: () => cur?.el ?? null,
      lang() {
        if (cur) render(true);
      },
      thumbs(keys) {
        if (pic && cur && pageKind(cur.page) === 'video' && ctx.frames?.touches?.(cur.book, cur.page, keys))
          picture(cur.book, cur.page, 'video');
      },
      marks(book) {
        if (cur?.book === book) {
          const l = parts ? $<MarksLayerElement>('.mv-marks', parts.bar) : null;
          if (l) l._sig = null;
          render(true);
        }
      },
    };
    live.add(it);
    return it;
  }
  ctx.on('lang', () => {
    for (const it of live) it.lang();
  });
  ctx.on('marks', (book) => {
    for (const it of live) it.marks(book);
  });
  ctx.on('thumbs', (keys) => {
    for (const it of live) it.thumbs(keys);
  });
  const main = instance();
  let withThumb: LiveCard | null = null;
  ctx.fileCard = {
    attach: main.attach,
    show: main.show,
    hide: main.hide,
    current: main.current,
    thumbed: () => (withThumb ??= instance(true, true)),
  };
}
