// 文件详情框（可复用）：视频、音频在列表里悬停或键盘聚焦时立即弹出，取代 title 提示。用于缩略图栏、全屏缩略图、书签面板、书架书签、
// 全屏书签（以及播放列表）。
// 内容：文件名（不带路径，类型图标在首行开头，最多两行，放不下时省略中间、保留结尾：ui/names.ts 的 midLines / fitLines）、
// 一条进度条，滑块在上次播放的位置（正在播放时为强调色、实时更新），条上画出该文件的全部书签（进度条是 ctx.player.seekBar / paintBar，
// 标记是 ctx.marks.drawBar，与播放器同一画法，页带时间范围时同样只显示这一段）；不读文件，时长未知时不画进度条。宽度固定（filecard.css），不随名称长短变化。
// 书签上弹出的（mark）：同一文件的各书签内容相同，只是进度条上方另有一个朝下的三角（.fc-pin）指着这个书签的时间，
// 它的标记高亮，并在最下一行显示它的时间和名称。
// 不可交互（inert、不接收指针）、不挡住所指的格子（优先放在右侧，其次左侧、下方、上方），夹在窗口内；popover（top layer），在 <dialog> 之上；
// 指针移开、焦点离开、按下指针即消失；所指的元素随滚动移动时跟着走，被移除或滚出窗口时消失。
// 所在的面板还在淡入时不弹（attach 的 ready），淡入结束时指针 / 焦点仍在某项上再弹。
//
// 接口（ctx.fileCard）：
// - attach(box, resolve, {ready?})：在容器 box 上事件委托（适用于虚拟列表，容器只接一次）：指针移到、焦点进入 box 里的元素时调用 resolve(目标元素)，
//   返回 {el, book, page, mark?} 即为 el 弹出（page 不是视频、音频时不弹；mark 为书签 {id}），返回 null 则收起；
//   指针离开 box、焦点移出 box 时收起。
//   ready()：所在的面板是否已完全显示（浮出的面板淡入完成；固定停靠的始终为真，可用 ctx.settled(面板)）。为假时不弹（已弹出的收起），
//   记着指针 / 焦点所在的元素；面板或其祖先的动画、过渡结束时自动复查，就绪时指针仍在 box 上（或焦点仍在 box 里）即补弹。
//   返回 {recheck()}：面板用别的方式进入就绪状态（没有动画）时调用它补弹。
// - show(el, {book, page, mark?})：为 el 弹出（列表自己管理选中项时用，如全屏界面里键盘移动的选中）；内容相同时不重画。
// - hide()：收起。
// - current()：当前所指的元素，没有为 null。
// - thumbed()：另一个详情框（只有播放器的播放列表用），接口同上，窗口小到放不下时不弹出，退回元素上的 title 提示（完整路径），顶部另有一张缩略图：视频是缩略图栏的同一张画面
//   （ctx.frames：播放位置的画面 > 最早的书签 > 片长约 10% 处；已有的直接用，没有时按「指向的」一档立即生成（插队，正在播放也生成），
//   生成中显示类型图标占位，完成后就地换上；指向别的项或收起时没开始的请求作废），音频是它的图（art.ts）。
//   小图变了（'thumbs' 事件）时正显示的详情框就地换上新的。其他详情框不带图。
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
  TICK = 250; // 正在播放时刷新进度的间隔（毫秒）
const isAv = (page: Page | null | undefined): page is Page => !!page && isAvPage(page);

export function install(ctx: Ctx): void {
  const { t, make, icon } = ctx;
  const live = new Set<LiveCard>(); // 全部详情框（普通的一个，带缩略图的一个）
  // 一个详情框。fallback：窗口小到放不下（会盖住所指的元素或超出窗口）时不弹出，改在元素上设 title（播放器用）。
  // thumb：顶部带缩略图（播放器的播放列表）。
  function instance(fallback = false, thumb = false): LiveCard {
    let card: HTMLDivElement | null = null,
      pic: PicElement | null = null,
      head: HTMLDivElement | null = null,
      parts: SeekBarParts | null = null,
      pin: HTMLElement | null = null,
      note: HTMLDivElement | null = null,
      cur: CardState | null = null, // {el, book, page, mark, box}
      wanted: AbortController | null = null, // 正在请求生成画面的 AbortController（带图的详情框）
      timer = 0,
      frame = 0;
    // 第一次弹出时才建（进度条要等播放器模块装好）。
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
      // 重新放进 top layer：之后才打开的对话框（全屏界面、对话框）也盖不住它。
      if (c.matches(':popover-open')) c.hidePopover();
      c.showPopover();
      fit();
      if (!place() && fallback) {
        hide();
        // 放不下：退回 title 提示（完整路径）。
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
    // 文件名按详情框的宽度截成至多两行（要在详情框显示之后测量）。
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
    // 正在播放时刷新进度；所指的元素没了就收起。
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
        // 进度条按这个文件自己的时间轴画（页带时间范围时只含这一段，core/timeline.ts ownLine）；进度条、指针都用它。
        tl = d ? ownLine(book, page, d) : EMPTY;
      if (full && pic) picture(book, page, kind);
      if (full) {
        const name = shownName(page);
        head.replaceChildren(
          (midLines as unknown as (name: string, o: { lead: Node }) => HTMLElement)(
            name.slice(name.lastIndexOf('/') + 1),
            {
              lead: icon(kind === 'audio' ? 'music' : 'film'),
            },
          ),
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
      // 书签：指针指在它的时间上，它的标记高亮，最下一行是它的时间和名称。
      const bm = mark ? (book.bookmarks?.find((b) => b.id === mark.id) ?? null) : null,
        at = bm && bm.t != null && Number.isFinite(bm.t) ? bm.t : null;
      if (pin && parts) {
        pin.hidden = at == null || !d;
        if (at != null && d) {
          const L = length(tl); // 指针按同一条时间轴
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
    // 缩略图：视频用缩略图栏的同一张画面（没有时先显示类型图标，按「指向的」一档立即生成），音频用它的图。
    // 同一个文件重画（小图变了、语言、书签）时原来的画面留到新的到来。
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
    // 放在格子旁边，不挡住它：右侧放得下放右侧，否则左侧，再否则下方、上方；夹在窗口内。返回是否放得下（不挡住它、不超出窗口）。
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
    // 委托：容器里的元素由 resolve 认出；离开容器即收起。ready 为假（面板还在淡入）时不弹，就绪时补弹指针 / 焦点所在的那一项。
    function attach(
      box: HTMLElement,
      resolve: (target: Element) => FileCardResolved | null,
      { ready = null }: FileCardAttachOptions = {},
    ): FileCardAttachHandle {
      let over: Element | null = null, // 指针所在的元素（离开 box 时清空）
        inside: Element | null = null; // 焦点所在的元素（焦点移出 box 时清空）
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
      // 面板（box 或它的祖先）的进场动画、过渡结束即复查。
      if (ready) {
        const settle = (e: Event) => {
          if ((over || inside) && e.target instanceof Element && e.target.contains(box)) recheck();
        };
        for (const type of ['animationend', 'transitionend'] as const) document.addEventListener(type, settle, true);
      }
      return { recheck };
    }
    // 按下指针（点击跳转、拖动滚动）即收起；滚动时跟着所指的元素走（每帧至多一次）。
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
      // 小图变了（本窗口截出新的、写入播放位置的画面，或别的窗口）：正显示的就地换上。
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
    // 带缩略图的详情框（播放器的播放列表）：同样的接口，放不下时退回 title 提示；第一次取用时才建。
    thumbed: () => (withThumb ??= instance(true, true)),
  };
}
