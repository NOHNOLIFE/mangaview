// 书详情框（可复用）：书的封面行（阅读区首尾保险区的封面、总控栏的上一本 / 下一本按钮）悬停或键盘聚焦时弹出，取代 title 提示。
// 内容以图形为主（宽约 220px）：大封面（没有封面图时是书名文字封面）、书名（最多两行）、阅读进度条与百分比、一行图标 + 数字
// （图片 / 视频 / 音频各多少、书签数，为 0 的不显示）、评分（与书架卡片的评分角标同一套显示）、标签（最多 3 个，其余写「+N」）、可选的一行说明 note。
// 虚拟书在书名下多一行「虚拟书 · 来自 N 本书」（带 ui/virtmark.ts 的标识；N 是引用的原书数，含暂时找不到的）。
// 不为它读盘：封面用书架的缩略图缓存（ctx.coverBg），其余都是书目里已有的数据。
// 做法比照 media/filecard.ts：popover（top layer，在 <dialog> 之上），不可交互（inert、不接收指针），停留片刻才弹（键盘聚焦立即弹；
// 已经弹出时在同一容器里换到别的项不再等待）；指针移开、焦点离开、按下指针、滚动、Esc、窗口失焦或改变大小即收起；
// 位置：优先在所指元素的正上方水平居中，上方放不下则放在下方，夹在窗口内。
//
// 接口（ctx.bookPeek）：
// - attach(box, resolve, {ready?})：在容器 box 上事件委托：指针移到、键盘焦点进入 box 里的元素时调用 resolve(目标元素)，
//   返回 {el, book, note?, over?} 即为 el 弹出（note：封面下的一行说明，可省略；over：纵向让开的元素，框排在它的上 / 下方而不盖住它，
//   如按钮所在的整块总控栏，省略即 el 自己），返回 null 则不弹；指针离开 box、焦点移出 box 时收起。
//   ready()：所在的面板是否已完全显示（为假时不弹，面板的动画、过渡结束时复查），同 ctx.fileCard.attach。
// - show(el, {book, note?, over?})：立即为 el 弹出（调用方自己管理停留时，如总控栏的按钮）；内容相同时不重画。
// - hide()：收起。
import type { Ctx } from '../types/ctx.ts';
import type { Book, PageKind } from '../types/model.ts';
import type { BookPeekAttachOptions, BookPeekInfo, BookPeekTarget } from './types.ts';
import { pageKind, kindIcon } from '../core/model.ts';
import { hue } from '../core/match.ts';
import { ratingOf, rateText, rateColor, tagsOf, KIND_LABEL } from './criteria.ts';
import { COVER_RATIO } from './bookcover.ts';
import { readRatio } from '../reader/session.ts';
import { extend } from '../core/lang.ts';
import { virtMark, bookName } from '../ui/virtmark.ts';
import { isVirtual } from '../core/virtual.ts';

extend({
  bpVirtual: [
    'Virtual book · from {n} book(s)',
    '虚拟书 · 来自 {n} 本书',
    '仮想ブック · {n} 冊から',
    '가상 책 · {n}권에서',
  ],
});

const DWELL = 320, // 指针停留多久才弹出（毫秒）
  GAP = 10,
  EDGE = 6,
  INNER = 196, // 封面区的宽（框宽 220 减去左右内边距）
  COVER_MIN = 120,
  COVER_MAX = 240;
// 这本书各类页的个数（按页序一遍，只看扩展名）。
function counts(book: Book): Record<PageKind, number> {
  const n: Record<PageKind, number> = { image: 0, video: 0, audio: 0 };
  for (const p of book.pages) n[pageKind(p)]++;
  return n;
}
// 虚拟书引用了几本原书（可见的页与暂时失效的页都算）。
const originCount = (book: Book): number =>
  new Set([...book.pages, ...(book.parked ?? [])].map((p) => p.ref?.book).filter(Boolean)).size;
