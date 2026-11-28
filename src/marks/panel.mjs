import { list, entries } from './list.mjs';
import { layout } from '../core/tilegrid.mjs';
import { vgrid } from '../ui/vgrid.mjs';
// 书签面板（右键或快捷键呼出）：顶部是「添加书签」「添加区段书签」两个图标按钮和小的「设置为封面」按钮，下面是当前书的书签列表，点击跳转。
// 列表每行 COLS 格，只为可见范围建格子（ui/vgrid.mjs，排布 core/tilegrid.mjs；书签再多节点数也有上限），关闭时释放。
const COLS = 4,
  GAP = 6, // 与 bookmarks.css 的 .bm-grid 一致
  NARROW = 110; // 格子不宽于它时用窄格子的样式（bookmarks.css 的 .bm-narrow）
export function install(ctx, S) {
  const { main, t, make, icon } = ctx;
  // 面板：右键呼出，“添加书签”按钮正好在鼠标下；点击缩略图才跳转并关闭，点面板外或 Esc 关闭（位置不变）。
  // 顶部按钮只有图标（区段按钮用区段配色），名称和长按的快捷键在悬停提示里，读屏名称为功能名。
  const panel = make('div', 'bm-panel'),
    topRow = make('div', 'bm-top'),
    addBtn = make('button', 'bm-add'),
    secBtn = make('button', 'bm-add bm-sec'),
    coverBtn = make('button', 'icon-btn bm-cover'),
    head = make('div', 'bm-head'),
    grid = make('div', 'bm-grid'),
    cells = make('div', 'bm-cells');
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  addBtn.type = secBtn.type = coverBtn.type = 'button';
  addBtn.append(icon('bookmark-plus'));
  secBtn.append(icon('bm-start'));
  coverBtn.append(icon('cover'));
  topRow.append(addBtn, secBtn, coverBtn);
  panel.append(topRow, head, grid);
  document.body.append(panel);
  const mate = S.cards(grid);
  // 列表的数据：book 为面板显示的书，ents 为其中的项（list.mjs 的 entries），near 为最近书签那一项的序号（没有为 -1）。
  let book = null,
    ents = [],
    near = -1;
  const vg = vgrid({
    scroller: grid,
    space: cells,
    flat: true,
    ikey: (k) => (ents[k] ? book.id + '/' + ents[k].x.bm.id + (ents[k].end ? '/end' : '') : null),
    isig: (k) => S.tileSig(book, ents[k].x, false, ents[k].end),
    item(k) {
      const el = S.tile(book, ents[k].x, false, ents[k].end);
      mate.apply(el);
      return el;
    },
    place: (el, k) => el.classList.toggle('active', k === near),
    keep: () => [near],
    drop: S.release,
  });
  function label(b, name, keys) {
    b.title = keys ? name + ' (' + keys + ')' : name;
    b.setAttribute('aria-label', name);
  }
  function render() {
    const b = ctx.current;
    if (!b) return;
    if (S.editing(grid)) return S.later(render); // 正在就地改名：改完再重画
    panel.setAttribute('aria-label', t('bookmarks'));
    label(addBtn, t('bmAdd'), t('bmHold') + ' F / Enter');
    label(secBtn, t('secAdd'), t('bmHold') + ' Shift+F / Shift+Enter');
    label(coverBtn, t('coverHere'));
    coverBtn.disabled = !ctx.canSetCover?.(); // 视窗中心是音频时没有画面可取
    const items = list(b);
    head.replaceChildren(make('span', '', t('bookmarks')), make('span', 'count', items.length || ''));
    if (b !== book) vg.clear();
    book = b;
    ents = entries(items);
    if (!items.length) {
      vg.clear();
      grid.replaceChildren(make('p', 'bm-empty', t('bmEmpty')));
      return;
    }
    if (!cells.isConnected) grid.replaceChildren(cells);
    if (panel.hidden) return; // 打开时再排布（要量宽度）
    const ar = 1 / (parseFloat(panel.style.getPropertyValue('--bm-ar')) || 0.75);
    vg.lay((w) => layout([ents.length], { width: w, cols: COLS, gap: GAP, ratio: ar }));
    grid.classList.toggle('bm-narrow', vg.layout.w <= NARROW);
    markPanel();
  }
  // 面板里的最近书签（只看本书，core/recent.mjs；与书架书签列表的 .active 相同，只高亮最近的那一项）；面板开着时随阅读滚动更新。
  function markPanel() {
    if (panel.hidden || !ents.length) return;
    const r = S.nearest();
    near = r ? ents.findIndex((e) => e.x.bm.id === r.id && e.end === !!r.end) : -1;
    vg.paint();
  }
  S.panelThumbs = (keys) => {
    if (!panel.hidden) vg.refresh((el) => keys.has(el._tk));
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function open(x, y) {
    if (!ctx.current) return;
    panel.style.setProperty('--bm-ar', S.ratio());
    panel.style.left = panel.style.top = '0px';
    panel.hidden = false;
    render();
    // 用布局尺寸而非 getBoundingClientRect：弹出动画的缩放会让后者偏几像素。
    const w = panel.offsetWidth,
      h = panel.offsetHeight;
    let left, top;
    if (x == null) {
      const m = main.getBoundingClientRect();
      left = m.left + (m.width - w) / 2;
      top = m.top + Math.max(0, (m.height - h) / 2.6);
    } else {
      left = x - panel.clientLeft - addBtn.offsetLeft - addBtn.offsetWidth / 2;
      top = y - panel.clientTop - addBtn.offsetTop - addBtn.offsetHeight / 2;
    }
    panel.style.left = clamp(left, 8, innerWidth - w - 8) + 'px';
    panel.style.top = clamp(top, 8, innerHeight - h - 8) + 'px';
  }
  function close() {
    if (panel.hidden) return;
    panel.hidden = true;
    if (document.activeElement && panel.contains(document.activeElement)) main.focus();
    vg.clear(); // 关闭即释放格子，下次打开按当时的数据重建
    grid.replaceChildren();
    book = null;
    ents = [];
    near = -1;
  }
  main.addEventListener('contextmenu', (e) => {
    if (!ctx.current) return;
    e.preventDefault();
    open(e.clientX, e.clientY);
  });
  panel.addEventListener('contextmenu', (e) => e.preventDefault());
  panel.addEventListener('click', (e) => {
    if (e.target.closest('.bm-del,.bm-ren,.bm-edit')) return;
    if (e.target.closest('.bm-cover')) {
      close();
      ctx.safe(ctx.actions.setCover)();
      main.focus();
      return;
    }
    if (e.target.closest('.bm-sec')) {
      ctx.safe(S.addSection)();
      main.focus();
      return;
    }
    if (e.target.closest('.bm-add')) {
      ctx.safe(S.add)();
      main.focus();
      return;
    }
    // 点哪项跳到哪里：区段书签那一项跳到区段书签。
    const item = e.target.closest('.bm-item');
    if (!item || item.classList.contains('gone')) return;
    S.jumpTo(item.dataset.id, 'end' in item.dataset);
    close();
    main.focus();
  });
  // 点面板外关闭；点在正文上时这一下只用来关闭面板，不再翻屏。
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (panel.hidden || panel.contains(e.target)) return;
      close();
      if (main.contains(e.target)) e.stopPropagation();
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
  ctx.actions.bookmarks = () => {
    if (!panel.hidden) close();
    else open(null, null);
  };
  Object.assign(S, { panel, render, markPanel, close });
}
