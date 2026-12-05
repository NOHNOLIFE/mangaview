import type { TileMode } from '../types/prefs.ts';

export interface TileModeLook {
  icon: string;
  label: string;
}

export const MODES: readonly TileMode[] = ['fit', 'fill', 'masonry'];
export const modeOf = (v: unknown, fallback: TileMode = 'fit'): TileMode =>
  MODES.includes(v as TileMode) ? (v as TileMode) : fallback;
export const LOOK: Record<TileMode, TileModeLook> = {
  fit: { icon: 'view-fit', label: 'viewFit' },
  fill: { icon: 'view-fill', label: 'viewFill' },
  masonry: { icon: 'view-masonry', label: 'viewMasonry' },
};
