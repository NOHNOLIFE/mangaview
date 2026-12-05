import type { Book, Page } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { PageMarkSummary } from './types.ts';
import type { MarksShared } from './bookmarks.ts';
import { pageMarks } from './list.ts';
import { slot, chip, hotTracker } from '../ui/tilekit.ts';

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

type PageSlotEl = HTMLElement & { mvN?: number; mvTk?: string; mvEl?: string };
interface PageMarksView {
  panes: Array<{ starts: number[]; slots: Map<number, PageSlotEl> }>;
  hooks: { page?: (node: PageSlotEl, i: number, page: Page) => void };
}

export function install(ctx: Ctx, S: MarksShared): void {
  const { view, make, icon } = ctx;
  const rview: PageMarksView = view;
  function badge(m: Pick<PageMarkSummary, 'n'>): HTMLSpanElement {
    const el = make('span', 'mk'),
      i = icon('bookmark');
    el.setAttribute('aria-hidden', 'true');
    el.append(i);
    if (m.n > 1) el.append(make('b', '', String(m.n)));
    return el;
  }

  const nav = byId('preview');
  let cache: { book: Book | null; map: Map<number, PageMarkSummary> } = { book: null, map: new Map() };
  const LINE = 3,
    LEN = 12;
  // 用单元素多层渐变绘出全部刻线，避免按书签数量增建 DOM 节点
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
  function decorate(node: PageSlotEl, i: number, page: Page): void {
    const book = ctx.current,
      m = book && cache.book === book ? cache.map.get(i) : undefined,
      s = rview.panes[1].starts,
      h = s.length === (book?.pages.length ?? -1) + 1 ? s[i + 1] - s[i] : 0;
    const n = m ? m.n : 0;
    if (node.mvN !== n) {
      node.mvN = n;
      const bl = n ? slot(node, 'bl') : node.querySelector(':scope > .t-bl');
      if (n) bl!.replaceChildren(chip('bookmark', String(n), { tone: 'accent', fill: true, keep: 'text' }));
      else bl?.remove();
    }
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
