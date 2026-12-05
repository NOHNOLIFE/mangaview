import type { PageKind } from '../types/model.ts';
import { RATES } from './control.ts';

export type MediaPanelTrigger = 'play' | 'time';
export type MediaPanelButton = 'prev' | 'next' | 'full' | 'cover';
export interface PanelBoxInput {
  trigger: MediaPanelTrigger;
  bar: { left: number; right: number };
  vw: number;
}
export interface PanelBox {
  left: number;
  width: number;
}
export interface MediaPanelDisabledInput {
  kind: PageKind | null | undefined;
  failed?: boolean;
  canPrev?: boolean;
  canNext?: boolean;
  canCover?: boolean;
}

export const PANEL_W = 320,
  PANEL_H = 124,
  MIN_W = 300;
export const TRIGGERS: readonly MediaPanelTrigger[] = ['play', 'time'];
export function panelBox({ trigger, bar, vw }: PanelBoxInput): PanelBox {
  const room = Math.max(MIN_W, bar.right - bar.left),
    width = Math.max(0, Math.min(PANEL_W, room, vw - 8));
  const left = trigger === 'time' ? bar.right - width : bar.left;
  return { left: Math.round(Math.max(4, Math.min(vw - width - 4, left))), width: Math.round(width) };
}
export const headIcon = (kind: PageKind | null | undefined): 'music' | 'film' => (kind === 'audio' ? 'music' : 'film');
export function disabledOf({
  kind,
  failed = false,
  canPrev = true,
  canNext = true,
  canCover = true,
}: MediaPanelDisabledInput): Set<MediaPanelButton> {
  const off = new Set<MediaPanelButton>();
  if (!canPrev) off.add('prev');
  if (!canNext) off.add('next');
  if (kind !== 'video' || failed) off.add('full');
  if (kind === 'audio' || failed || !canCover) off.add('cover');
  return off;
}
export const RATE_PRESETS: readonly number[] = RATES.play.presets;
