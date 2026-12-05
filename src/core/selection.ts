import { unfolded } from './fold.ts';

export type PickEventType = 'press' | 'play' | 'switch';
export interface SelectEvent<T> {
  type: string;
  player?: T | null;
  auto?: boolean;
  inView?: boolean;
  full?: boolean;
}
export interface FocusLand {
  i: number;
  top: number;
  fix: number;
  until?: number;
}
export interface FocusView {
  top?: number;
  fixed?: number;
  now?: number;
}
export interface FoldState {
  runs: [number, number][];
  n: number;
}
export interface FocusResult<L extends FocusLand = FocusLand> {
  i: number;
  land: L | null;
}
export type SpaceAction = 'toggle' | 'focus' | 'track' | 'start';
export interface SpaceActionInput {
  shift?: boolean;
  running?: boolean;
  playable?: boolean;
  track?: boolean;
}
export interface MarkTargetState {
  inBook?: boolean;
  inView?: boolean;
}
export interface PickState<T> {
  picked: Set<T>;
  anchor: T | null;
}

export const PICKS: ReadonlySet<string> = new Set<PickEventType>(['press', 'play', 'switch']);
export function selectAfter<T>(sel: T | null, e: SelectEvent<T>): T | null {
  if (PICKS.has(e.type)) return e.player ?? sel;
  if (e.type === 'stop') return null;
  if (e.type === 'gone') return e.player === sel ? null : sel;
  if (!sel || !e.auto) return sel; // 后台播放：离开视窗、切书都不取消
  if (e.type === 'book') return null;
  if (e.type === 'view') return !e.full && !e.inView ? null : sel;
  return sel;
}
// land.until 期间正滑向落焦处，暂不看视窗位置；正文重排引起的校正（view.fixed）不视为视窗移动
export function focusAt<L extends FocusLand>(
  land: L | null,
  view: FocusView,
  center: number,
  fold: FoldState | null = null,
): FocusResult<L> {
  const shown = (r: FocusResult<L>): FocusResult<L> =>
    fold?.runs.length ? { ...r, i: unfolded(fold.runs, fold.n, r.i) } : r;
  if (land) {
    if (land.until != null && view.now != null && view.now < land.until) return shown({ i: land.i, land });
    if (view.top != null && Math.abs(view.top - land.top) < 1) return shown({ i: land.i, land });
    if (view.top != null && view.fixed != null && view.fixed !== land.fix && Math.abs(view.top - view.fixed) < 1)
      return shown({ i: land.i, land: { ...land, top: view.top, fix: view.fixed } });
  }
  return shown({ i: center, land: null });
}
export function spaceAction({
  shift = false,
  running = false,
  playable = false,
  track = false,
}: SpaceActionInput = {}): SpaceAction {
  if (shift || running) return 'toggle';
  if (playable) return 'focus';
  return track ? 'track' : 'start';
}
export const fileTarget = <T, F>(track: T, focus: F): NonNullable<T> | NonNullable<F> | null => track ?? focus ?? null;
export const markTarget = <T, F = null>(
  track: T,
  { inBook = false, inView = false }: MarkTargetState = {},
  focus?: F,
): NonNullable<T> | NonNullable<F> | null => (track && inBook && inView ? track : (focus ?? null));

export function pickRange<T>(order: readonly T[], from: T, to: T): T[] {
  const a = order.indexOf(from),
    b = order.indexOf(to);
  if (b < 0) return [];
  if (a < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}
export function pickAt<T>(order: readonly T[], picked: Set<T>, anchor: T | null, id: T, shift = false): PickState<T> {
  if (!order.includes(id)) return { picked, anchor };
  const next = new Set(picked);
  if (shift && anchor != null) for (const x of pickRange(order, anchor, id)) next.add(x);
  else if (next.has(id)) next.delete(id);
  else next.add(id);
  return { picked: next, anchor: id };
}
export function keepPicked<T>(order: readonly T[], picked: Set<T>, anchor: T | null): PickState<T> {
  const here = new Set(order),
    next = new Set([...picked].filter((x) => here.has(x)));
  return {
    picked: next.size === picked.size ? picked : next,
    anchor: anchor != null && here.has(anchor) ? anchor : null,
  };
}
export const pickedIn = <T>(order: readonly T[], picked: ReadonlySet<T>): T[] => order.filter((x) => picked.has(x));
