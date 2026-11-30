import { vgrid } from '../ui/vgrid.mjs';
import { cell } from '../core/tilegrid.mjs';
import { folds, FOLD_TILE } from './list.mjs';
// 书签列表的共用部分（书签面板 panel.mjs、书架书签栏 dock.mjs；书架书签栏的跨书折叠块 list.mjs crossFolds 的项自带书，at 给出它第一项所在的书）：虚拟挂载的格子（ui/vgrid.mjs，排布 core/tilegrid.mjs）的键、内容签名、新建与复用、
// 最近书签（当前标记，.active）的更新与定位、「用户刚手动浏览过列表」的判断、折叠块的合并。两个列表只留各自的数据来源（哪些书、怎么分组）与外壳。
// 全屏书架书签（reader/overview-marks.mjs）是选项列表，不走这里，只共用 tile.mjs 的格子与折叠块。
export const BROWSE = 1500, // 手动滚动列表后这段时间内不自动定位
  NARROW = 110; // 格子不宽于它时用窄格子的样式（bookmarks.css 的 .bm-narrow）

// 项的键：书 + 书签 id（区段书签那一项加 /end），折叠块以它第一个书签为键（跨书折叠块的项带 .book，书取第一项所在的书）。
export const ikey = (book, e) => {
  const f = e?.fold?.[0];
  return e
    ? (f?.book ?? book).id +
        (f ? '/fold/' + f.x.bm.id + (f.end ? '/end' : '') : '/' + e.x.bm.id + (e.end ? '/end' : ''))
    : null;
};
// 最近书签 r（{book, id, end}）是不是这一项（在折叠块里时是这个折叠块；跨书折叠块里的项带 .book，要书也对得上）。
export const isNear = (r) => {
  const is = (e) => e.x.bm.id === r.id && e.end === !!r.end && (!e.book || !r.book || e.book === r.book);
  return (e) => (e.fold ? e.fold.some(is) : is(e));
};
// 折叠生效时（hide 为 tile.mjs 的 hides）连续被折叠的项合成折叠块，没有被折叠的项时原样返回。
export const withFolds = (all, hide) => (hide && all.some(hide) ? folds(all, hide) : all);

// o：{scroller, space, flat?, gkey? / group? / gplace?（分组，同 vgrid）, withBook 格子上带书名, mate 成对高亮（tile.mjs 的 cards）,
//   at(k) → {book, e} 第 k 项所在的书与列表项（没有为 e 空）}。返回 {vg, near, seen, center, browsing, rest, mark}。
export function markGrid(S, o) {
  let near = -1; // 最近书签那一项的序号（在折叠块里时是折叠块的序号；没有为 -1）
  const vg = vgrid({
    scroller: o.scroller,
    space: o.space,
    flat: o.flat,
    gkey: o.gkey,
    group: o.group,
    gplace: o.gplace,
    ikey(k) {
      const { book, e } = o.at(k);
      return ikey(book, e);
    },
    isig(k) {
      const { book, e } = o.at(k);
      return e.fold ? S.foldSig(book, e.fold) : S.tileSig(book, e.x, o.withBook, e.end);
    },
    item(k) {
      const { book, e } = o.at(k);
      if (e.fold) {
        const el = S.foldItem(book, e.fold, 'bm-fold');
        el.style.height = FOLD_TILE + 'px';
        return el;
      }
      const el = S.tile(book, e.x, o.withBook, e.end);
      o.mate.apply(el);
      return el;
    },
    place: (el, k) => el.classList.toggle('active', k === near),
    keep: () => [near],
    drop: S.release,
  });
  let browsedAt = -Infinity;
  for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart'])
    o.scroller.addEventListener(
      type,
      () => {
        browsedAt = performance.now();
      },
      { passive: true },
    );
  // 第 k 项是否完整地在列表的可见范围内（按排布数据算，不读元素）。
  function seen(k) {
    const { top, h } = cell(vg.layout, k),
      y = top + vg.offset;
    return y >= o.scroller.scrollTop && y + h <= o.scroller.scrollTop + o.scroller.clientHeight;
  }
  return {
    vg,
    get near() {
      return near;
    },
    set near(k) {
      near = k;
    },
    seen,
    // 把列表里 top 起、高 h 的一段滚到居中（已完整可见就不动）；只滚动列表本身。
    center(top, h) {
      const y = top + vg.offset,
        H = o.scroller.clientHeight,
        s = o.scroller;
      if (y < s.scrollTop || y + h > s.scrollTop + H) s.scrollTop = y - Math.max(0, (H - h) / 2);
    },
    // 用户刚手动滚动 / 操作过列表：不抢它的滚动位置。
    browsing: () => performance.now() - browsedAt < BROWSE,
    rest() {
      browsedAt = -Infinity;
    },
    // 当前标记换到第 k 项：只改前后两个格子；返回新的一项是否该滚进可见范围（不在可见范围内）。
    mark(k) {
      if (k === near) return false;
      vg.node(near)?.classList.remove('active');
      near = k;
      const el = vg.node(k);
      el?.classList.add('active');
      return k >= 0 && (!el || !seen(k));
    },
  };
}
