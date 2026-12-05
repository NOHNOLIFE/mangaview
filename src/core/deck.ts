import type { PageKind } from '../types/model.ts';
import type { DeckPin, WindowRect, WindowSize } from '../types/prefs.ts';

export type DeckEntryAction = 'exit' | 'play' | 'enter';
export interface ScreenLike {
  availLeft?: number;
  availTop?: number;
  availWidth?: number;
  availHeight?: number;
}
export interface DeckLastState {
  before: WindowRect | null;
  frame: WindowRect | null;
}
export type DeckListRow<T extends { book: unknown }> =
  { head: T['book']; item?: undefined; i?: undefined } | { head?: undefined; item: T; i: number };
export interface PinParts {
  dock: boolean;
  list: boolean;
}
export interface PinResizeInput {
  from: DeckPin | null | undefined;
  to: DeckPin | null | undefined;
  width: number;
  side?: number;
  dock?: number;
  stageMin?: number;
}
export interface PinResizeDelta {
  dw: number;
  dh: number;
}

export function entry({ on = false, kind = null }: { on?: boolean; kind?: PageKind | null } = {}): DeckEntryAction {
  if (on) return 'exit';
  return kind === 'video' || kind === 'audio' ? 'play' : 'enter';
}
export const FRAME: WindowSize = { width: 480, height: 540 },
  FRAME_MIN: WindowSize = { width: 200, height: 150 };
const num = (n: unknown): n is number | string =>
  (typeof n === 'number' || (typeof n === 'string' && n.trim() !== '')) && Number.isFinite(+n);
const positive = (n: unknown): n is number | string => num(n) && +n > 0;
export function screenArea(s: ScreenLike | null | undefined): WindowRect | null {
  if (!s || !positive(s.availWidth) || !positive(s.availHeight)) return null;
  return {
    x: num(s.availLeft) ? +s.availLeft : 0,
    y: num(s.availTop) ? +s.availTop : 0,
    width: +s.availWidth,
    height: +s.availHeight,
  };
}
export function fitRect(r: WindowRect, area: WindowRect | null = null): WindowRect {
  const fit = (n: number, lo: number, hi: number | undefined): number =>
    Math.round(Math.min(Math.max(lo, hi ?? Infinity), Math.max(lo, +n)));
  const width = fit(r.width, FRAME_MIN.width, area?.width),
    height = fit(r.height, FRAME_MIN.height, area?.height),
    at = (n: number, lo: number | undefined, size: number, room: number | undefined): number =>
      Math.round(area ? Math.min(Math.max(+n, lo!), lo! + Math.max(0, room! - size)) : +n);
  return {
    x: at(r.x, area?.x, width, area?.width),
    y: at(r.y, area?.y, height, area?.height),
    width,
    height,
  };
}
// 偏移向零取整，确保切换往返一次回到原位而不累积 1px 偏差
function centred(size: WindowSize, cur: WindowRect, area: WindowRect | null): WindowRect {
  const { width, height } = fitRect({ ...cur, width: size.width, height: size.height }, area),
    x = +cur.x + Math.trunc((cur.width - width) / 2),
    y = +cur.y + Math.trunc((cur.height - height) / 2);
  return fitRect({ x, y, width, height }, area);
}
export function deckRect(saved: unknown, cur: WindowRect, area: WindowRect | null = null): WindowRect {
  const s = (saved && typeof saved === 'object' ? saved : {}) as { width?: unknown; height?: unknown };
  return centred(positive(s.width) && positive(s.height) ? { width: +s.width, height: +s.height } : FRAME, cur, area);
}
export function backRect(v: unknown, cur: WindowRect, area: WindowRect | null = null): WindowRect | null {
  if (!isRect(v)) return null;
  return centred({ width: +v.width, height: +v.height }, cur, area);
}
interface RawRect {
  x: number | string;
  y: number | string;
  width: number | string;
  height: number | string;
}
const isRect = (v: unknown): v is RawRect => {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return [r.x, r.y].every(num) && [r.width, r.height].every(positive);
};
const copy = ({ x, y, width, height }: RawRect): WindowRect => ({ x: +x, y: +y, width: +width, height: +height });
export const lastState = (v: unknown): DeckLastState | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as { before?: unknown; frame?: unknown };
  return { before: isRect(o.before) ? copy(o.before) : null, frame: isRect(o.frame) ? copy(o.frame) : null };
};
/** 过滤 Windows 上最小化窗口的离屏负坐标。 */
export const usableRect = (r: unknown): boolean =>
  isRect(r) && +r.x > -30000 && +r.y > -30000 && +r.width >= FRAME_MIN.width && +r.height >= FRAME_MIN.height;
