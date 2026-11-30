// 折叠的纯规则（reader/fold.mjs、reader/view.mjs、media/ 调用，tests/core/fold.test.mjs 覆盖），不碰界面和存储。
// - 折叠没有独立的状态：完全由滚动模式（'comic' 图片 | 'mixed' 混合 | 'media' 影音）与两个折叠模式开关（图片折叠模式 sectionsImage、
//   影音折叠模式 sectionsMedia，可只开一个或都开）决定，每本书按当前页序算出（folded）。两类规则互不相干，结果取并：
//   图片模式折叠视频、音频页；影音模式折叠图片页；混合模式不按类型折叠。
//   图片折叠模式只管图片：折叠整页都在所有图片区段书签范围外的图片（部分落在范围内的整页保留），本书没有图片区段时图片全部折叠。
//   影音折叠模式只管视频、音频：折叠没有自己区段的媒体，本书没有媒体区段时媒体全部折叠。
//   单文件模式不折叠（由调用方决定，这里不管）。
// - 连续被折叠的页是一段（runsOf，[[首页, 尾页 + 1), …]），正文里共用一行折叠行（FOLD_H 像素，含上下各 FOLD_PAD 的外边距），
//   缩略图栏里共用一个折叠块（FOLD_TILE_H 像素）：collapse 把排版的累计高度改成段首占一行、段内其余页高度为 0，
//   页序号、书签、阅读位置的坐标体系不变；runAt 二分查找某页所在的段；
//   阅读焦点落在折叠行上时取哪一页（unfolded）。
// - 不含进度条：只显示区段书签范围的进度条（区段并集的时间轴、落在范围外的定位目标取到范围内）在 core/timeline.mjs（ofRanges、snap）。

// 折叠行：内容 56px，上下各留 FOLD_PAD 与相邻的未折叠内容分开（reader/fold.css 用 --fold-pad，由 reader/fold.mjs 设置）。
export const FOLD_PAD = 12,
  FOLD_H = 56 + 2 * FOLD_PAD;
// 缩略图栏里的折叠块（reader/fold.mjs 的 tile）高度：比普通的格子矮。
export const FOLD_TILE_H = 96;
// 有没有折叠规则生效（ctx.fold.on）：滚动模式不是混合，或开着任一折叠模式。
export const foldOn = (mode, sectionsImage = false, sectionsMedia = false) =>
  (mode ?? 'mixed') !== 'mixed' || !!sectionsImage || !!sectionsMedia;
// 按类型：这种页在这个模式下保留（不折叠）。
export const keeps = (mode, kind) => (mode === 'comic' ? kind === 'image' : mode === 'media' ? kind !== 'image' : true);
// 第 j 页（图片）与图片区段 s（{a:{i,f}, b:{i,f}}，core/engine.mjs 的 imageSpans）有重叠（终点正好在页首的不算这一页）。
const touches = (s, j) => {
  const a = s.a.i + s.a.f,
    b = s.b.i + s.b.f;
  return a < j + 1 && (b > j || (b === a && s.a.i === j));
};
// 每页是否被折叠（Uint8Array，1 为折叠）。kinds：各页的类型；spans：生效的图片区段（并集，图片折叠模式开着时用）；
// own：有自己生效区段的媒体页序号（影音折叠模式开着时用）。
export function folded({
  kinds,
  mode = 'mixed',
  sectionsImage = false,
  sectionsMedia = false,
  spans = [],
  own = new Set(),
}) {
  const n = kinds.length,
    out = new Uint8Array(n);
  for (let j = 0; j < n; j++) if (!keeps(mode, kinds[j])) out[j] = 1;
  if (sectionsImage) {
    const keep = new Uint8Array(n);
    for (const s of spans)
      for (let j = Math.max(0, Math.floor(s.a.i + s.a.f)); j < n && j <= s.b.i + s.b.f; j++)
        if (kinds[j] === 'image' && touches(s, j)) keep[j] = 1;
    for (let j = 0; j < n; j++) if (kinds[j] === 'image' && !keep[j]) out[j] = 1;
  }
  if (sectionsMedia) for (let j = 0; j < n; j++) if (kinds[j] !== 'image' && !own.has(j)) out[j] = 1;
  return out;
}
// 连续被折叠的页：[[a, b), …]，按页序。
export function runsOf(hide) {
  const out = [];
  for (let j = 0; j < hide.length;) {
    if (!hide[j]) {
      j++;
      continue;
    }
    let e = j + 1;
    while (e < hide.length && hide[e]) e++;
    out.push([j, e]);
    j = e;
  }
  return out;
}
// 至少有一页没被折叠。
export const fits = (hide) => hide.length > 0 && hide.indexOf(0) >= 0;
// 第 i 页所在的段（没有被折叠为 null）：runs 按页序，二分查找。
export function runAt(runs, i) {
  let lo = 0,
    hi = runs.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1,
      r = runs[m];
    if (i < r[0]) hi = m - 1;
    else if (i >= r[1]) lo = m + 1;
    else return r;
  }
  return null;
}
// 阅读焦点不落在被折叠的页上（core/selection.mjs focusAt）：第 i 页被折叠时取它所在段之后最近的未折叠页，没有则取之前最近的，
// 整本书（n 页）都被折叠时才是该段的第一页（折叠行）；没被折叠的原样返回。段是极大的，段尾之后、段首之前的页一定没被折叠。
export function unfolded(runs, n, i) {
  const r = runAt(runs, i);
  if (!r) return i;
  if (r[1] < n) return r[1];
  return r[0] > 0 ? r[0] - 1 : r[0];
}
// 排版：starts（offsets 的结果，长度 n + 1）里被折叠的段改成段首一行 h、其余页高度为 0。没有折叠时原样返回。
export function collapse(starts, runs, h = FOLD_H) {
  if (!runs.length) return starts;
  const n = starts.length - 1,
    out = new Array(n + 1);
  out[0] = 0;
  let r = 0;
  for (let j = 0; j < n;) {
    const run = runs[r];
    if (run && run[0] === j) {
      const y = out[j] + h;
      for (let k = j + 1; k <= run[1]; k++) out[k] = y;
      j = run[1];
      r++;
    } else {
      out[j + 1] = out[j] + (starts[j + 1] - starts[j]);
      j++;
    }
  }
  return out;
}
