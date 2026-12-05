import type { PageKind } from '../types/model.ts';

export type FileBarButton = 'bookmark' | 'section' | 'cover';
export type FileBarRow = 'line' | 'name' | 'none';

export const IMAGE_BUTTONS: readonly FileBarButton[] = ['bookmark', 'section', 'cover'];
export const DIRECT: readonly FileBarButton[] = ['bookmark', 'section'];
export const BAR_MIN = 96;
export const PLAY_W = 40,
  GAP = 8;
export function rowOf(kind: PageKind | null | undefined): FileBarRow {
  if (kind === 'video' || kind === 'audio') return 'line';
  return kind === 'image' ? 'name' : 'none';
}
export const buttonsOf = (kind: PageKind | null | undefined): FileBarButton[] =>
  kind === 'image' ? [...IMAGE_BUTTONS] : [];
export const timeFits = (width: number, timeW: number): boolean => width - PLAY_W - timeW - 2 * GAP >= BAR_MIN;
