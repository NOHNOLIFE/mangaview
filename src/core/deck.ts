// 播放器模式的纯规则（media/deck.ts、media/deckview.ts、media/decklist.ts 调用，tests/core/deck.test.mjs 覆盖）：入口的作用、
// 应用窗口的外框（进入时改成播放器的外框、退出时还原），播放列表的行（书名小标题），列表的宽度与能否停靠，
// 「固定」的三段与切换时窗口尺寸的变化。
// 入口（媒体功能面板的「播放器模式」、音频卡片上的同一个按钮、Z 键）按作用的文件与是否已在播放器模式决定做什么（entry）：
// - 已在播放器模式 → 'exit' 退出；
// - 否则视频、音频 → 'play'：成为当前曲目、开始播放（已在播放的不中断）并进入；图片或没有文件 → 'enter' 只进入。
// 入口按钮在 entry 为 'exit' 时显示为按下（pressed）。on：已在播放器模式；kind：作用的文件的类型。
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
// ---- 应用窗口的外框（只在应用窗口里改，见 media/deck.ts）：外框 {x, y, width, height}（屏幕坐标，CSS 像素，对应 screenX / screenY /
// outerWidth / outerHeight），area 为当前屏幕的可用区域 {x, y, width, height}（screenArea 由 window.screen 取得）。
// 播放器窗口的大小存为布局类偏好 'deckWindow'（{width, height}），没有记录（或坏数据）时为 FRAME；切换时用不到记下的位置：进入、退出时中心都与当前窗口重合。
// 一律夹在可用区域之内（大小不超过它，也不小于 FRAME_MIN）。
export const FRAME: WindowSize = { width: 480, height: 540 },
  FRAME_MIN: WindowSize = { width: 200, height: 150 };
const num = (n: unknown): n is number | string =>
  (typeof n === 'number' || (typeof n === 'string' && n.trim() !== '')) && Number.isFinite(+n);
const positive = (n: unknown): n is number | string => num(n) && +n > 0;
// 当前屏幕的可用区域：没有 availLeft / availTop（旧浏览器）时从 0 算起，什么都没有时 null（不夹）。
export function screenArea(s: ScreenLike | null | undefined): WindowRect | null {
  if (!s || !positive(s.availWidth) || !positive(s.availHeight)) return null;
  return {
    x: num(s.availLeft) ? +s.availLeft : 0,
    y: num(s.availTop) ? +s.availTop : 0,
    width: +s.availWidth,
    height: +s.availHeight,
  };
}
// 把外框夹进可用区域（大小取整、不超过区域也不小于 FRAME_MIN，位置让整个窗口都在区域里）；没有区域时只取整、保证最小大小。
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
// 切换前后窗口的中心不动：把 size（大小）放到以 cur 为中心的位置，再夹进可用区域。偏移向零取整，往返一次回到原位（不累积 1px 偏差）。
function centred(size: WindowSize, cur: WindowRect, area: WindowRect | null): WindowRect {
  const { width, height } = fitRect({ ...cur, width: size.width, height: size.height }, area),
    x = +cur.x + Math.trunc((cur.width - width) / 2),
    y = +cur.y + Math.trunc((cur.height - height) / 2);
  return fitRect({ x, y, width, height }, area);
}
// 进入播放器模式时窗口要变成的外框：saved 为偏好里记录的大小，cur 为窗口现在的外框。
export function deckRect(saved: unknown, cur: WindowRect, area: WindowRect | null = null): WindowRect {
  const s = (saved && typeof saved === 'object' ? saved : {}) as { width?: unknown; height?: unknown };
  return centred(positive(s.width) && positive(s.height) ? { width: +s.width, height: +s.height } : FRAME, cur, area);
}
// 退出时的外框：大小还原为进入前的（v，sessionStorage 里的记录），中心为播放器窗口现在的（cur）；记录读不出来时为 null（不动窗口）。
export function backRect(v: unknown, cur: WindowRect, area: WindowRect | null = null): WindowRect | null {
  if (!isRect(v)) return null;
  return centred({ width: +v.width, height: +v.height }, cur, area);
}
// ---- 关掉应用时是什么样子，再打开还是什么样子（media/deck.ts）：最后关闭的窗口在播放器模式时记下 {before: 进入前的外框, frame: 播放器窗口的外框}。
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
// 记录读回来：不是对象时为 null（按普通模式启动）；里面读不出来的外框为 null。
export const lastState = (v: unknown): DeckLastState | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as { before?: unknown; frame?: unknown };
  return { before: isRect(o.before) ? copy(o.before) : null, frame: isRect(o.frame) ? copy(o.frame) : null };
};
// 这个外框值得记下：窗口没有最小化（Windows 上最小化的窗口在屏幕外很远处、只有标题栏大小）。
export const usableRect = (r: unknown): boolean =>
  isRect(r) && +r.x > -30000 && +r.y > -30000 && +r.width >= FRAME_MIN.width && +r.height >= FRAME_MIN.height;
