import type { PageKind } from '../types/model.ts';
import type { PlayMode } from '../types/prefs.ts';

export type FoldRun = [start: number, end: number];

// 须与 reader/fold.css --fold-pad 一致
export const FOLD_PAD = 12,
  FOLD_H = 56 + 2 * FOLD_PAD;
export const FOLD_TILE_H = 96;
export const foldOn = (mode: PlayMode | null | undefined): boolean => (mode ?? 'mixed') !== 'mixed';
export const keeps = (mode: PlayMode, kind: PageKind): boolean =>
  mode === 'comic' ? kind === 'image' : mode === 'media' ? kind !== 'image' : true;
export function folded({ kinds, mode = 'mixed' }: { kinds: readonly PageKind[]; mode?: PlayMode }): Uint8Array {
  const out = new Uint8Array(kinds.length);
  for (let j = 0; j < kinds.length; j++) if (!keeps(mode, kinds[j])) out[j] = 1;
  return out;
}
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
export const fits = (hide: Uint8Array | readonly number[]): boolean => hide.length > 0 && hide.indexOf(0) >= 0;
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
// 仅在整本书均被折叠时才落在折叠行（段本身是极大的，相邻页一定未被折叠）
export function unfolded(runs: readonly FoldRun[], n: number, i: number): number {
  const r = runAt(runs, i);
  if (!r) return i;
  if (r[1] < n) return r[1];
  return r[0] > 0 ? r[0] - 1 : r[0];
}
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