// 容许浏览器自行恢复窗口时的几像素误差
const SLACK = 2;
const RECT_KEYS: readonly (keyof WindowRect)[] = ['x', 'y', 'width', 'height'];
export function restoreRect(saved: unknown, cur: WindowRect, area: WindowRect | null = null): WindowRect | null {
  if (!isRect(saved) || RECT_KEYS.every((k) => Math.abs(+saved[k] - cur[k]) <= SLACK)) return null;
  return fitRect(copy(saved), area);
}
export const sameRect = (a: WindowRect | null | undefined, b: WindowRect | null | undefined): boolean =>
  !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
/** 允许 8px 误差以兼容边框差异；最大化与全屏时不改窗口。 */
export const maximized = (cur: WindowRect, area: WindowRect | null | undefined): boolean =>
  !!area && cur.width >= area.width - 8 && cur.height >= area.height - 8;
export function listRows<T extends { book: unknown }>(items: readonly T[]): { rows: DeckListRow<T>[]; at: number[] } {
  const many = new Set(items.map((it) => it.book)).size > 1,
    rows: DeckListRow<T>[] = [],
    at: number[] = [];
  let last: T['book'] | undefined;
  items.forEach((item, i) => {
    if (many && (i === 0 || item.book !== last)) rows.push({ head: item.book });
    last = item.book;
    at.push(rows.length);
    rows.push({ item, i });
  });
  return { rows, at };
}
export const PINS: readonly DeckPin[] = ['bar', 'all', 'none'];
export const pinMode = (v: unknown): DeckPin => (v === 'all' || v === 'none' ? v : 'bar');
export const pinParts = (v: unknown): PinParts => ({ dock: pinMode(v) !== 'none', list: pinMode(v) === 'all' });
/** 须与 decklist.css 的 --side 默认值一致；内容区至少留 STAGE_MIN 才允许停靠。 */
export const SIDE = 220,
  SIDE_MIN = 160,
  SIDE_MAX = 420,
  STAGE_MIN = 200;
export const sideWidth = (v: unknown): number =>
  Number.isFinite(+(v as number)) && v !== null && v !== ''
    ? Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, +(v as number))))
    : SIDE;
export const docks = (width: number, side = SIDE, stageMin = STAGE_MIN): boolean => width >= side + stageMin;
/** 停靠时给内容区留出 stageMin，防止拖宽过程触发退化为浮出。 */
export const sideRoom = (width: number, docked: boolean, stageMin = STAGE_MIN): number =>
  Math.max(SIDE_MIN, Math.min(SIDE_MAX, docked ? width - stageMin : width));
/** 计算切换固定态后的窗口尺寸增量，使内容区画面宽高保持不变。 */
export function pinResize({
  from,
  to,
  width,
  side = SIDE,
  dock = 0,
  stageMin = STAGE_MIN,
}: PinResizeInput): PinResizeDelta {
  const a = pinParts(from),
    b = pinParts(to),
    before = a.list && docks(width, side, stageMin), // 切换之前列表是否停靠
    stage = width - (before ? side : 0), // 内容区的宽（保持不变）
    after = b.list && stage >= stageMin, // 切换之后列表是否停靠
    dw = (after ? side : 0) - (before ? side : 0),
    dh = Math.max(0, dock) * (Number(b.dock) - Number(a.dock));
  return { dw, dh };
}