// 启动时回到播放器模式要把窗口改成的外框：saved 为记下的播放器外框，cur 为窗口现在的。浏览器自己已经恢复好的（相差不超过 SLACK）或没有记录时为 null。
const SLACK = 2;
const RECT_KEYS: readonly (keyof WindowRect)[] = ['x', 'y', 'width', 'height'];
export function restoreRect(saved: unknown, cur: WindowRect, area: WindowRect | null = null): WindowRect | null {
  if (!isRect(saved) || RECT_KEYS.every((k) => Math.abs(+saved[k] - cur[k]) <= SLACK)) return null;
  return fitRect(copy(saved), area);
}
export const sameRect = (a: WindowRect | null | undefined, b: WindowRect | null | undefined): boolean =>
  !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
// 窗口是否最大化（外框铺满可用区域，允许几像素的出入）：最大化与全屏时不改窗口。
export const maximized = (cur: WindowRect, area: WindowRect | null | undefined): boolean =>
  !!area && cur.width >= area.width - 8 && cur.height >= area.height - 8;
// 播放列表的行：列表跨多本书时，每段连续的同一本书的项前加一行书名小标题（与项同样的行高，虚拟列表按行计算）；只有一本书时不加。
// items 为列表的项（项的 book 为它所在的书）。返回 {rows, at}：rows 为 {head: 书} 或 {item: 项, i: 项的序号}，at[i] 为第 i 项所在的行号。
export function listRows<T extends { book: unknown }>(items: readonly T[]): { rows: DeckListRow<T>[]; at: number[] } {
  const many = new Set(items.map((it) => it.book)).size > 1,
    rows: DeckListRow<T>[] = [],
    at: number[] = [];
  let last: T['book'] | undefined; // 上一项的书
  items.forEach((item, i) => {
    if (many && (i === 0 || item.book !== last)) rows.push({ head: item.book });
    last = item.book;
    at.push(rows.length);
    rows.push({ item, i });
  });
  return { rows, at };
}
// 「固定」（布局类偏好 'deckPin'）有三段，一个轮换按钮（ui/cycle.ts）按 PINS 的顺序切换：'bar' 底部固定（功能栏常显在窗口底部、播放列表浮出，默认）→
// 'all' 底部和播放列表固定（列表停靠在功能栏以上的右侧）→ 'none' 全部隐藏（两者都浮出）。不认识的值读作默认。pinParts：这一段固定了哪些（dock 功能栏、list 播放列表）。
export const PINS: readonly DeckPin[] = ['bar', 'all', 'none'];
export const pinMode = (v: unknown): DeckPin => (v === 'all' || v === 'none' ? v : 'bar');
export const pinParts = (v: unknown): PinParts => ({ dock: pinMode(v) !== 'none', list: pinMode(v) === 'all' });
// 固定的播放列表停靠在右侧、只占功能栏以上的高度（内容区在它左边）。列表的宽度可以拖动左边缘调节
// （布局类偏好 'deckSide'，停靠与浮出共用，夹在 [SIDE_MIN, SIDE_MAX]，默认 SIDE）；内容区至少留 STAGE_MIN 宽时才停靠（docks），
// 更窄时固定也按浮出的方式显示。decklist.css 的 --side 默认值与 SIDE 一致。
export const SIDE = 220,
  SIDE_MIN = 160,
  SIDE_MAX = 420,
  STAGE_MIN = 200;
// 列表宽度的归一化：不是数字的用默认值，夹在上下限之内并取整。
export const sideWidth = (v: unknown): number =>
  Number.isFinite(+(v as number)) && v !== null && v !== ''
    ? Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, +(v as number))))
    : SIDE;
// 面板宽 width、列表宽 side 时，固定的列表能否停靠（内容区至少留 stageMin）。
export const docks = (width: number, side = SIDE, stageMin = STAGE_MIN): boolean => width >= side + stageMin;
// 拖动调宽时列表宽度的上限：停靠时给内容区留出 stageMin（不会拖着拖着变成浮出），浮出时不超过面板宽。
export const sideRoom = (width: number, docked: boolean, stageMin = STAGE_MIN): number =>
  Math.max(SIDE_MIN, Math.min(SIDE_MAX, docked ? width - stageMin : width));
// 应用窗口里「固定」从 from 段切到 to 段时窗口要变化的尺寸，使内容区（画面）的宽高保持不变：功能栏由浮出变为固定时高度加上功能栏高、
// 反之减去；列表由浮出变为停靠时宽度加上列表宽、反之减去（停靠只在内容区留得出 stageMin 时成立：切换之前看窗口宽，之后看内容区宽）。
// width：窗口当前的内宽；side：列表的宽；dock：功能栏的高；stageMin：停靠时内容区的最小宽。
// 返回 {dw, dh}（resizeBy 的参数）。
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