interface PeekCurrent {
  el: Element;
  book: Book;
  note: string;
  over: Element | null;
  box: Element | null;
}
export function install(ctx: Ctx): void {
  const { t, fmt, make, icon, title } = ctx;
  let card: HTMLDivElement | null = null,
    cover!: HTMLDivElement,
    name!: HTMLDivElement,
    virt!: HTMLDivElement,
    fill!: HTMLSpanElement,
    pct!: HTMLSpanElement,
    stats!: HTMLDivElement,
    tags!: HTMLDivElement,
    note!: HTMLDivElement,
    cur: PeekCurrent | null = null, // {el, book, note, box}
    timer: ReturnType<typeof setTimeout> | number = 0;
  function build(): void {
    card = make('div', 'bp');
    card.popover = 'manual';
    card.inert = true;
    card.setAttribute('aria-hidden', 'true');
    cover = make('div', 'bp-cover');
    name = make('div', 'bp-name');
    virt = make('div', 'bp-virt');
    virt.append(virtMark(), make('span'));
    const prog = make('div', 'bp-prog'),
      bar = make('span', 'bp-bar');
    fill = make('span', 'bp-fill');
    pct = make('span', 'bp-pct');
    bar.append(fill);
    prog.append(bar, pct);
    stats = make('div', 'bp-stats');
    tags = make('div', 'bp-tags');
    note = make('div', 'bp-note');
    card.append(cover, name, virt, prog, stats, tags, note);
    document.body.append(card);
  }
  const same = (a: PeekCurrent, b: PeekCurrent): boolean => a.el === b.el && a.book === b.book && a.note === b.note;
  function show(
    el: Element | null | undefined,
    info: BookPeekInfo | null | undefined,
    box: Element | null = null,
  ): void {
    if (!el?.isConnected || !info?.book) return hide();
    const next: PeekCurrent = { el, book: info.book, note: info.note ?? '', over: info.over ?? null, box };
    if (cur && same(cur, next) && card?.matches(':popover-open')) {
      cur.box = box;
      return;
    }
    if (!card) build();
    const elCard = card!;
    clearTimeout(timer);
    cur = next;
    render();
    // 重新放进 top layer：之后才打开的对话框也盖不住它。
    if (elCard.matches(':popover-open')) elCard.hidePopover();
    elCard.showPopover();
    place();
  }
  function hide(): void {
    clearTimeout(timer);
    timer = 0;
    cur = null;
    if (card?.matches(':popover-open')) card.hidePopover();
  }
  function render(): void {
    if (!cur) return;
    const { book } = cur,
      ratio = book.customCover?.r || book.coverRatio || COVER_RATIO,
      ex = ctx.expired(book),
      p = ex ? 0 : (readRatio(book) as number),
      n = counts(book),
      r = ratingOf(book),
      tg = tagsOf(book);
    const h = Math.min(COVER_MAX, Math.max(COVER_MIN, INNER * ratio));
    cover.style.height = Math.round(h) + 'px';
    cover.style.width = Math.round(Math.min(INNER, h / ratio)) + 'px'; // 封面区与封面同比例，图贴满、两侧不留黑边
    cover.classList.remove('has-cover');
    cover.style.removeProperty('--cover');
    const plain = make('span'); // 没有封面图时显示书名
    bookName(plain, title(book), isVirtual(book));
    cover.replaceChildren(plain);
    ctx.coverBg(cover, book);
    bookName(name, title(book), isVirtual(book));
    virt.hidden = !isVirtual(book);
    if (!virt.hidden) virt.lastChild!.textContent = fmt('bpVirtual', { n: originCount(book) });
    fill.style.width = Math.round(p * 100) + '%';
    pct.textContent = Math.round(p * 100) + '%';
    const parts: HTMLSpanElement[] = [];
    for (const kind of ['image', 'video', 'audio'] as const)
      if (n[kind]) parts.push(stat(kindIcon(kind), n[kind], t(KIND_LABEL[kind])));
    if (book.bookmarks.length)
      parts.push(stat('bookmark', book.bookmarks.length, fmt('bmCount', { n: book.bookmarks.length })));
    if (r != null) {
      const s = stat('star', rateText(r), fmt('rateSet', { n: rateText(r) }));
      s.classList.add('bp-rate');
      (s.firstChild as SVGElement).style.color = rateColor(r);
      parts.push(s);
    }
    stats.replaceChildren(...parts);
    stats.hidden = !parts.length;
    tags.replaceChildren(
      ...tg.slice(0, 3).map((x) => {
        const c = make('span', 'tag', x);
        c.style.setProperty('--h', String(hue(x)));
        return c;
      }),
      ...(tg.length > 3 ? [make('span', 'bp-more', '+' + (tg.length - 3))] : []),
    );
    tags.hidden = !tg.length;
    note.textContent = cur.note;
    note.hidden = !cur.note;
  }
  const stat = (iconName: string, value: string | number, label: string): HTMLSpanElement => {
    const s = make('span', 'bp-stat');
    s.append(icon(iconName), String(value));
    s.setAttribute('aria-label', label);
    return s;
  };
  function place(): void {
    if (!cur || !card) return;
    const r = cur.el.getBoundingClientRect(),
      W = innerWidth,
      H = innerHeight;
    if (!cur.el.isConnected || !r.width || r.bottom < 0 || r.top > H || r.right < 0 || r.left > W) return hide();
    const w = card.offsetWidth,
      h = card.offsetHeight;
    const v = cur.over?.isConnected ? cur.over.getBoundingClientRect() : r; // 纵向让开的范围
    let y = v.top - GAP - h;
    if (y < EDGE) y = v.bottom + GAP;
    card.style.left = Math.round(Math.min(W - w - EDGE, Math.max(EDGE, r.left + r.width / 2 - w / 2))) + 'px';
    card.style.top = Math.round(Math.min(H - h - EDGE, Math.max(EDGE, y))) + 'px';
  }
  function attach(
    box: Element,
    resolve: (target: Element) => BookPeekTarget | null | undefined,
    { ready = null }: BookPeekAttachOptions = {},
  ): void {
    let over: Element | null = null, // 指针所在的元素（离开 box 时清空）
      inside: Element | null = null; // 键盘焦点所在的元素（焦点移出 box 时清空）
    const info = (target: EventTarget | null) =>
      target instanceof Element && (!ready || ready()) ? resolve(target) : null;
    const pick = (target: EventTarget | null) => {
      const i = info(target);
      if (i?.el) show(i.el, i, box);
      else if (cur?.box === box) hide();
    };
    box.addEventListener('pointerover', (e) => {
      const pe = e as PointerEvent;
      if (pe.pointerType === 'touch') return;
      over = pe.target instanceof Element ? pe.target : null;
      const i = info(over);
      if (!i?.el) {
        clearTimeout(timer);
        if (cur?.box === box) hide();
      } else if (cur?.box === box)
        pick(over); // 已经弹出：换到这一项不再等
      else if (!timer || cur?.el !== i.el) {
        clearTimeout(timer);
        timer = setTimeout(() => {
          timer = 0;
          // 容器的内容可能刚被重填（保险区在指针移入时重填），原来的元素已不在文档里：取指针下现在的那个。
          if (!over?.isConnected) over = [...box.querySelectorAll(':hover')].at(-1) ?? null;
          if (over?.isConnected && box.contains(over)) pick(over);
        }, DWELL);
      }
    });
    box.addEventListener('pointerleave', () => {
      over = null;
      clearTimeout(timer);
      timer = 0;
      if (cur?.box === box) hide();
    });
    box.addEventListener('focusin', (e) => {
      const target = e.target;
      if (!(target instanceof Element) || !target.matches(':focus-visible')) return; // 点击得到的焦点不弹
      inside = target;
      pick(inside);
    });
    box.addEventListener('focusout', (e) => {
      const fe = e as FocusEvent;
      if (fe.relatedTarget instanceof Node && box.contains(fe.relatedTarget)) return;
      inside = null;
      if (cur?.box === box) hide();
    });
    // 面板（box 或它的祖先）的进场动画、过渡结束即复查。
    if (ready) {
      const settle = (e: Event) => {
        if (cur?.box === box || !(e.target instanceof Element) || !e.target.contains(box)) return;
        const target = over?.isConnected && box.contains(over) ? over : inside?.isConnected ? inside : null;
        if (target) pick(target);
      };
      for (const type of ['animationend', 'transitionend'] as const) document.addEventListener(type, settle, true);
    }
  }
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('scroll', hide, { capture: true, passive: true });
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') hide();
    },
    true,
  );
  addEventListener('blur', hide);
  addEventListener('resize', hide);
  // 语言、书的数据（书签、评分、标签）、封面变化时正显示的就地重画。
  const refresh = (book?: Book): void => {
    if (cur && (!book || book === cur.book) && card?.matches(':popover-open')) {
      render();
      place();
    }
  };
  ctx.on('lang', () => refresh());
  ctx.on('marks', refresh);
  ctx.on('synced', refresh);
  ctx.bookPeek = { attach, show: (el, info) => show(el, info), hide };
}
