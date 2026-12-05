import type { Book } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { FoldedEntry, MarkItem } from './types.ts';
import type { MarksShared } from './bookmarks.ts';
import { list } from './list.ts';
import { markGrid, isNear, withFolds } from './listview.ts';
import { layout, cell } from '../core/tilegrid.ts';
import { setLabel } from '../ui/dom.ts';
import { addToolButton } from '../reader/toolbar.ts';
import { lit, rangePop } from './rangepop.ts';

const COLS = 3,
  GAP = 6; // 3 列约 106px 落在 M 档，放得下名称条与时长
export function install(ctx: Ctx, S: MarksShared): void {
  const { main, t, make, icon } = ctx;
  const panel = make('div', 'bm-panel'),
    topRow = make('div', 'bm-top'),
    addBtn = make('button', 'bm-add'),
    secBtn = make('button', 'bm-add bm-range'),
    coverBtn = make('button', 'icon-btn bm-cover'),
    artBtn = make('button', 'icon-btn bm-vart'),
    head = make('div', 'bm-head'),
    grid = make('div', 'bm-grid'),
    cells = make('div', 'bm-cells');
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  addBtn.append(icon('bookmark'));
  secBtn.append(icon('bm-section'));
  rangePop(ctx, secBtn);
  ctx.on('range', () => lit(ctx, secBtn));
  ctx.on('select', () => lit(ctx, secBtn));
  coverBtn.append(icon('cover'));
  artBtn.append(icon('video-art'));
  topRow.append(addBtn, secBtn, coverBtn, artBtn);
  panel.append(topRow, head, grid);
  document.body.append(panel);
  S.cards(grid);
  let book: Book | null = null,
    ents: FoldedEntry<MarkItem>[] = [];
  const lv = markGrid(S, { scroller: grid, space: cells, flat: true, at: (k) => ({ book, e: ents[k] }) }),
    vg = lv.vg;
  function label(b: HTMLButtonElement, name: string, keys?: string): void {
    setLabel(b, name);
    if (keys) b.title = name + ' (' + keys + ')';
  }
  function render(now = true): void {
    const b = ctx.current;
    if (!b) return;
    if (S.editing(grid)) return S.later(render); // 正在就地改名：改完再重画
    panel.setAttribute('aria-label', t('bookmarks'));
    label(addBtn, t('bmAdd'), t('hkHold') + ' F / Enter');
    label(secBtn, t('rangeMark'), t('hkHold') + ' Shift+F / Shift+Enter');
    lit(ctx, secBtn);
    label(coverBtn, t('coverHere'));
    coverBtn.disabled = !ctx.canSetCover(undefined);
    label(artBtn, t('videoArtHere'));
    artBtn.disabled = !ctx.canSetVideoArt?.(undefined);
    const items = list(b);
    head.replaceChildren(
      make('span', '', t('bookmarks')),
      make('span', 'count', items.length ? String(items.length) : ''),
    );
    if (b !== book) vg.clear();
    book = b;
    ents = withFolds(items, S.hides(b));
    if (!items.length) {
      vg.clear();
      grid.replaceChildren(make('p', 'bm-empty', t('bmNone')));
      return;
    }
    if (!cells.isConnected) grid.replaceChildren(cells);
    if (panel.hidden) return; // 打开时再排布（要量宽度）
    const ar = 1 / (parseFloat(panel.style.getPropertyValue('--bm-ar')) || 0.75);
    vg.lay((w) =>
      layout([ents.length], {
        width: w,
        cols: COLS,
        gap: GAP,
        ratio: ar,
      }),
    );
    if (vg.layout) lv.tier(vg.layout.w);
    markPanel(now);
  }
  const nearOf = (): number => {
    const r = S.nearest();
    return r ? ents.findIndex(isNear(r)) : -1;
  };
  // now=false 时延迟到下一帧建格子，让随后的 reveal 先滚到位
  function markPanel(now = true): void {
    if (panel.hidden || !ents.length) return;
    lv.near = nearOf();
    if (now) vg.paint();
    else vg.soon();
  }
  function followPanel(): void {
    if (panel.hidden || !ents.length || !vg.layout) return;
    if (lv.mark(nearOf())) reveal();
  }
  // 面板在指针处弹出，打开时指针可能已在列表上；须打开后移动过才视为悬停，避免阻挡后续跟随定位
  let pointed = false;
  grid.addEventListener('pointermove', () => (pointed = true), { passive: true });
  grid.addEventListener('pointerleave', () => (pointed = false));
  function reveal(force = false): void {
    if (panel.hidden || !vg.layout) return;
    if (lv.near >= 0 && (force || (!(pointed && grid.matches(':hover')) && !lv.browsing()))) {
      const { top, h } = cell(vg.layout, lv.near);
      lv.center(top, h);
    }
    vg.paint();
  }
  S.panelThumbs = (keys) => {
    if (!panel.hidden) vg.refresh((el) => !!el._tk && keys.has(el._tk));
  };
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  function open(x: number | null, y: number | null): void {
    if (!ctx.current) return;
    panel.style.setProperty('--bm-ar', S.ratio());
    panel.style.left = panel.style.top = '0px';
    panel.hidden = false;
    render(false);
    // 用布局尺寸而非 getBoundingClientRect：弹出动画的缩放会让后者偏几像素。
    const w = panel.offsetWidth,
      h = panel.offsetHeight;
    let left: number, top: number;
    if (x == null || y == null) {
      const m = main.getBoundingClientRect();
      left = m.left + (m.width - w) / 2;
      top = m.top + Math.max(0, (m.height - h) / 2.6);
    } else {
      left = x - panel.clientLeft - addBtn.offsetLeft - addBtn.offsetWidth / 2;
      top = y - panel.clientTop - addBtn.offsetTop - addBtn.offsetHeight / 2;
    }
    panel.style.left = clamp(left, 8, innerWidth - w - 8) + 'px';
    panel.style.top = clamp(top, 8, innerHeight - h - 8) + 'px';
    lv.rest();
    pointed = false;
    reveal(true);
  }
  function close(): void {
    if (panel.hidden) return;
    panel.hidden = true;
    if (document.activeElement && panel.contains(document.activeElement)) main.focus();
    vg.clear();
    grid.replaceChildren();
    book = null;
    ents = [];
    lv.near = -1;
  }
  main.addEventListener('contextmenu', (e) => {
    if (!ctx.current) return;
    e.preventDefault();
    open(e.clientX, e.clientY);
  });
  panel.addEventListener('contextmenu', (e) => e.preventDefault());
  panel.addEventListener('click', (e) => {
    const target = e.target as Element | null;
    if (target?.closest('.bm-del,.bm-ren,.bm-edit')) return;
    if (target?.closest('.bm-cover')) {
      close();
      ctx.safe(ctx.actions.setCover!)();
      main.focus();
      return;
    }
    if (target?.closest('.bm-vart')) {
      close();
      ctx.safe(ctx.actions.setVideoArt!)();
      main.focus();
      return;
    }
    if (target?.closest('.bm-range')) {
      ctx.safe(S.markRange)();
      main.focus();
      return;
    }
    if (target?.closest('.bm-add')) {
      ctx.safe(S.add)();
      main.focus();
      return;
    }
    const it = S.itemOf(target);
    if (!it || it.gone || !it.id) return;
    S.jumpTo(it.id);
    close();
    main.focus();
  });
  // 点在正文上时只关闭面板，不触发正文翻屏
  document.addEventListener(
    'pointerdown',
    (e) => {
      const target = e.target as Node | null;
      if (panel.hidden || panel.contains(target)) return;
      close();
      if (main.contains(target)) e.stopPropagation();
    },
    true,
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (!panel.hidden && e.key === 'Escape' && !S.editing(panel)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
      }
    },
    true,
  );
  ctx.on('fold', () => {
    if (!panel.hidden) render();
  });
  addToolButton({ act: 'bookmarks', icon: 'bookmark', label: 'bookmarks', before: 'sort' });
  ctx.actions.bookmarks = () => {
    if (!panel.hidden) close();
    else open(null, null);
  };
  Object.assign(S, { panel, render, followPanel, close } satisfies Partial<MarksShared>);
}
