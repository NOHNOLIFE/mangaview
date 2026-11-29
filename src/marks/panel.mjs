import { list, entries, folds, FOLD_TILE } from './list.mjs';
import { layout, cell } from '../core/tilegrid.mjs';
import { vgrid } from '../ui/vgrid.mjs';
// 书签面板（右键或快捷键呼出）：顶部是「添加书签」「添加区段书签」两个图标按钮和小的「设置为封面」按钮，下面是当前书的书签列表，点击跳转。
// 列表每行 COLS 格，只为可见范围建格子（ui/vgrid.mjs，排布 core/tilegrid.mjs；书签再多节点数也有上限），关闭时释放。
// 最近书签（当前标记）随阅读位置更新（节流与触发见 dock.mjs），打开时与它变化后不在可见范围时列表滚到它居中（用户正在浏览列表时不抢）。
// 折叠生效时所在页被折叠的书签合成折叠块（独占一行的矮横条，tile.mjs 的 foldItem），随 'fold' 重排，点击跳到这一串的第一个书签。
// 「添加区段书签」在书签作用的对象是图片、而这本书不是文件名正序时变暗（aria-disabled，图片区段只在文件名正序下有效，list.mjs 的 sectionable），
// 悬停提示与点击的提示都是原因与办法（S.sectionHint）。
const COLS = 4,
  GAP = 6, // 与 bookmarks.css 的 .bm-grid 一致
  NARROW = 110, // 格子不宽于它时用窄格子的样式（bookmarks.css 的 .bm-narrow）
  BROWSE = 1500; // 手动滚动列表后这段时间内不自动定位（与书架书签栏 dock.mjs 相同）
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
  secBtn.append(icon('bm-section'));
  coverBtn.append(icon('cover'));
  topRow.append(addBtn, secBtn, coverBtn);
  panel.append(topRow, head, grid);
  document.body.append(panel);
  const mate = S.cards(grid);
  // 列表的数据：book 为面板显示的书，ents 为其中的项（list.mjs 的 entries，折叠生效时连续被折叠的合成折叠块 {fold}），
  // near 为最近书签那一项的序号（在折叠块里时是折叠块的序号；没有为 -1）。
  let book = null,
    ents = [],
    near = -1;
  const vg = vgrid({
    scroller: grid,
    space: cells,
    flat: true,
    ikey(k) {
      const e = ents[k],
        f = e?.fold?.[0];
      return e
        ? book.id + (f ? '/fold/' + f.x.bm.id + (f.end ? '/end' : '') : '/' + e.x.bm.id + (e.end ? '/end' : ''))
        : null;
    },
    isig: (k) => (ents[k].fold ? S.foldSig(book, ents[k].fold) : S.tileSig(book, ents[k].x, false, ents[k].end)),
    item(k) {
      const e = ents[k];
      if (e.fold) {
        const el = S.foldItem(book, e.fold, 'bm-fold');
        el.style.height = FOLD_TILE + 'px';
        return el;
      }
      const el = S.tile(book, e.x, false, e.end);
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
  // now=false（打开时）：格子等随后的列表定位滚到位再建。
  function render(now = true) {
    const b = ctx.current;
    if (!b) return;
    if (S.editing(grid)) return S.later(render); // 正在就地改名：改完再重画
    panel.setAttribute('aria-label', t('bookmarks'));
    label(addBtn, t('bmAdd'), t('bmHold') + ' F / Enter');
    // 这里不能加区段书签（图片、不是文件名正序）：不用原生 disabled（它吞掉悬停与点击），变暗（aria-disabled），提示写原因，点击照常走 addSection 给出同一句提示。
    const noSec = !S.canSection();
    label(secBtn, t('secAdd'), t('bmHold') + ' Shift+F / Shift+Enter');
    if (noSec) secBtn.title = S.sectionHint(b);
    secBtn.setAttribute('aria-disabled', String(noSec));
    if (noSec) secBtn.setAttribute('aria-description', secBtn.title);
    else secBtn.removeAttribute('aria-description');
    label(coverBtn, t('coverHere'));
    coverBtn.disabled = !ctx.canSetCover?.(); // 视窗中心是音频时没有画面可取
    const items = list(b);
    head.replaceChildren(make('span', '', t('bookmarks')), make('span', 'count', items.length || ''));
    if (b !== book) vg.clear();
    book = b;
    const all = entries(items),
      hide = S.hides(b);
    ents = hide && all.some(hide) ? folds(all, hide) : all;
    if (!items.length) {
      vg.clear();
      grid.replaceChildren(make('p', 'bm-empty', t('bmEmpty')));
      return;
    }
    if (!cells.isConnected) grid.replaceChildren(cells);
    if (panel.hidden) return; // 打开时再排布（要量宽度）
    const ar = 1 / (parseFloat(panel.style.getPropertyValue('--bm-ar')) || 0.75);
    const bands = new Set(ents.flatMap((e, k) => (e.fold ? [k] : [])));
    vg.lay((w) =>
      layout([ents.length], {
        width: w,
        cols: COLS,
        gap: GAP,
        ratio: ar,
        band: bands.size ? (k) => bands.has(k) : null,
        bandH: FOLD_TILE,
      }),
    );
    grid.classList.toggle('bm-narrow', vg.layout.w <= NARROW);
    markPanel(now);
  }
  // 面板里的最近书签（只看本书，core/recent.mjs；与书架书签列表的 .active 相同，只高亮最近的那一项）。
  const nearOf = () => {
    const r = S.nearest(),
      is = (e) => e.x.bm.id === r.id && e.end === !!r.end;
    return r ? ents.findIndex((e) => (e.fold ? e.fold.some(is) : is(e))) : -1;
  };
  // now=false：格子在下一帧建出，随后的列表定位（打开时的 reveal）先滚到位就只建那里的格子。
  function markPanel(now = true) {
    if (panel.hidden || !ents.length) return;
    near = nearOf();
    if (now) vg.paint();
    else vg.soon();
  }
  // 面板开着时随阅读位置更新（dock.mjs 节流后调用）：没变就什么都不做，变了只改前后两个格子，新的一项不完整可见时滚过去。
  function followPanel() {
    if (panel.hidden || !ents.length || !vg.layout) return;
    const k = nearOf();
    if (k === near) return;
    vg.node(near)?.classList.remove('active');
    near = k;
    const el = vg.node(k);
    el?.classList.add('active');
    if (k >= 0 && (!el || !seen(k))) reveal();
  }
  const seen = (k) => {
    const { top, h } = cell(vg.layout, k),
      y = top + vg.offset;
    return y >= grid.scrollTop && y + h <= grid.scrollTop + grid.clientHeight;
  };
  // 把最近书签滚到列表居中（已完整可见就不动）；用户正在浏览列表（指针移到了列表上，或刚手动滚动过）时不抢，面板刚打开时（force）除外。
  // 面板在鼠标处弹出，打开时指针可能本来就落在列表上：打开后指针在列表上移动过才算悬停（pointed）。
  // 只滚动列表本身；位置按排布数据算，随后补齐可见范围（含最近书签那一格）。
  let browsedAt = -Infinity,
    pointed = false;
  for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart'])
    grid.addEventListener(
      type,
      () => {
        browsedAt = performance.now();
      },
      { passive: true },
    );
  grid.addEventListener('pointermove', () => (pointed = true), { passive: true });
  grid.addEventListener('pointerleave', () => (pointed = false));
  function reveal(force = false) {
    if (panel.hidden || !vg.layout) return;
    if (
      near >= 0 &&
      !seen(near) &&
      (force || (!(pointed && grid.matches(':hover')) && performance.now() - browsedAt >= BROWSE))
    ) {
      const { top, h } = cell(vg.layout, near),
        H = grid.clientHeight;
      grid.scrollTop = top + vg.offset - Math.max(0, (H - h) / 2);
    }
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
    render(false);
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
    browsedAt = -Infinity;
    pointed = false;
    reveal(true);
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
    // 点哪项跳到哪里：区段书签那一项跳到区段书签；折叠块跳到这一串的第一个书签。
    const item = e.target.closest('.bm-item,.bm-fold');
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
  ctx.on('fold', () => {
    if (!panel.hidden) render();
  });
  ctx.actions.bookmarks = () => {
    if (!panel.hidden) close();
    else open(null, null);
  };
  Object.assign(S, { panel, render, markPanel, followPanel, close });
}
