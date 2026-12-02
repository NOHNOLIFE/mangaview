import type { Book, Page } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { TileSlot } from '../core/tilespec.ts';
import type { PageMarkSummary } from './types.ts';
import type { HotTracker, MarksShared } from './bookmarks.ts';
import { pageMarks } from './list.ts';
import { slot as _slot, chip as _chip, hotTracker as _hotTracker } from '../ui/tilekit.ts';

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const slot = _slot as (host: HTMLElement, name: TileSlot) => HTMLElement;
const chip = _chip as (
  iconId: string | null,
  text: string | null,
  opts?: { tone?: 'accent' | 'warn' | 'virt'; fill?: boolean; keep?: 'text' | 'icon'; min?: 'm' | 'l' },
) => HTMLSpanElement;
const hotTracker = _hotTracker as (root: HTMLElement, opts?: { tile: string }) => HotTracker;

type PageSlotEl = HTMLElement & { mvN?: number; mvTk?: string; mvEl?: string };
interface PageMarksView {
  panes: Array<{ starts: number[]; slots: Map<number, PageSlotEl> }>;
  hooks: { page?: (node: PageSlotEl, i: number, page: Page) => void };
}

// 页上的书签标记：缩略图的角标（缩略图栏、全屏缩略图共用的 badge），以及缩略图栏里画在页格子上的书签数、页内位置的刻线与前置标记（标记范围）。
// 每页的标记汇总见 list.ts 的 pageMarks。
export function install(ctx: Ctx, S: MarksShared): void {
  const { view, make, icon } = ctx;
  const rview = view as unknown as PageMarksView;
  // 角标：一个书签图标，书签多于一个时带数量。绝对定位叠在缩略图一角，不改变排布。全屏缩略图（overview-pages.ts）、播放列表（decklist.ts）用；
  // 缩略图栏已改为格子的 BL 槽（见下），不再用它。
  function badge(m: Pick<PageMarkSummary, 'n'>): HTMLSpanElement {
    const el = make('span', 'mk'),
      i = icon('bookmark');
    el.setAttribute('aria-hidden', 'true');
    el.append(i);
    if (m.n > 1) el.append(make('b', '', String(m.n)));
    return el;
  }

  // 缩略图栏（图片化列表，规格 {HiBako_H}/pwa/docs/guide/tile-ui.md）：页节点就是格子根（view.ts 的 paint 建，.page.tile），本文件给它画三样东西，都直接画在格子根上：
  // - BL 槽：书签数（书签图标 + 数字，s 档只留数字）；
  // - .t-tk：页内位置的刻线（左缘 12×3 的横线）——一个元素、多层渐变，不论一页里有几个书签都只占一个节点；
  // - .t-el：前置标记（标记范围，ctx.range.front()）：落点处一道 --virt 的横线（图片按页内位置，媒体在页的上沿）。
  // 页节点由 view.ts 随滚动建出和回收（只为可见范围及前后各一项建节点）：新建时经 view.hooks.page 画一次，之后书签、前置标记、排版变了只重画窗口里已有的页
  // （不遍历全书的页；每页比较签名，没变就什么都不做）。标记不再放在长条之外的另一层里。
  // 悬停：整个栏一份委托监听（hotTracker），指针所在的页（或折叠块）加 .is-hot；滚动中不更新，停下后核对一次。
  const nav = byId('preview');
  let cache: { book: Book | null; map: Map<number, PageMarkSummary> } = { book: null, map: new Map() }; // 当前书每页的标记汇总（drawBar 更新）
  const LINE = 3, // 刻线的粗细（px）
    LEN = 12; // 刻线的长度（px）
  // 一页的刻线：每条两层渐变（强调色的 12×3 与外圈 1px 的深色），写在一个元素的 background 上；h 是页高。
  function ticks(m: PageMarkSummary, h: number): string {
    const at = (t: { f: number }): number => Math.round((t.f * h - LINE / 2) * 10) / 10,
      acc = m.ticks.map(
        (t) => `linear-gradient(var(--accent),var(--accent)) 0 ${at(t)}px/${LEN}px ${LINE}px no-repeat`,
      ),
      ring = m.ticks.map(
        (t) => `linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,.55)) 0 ${at(t) - 1}px/${LEN + 1}px ${LINE + 2}px no-repeat`,
      );
    return [...acc, ...ring].join(',');
  }
  // 画一页（node：页格子，i：页序号，page：页对象）。每项都带签名，没变不动 DOM。
  function decorate(node: PageSlotEl, i: number, page: Page): void {
    const book = ctx.current,
      m = book && cache.book === book ? cache.map.get(i) : undefined,
      s = rview.panes[1].starts,
      h = s.length === (book?.pages.length ?? -1) + 1 ? s[i + 1] - s[i] : 0;
    // 书签数
    const n = m ? m.n : 0;
    if (node.mvN !== n) {
      node.mvN = n;
      const bl = n ? slot(node, 'bl') : node.querySelector(':scope > .t-bl');
      if (n) bl!.replaceChildren(chip('bookmark', String(n), { tone: 'accent', fill: true, keep: 'text' }));
      else bl?.remove();
    }
    // 页内刻线
    const tk = m?.ticks.length && h ? m.ticks.map((t) => t.f).join() + '@' + h : '';
    if (node.mvTk !== tk) {
      node.mvTk = tk;
      let el = node.querySelector<HTMLElement>(':scope > .t-tk');
      if (!tk) el?.remove();
      else {
        if (!el) {
          el = make('span', 't-tk');
          el.setAttribute('aria-hidden', 'true');
          node.append(el);
        }
        el.style.background = ticks(m!, h);
      }
    }
    // 前置标记
    const f = ctx.range?.front(),
      on = !!f && f.book === book && f.page === page,
      key = on ? String(f?.f ?? 0) : '';
    if (node.mvEl !== key) {
      node.mvEl = key;
      let el = node.querySelector<HTMLElement>(':scope > .t-el');
      if (!on) el?.remove();
      else {
        el ??= slot(node, 'el');
        el.style.setProperty('--f', (f?.f ?? 0) * 100 + '%');
      }
    }
  }
  // 重算汇总，并重画窗口里已有的页。reset：换书（清掉上一本的缓存）。
  function drawBar(reset = false): void {
    const book = ctx.current,
      s = rview.panes[1].starts,
      ok = book && s.length === book.pages.length + 1;
    cache = { book, map: ok ? pageMarks(book) : new Map() };
    if (reset) for (const node of rview.panes[1].slots.values()) node.mvN = node.mvTk = node.mvEl = undefined;
    if (book) for (const [i, node] of rview.panes[1].slots) if (book.pages[i]) decorate(node, i, book.pages[i]);
  }
  rview.hooks.page = decorate; // 注意：view.hooks.tile 是折叠块（reader/fold.ts）
  hotTracker(nav, { tile: '.page, .fold-tile' });
  ctx.on('range', () => drawBar());
  ctx.on('layout', () => drawBar());
  ctx.on('marks', (book) => {
    if (book === ctx.current) drawBar();
  });
  ctx.on('select', () => drawBar(true));
  S.badge = badge;
}
