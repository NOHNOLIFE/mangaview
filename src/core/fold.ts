// 折叠的纯规则（reader/fold.ts、reader/view.ts、media/ 调用，tests/core/fold.test.mjs 覆盖），不碰界面和存储。
// - 折叠没有独立的状态：完全由滚动模式（'comic' 图片 | 'mixed' 混合 | 'media' 影音）决定，每本书按当前页序算出（folded）：
//   图片模式折叠视频、音频页；影音模式折叠图片页；混合模式不折叠。单文件模式不折叠（由调用方决定，这里不管）。
// - 连续被折叠的页是一段（runsOf，[[首页, 尾页 + 1), …]），正文里共用一行折叠行（FOLD_H 像素，含上下各 FOLD_PAD 的外边距），
//   缩略图栏里共用一个折叠块（FOLD_TILE_H 像素）：collapse 把排版的累计高度改成段首占一行、段内其余页高度为 0，
//   页序号、书签、阅读位置的坐标体系不变；runAt 二分查找某页所在的段；
//   阅读焦点落在折叠行上时取哪一页（unfolded）。
// - 不含进度条：媒体页的时间范围（页记录上的 a / b）的时间轴与定位落点在 core/timeline.ts（clipOf、snap）。
import type { PageKind } from '../types/model.ts';
import type { PlayMode } from '../types/prefs.ts';

export type FoldRun = [start: number, end: number];

// 折叠行：内容 56px，上下各留 FOLD_PAD 与相邻的未折叠内容分开（reader/fold.css 用 --fold-pad，由 reader/fold.ts 设置）。
export const FOLD_PAD = 12,
  FOLD_H = 56 + 2 * FOLD_PAD;
// 缩略图栏里的折叠块（reader/fold.ts 的 tile）高度：比普通的格子矮。
export const FOLD_TILE_H = 96;
// 有没有折叠规则生效（ctx.fold.on）：滚动模式不是混合。
export const foldOn = (mode: PlayMode | null | undefined): boolean => (mode ?? 'mixed') !== 'mixed';
// 按类型：这种页在这个模式下保留（不折叠）。
export const keeps = (mode: PlayMode, kind: PageKind): boolean =>
  mode === 'comic' ? kind === 'image' : mode === 'media' ? kind !== 'image' : true;
// 每页是否被折叠（Uint8Array，1 为折叠）。kinds：各页的类型。
export function folded({ kinds, mode = 'mixed' }: { kinds: readonly PageKind[]; mode?: PlayMode }): Uint8Array {
  const out = new Uint8Array(kinds.length);
  for (let j = 0; j < kinds.length; j++) if (!keeps(mode, kinds[j])) out[j] = 1;
  return out;
}
// 连续被折叠的页：[[a, b), …]，按页序。
export function runsOf(hide: ArrayLike<number>): FoldRun[] {
  const out: FoldRun[] = [];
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
export const fits = (hide: Uint8Array | readonly number[]): boolean => hide.length > 0 && hide.indexOf(0) >= 0;
// 第 i 页所在的段（没有被折叠为 null）：runs 按页序，二分查找。
export function runAt(runs: readonly FoldRun[], i: number): FoldRun | null {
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
// 阅读焦点不落在被折叠的页上（core/selection.ts focusAt）：第 i 页被折叠时取它所在段之后最近的未折叠页，没有则取之前最近的，
// 整本书（n 页）都被折叠时才是该段的第一页（折叠行）；没被折叠的原样返回。段是极大的，段尾之后、段首之前的页一定没被折叠。
export function unfolded(runs: readonly FoldRun[], n: number, i: number): number {
  const r = runAt(runs, i);
  if (!r) return i;
  if (r[1] < n) return r[1];
  return r[0] > 0 ? r[0] - 1 : r[0];
}
// 排版：starts（offsets 的结果，长度 n + 1）里被折叠的段改成段首一行 h、其余页高度为 0。没有折叠时原样返回。
export function collapse(starts: number[], runs: readonly FoldRun[], h = FOLD_H): number[] {
  if (!runs.length) return starts;
  const n = starts.length - 1,
    out = new Array<number>(n + 1);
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
