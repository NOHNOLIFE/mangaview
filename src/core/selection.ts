// 当前曲目（选中媒体）与阅读焦点的规则（纯逻辑）：每个窗口最多一个当前曲目（视频或音频）、一个阅读焦点（当前书里的一页），
// 两者都与键盘焦点（HTML focus）无关。
// - 成为当前曲目：点击画面或播放键（press）、开始播放（play，含自动滚动、自动播放、播放列表接续）、上一个 / 下一个媒体切到（switch）。
//   书签跳转不改变当前曲目（只落焦并定位到书签时间，media/media.ts goto）。
// - 后台播放：暂停后仍是当前曲目；离开视窗、切书都不取消。选中了别的媒体、播放列表结束后台播放（stop）、文件打不开或播放器被释放（gone）时取消。
//   例外：由自动播放开始、用户尚未接手的（auto）中线离开视窗（全屏中的除外）或切书时取消。
// - 阅读焦点（focusAt）：落焦动作（W / S 与自动滚动落到媒体、书签跳转、上一个 / 下一个媒体的定位、点击媒体、点文件名定位、
//   全屏缩略图跳到媒体）把它设到目标页（滑过去的先落焦、再滑动）；落焦后视窗没有再动（位置与落焦时相同，正文重排的校正不算动）就保持，
//   否则是视窗中线所在的页（单文件模式下是显示的那一页）。不随鼠标悬停改变。不落在被折叠的页上（视窗中线在折叠行上、
//   落焦的页被折叠）：取该行之后最近的未折叠页，没有则取之前最近的，整本书都被折叠时才是折叠行的第一页（core/fold.ts unfolded）。
// - 空格（spaceAction）：自动滚动运行中（或 Shift）切换自动滚动；阅读焦点是能播放的视频、音频就后台播放 / 暂停它；
//   否则有当前曲目就播放 / 暂停它，没有则开始自动滚动。
// - 当前文件（文件栏显示的文件，长按 A / D 作用的对象）：有当前曲目时就是它（播放或暂停、在不在视窗里、在不在本书都一样，
//   滚动、切书、暂停都不换），没有当前曲目时是阅读焦点所在的页。空格与文件栏的播放键作用的对象可以不同。
// - 书签作用的对象（书签快捷键、右键书签面板）：当前曲目在本书且中线在视窗内时是它，否则是阅读焦点所在的页。
// - 点选（全屏缩略图的多选，交互同书架多选）：右键点选 / 取消一页（pickAt），Shift+右键选中从上一次点选到这里的一段（pickRange，按显示顺序，
//   上一次点选的不在显示的结果里时只选这一页）；点选的集合只保留仍在显示的结果里的（keepPicked）。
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
// 事件之后的当前曲目：e = {type, player?, auto?, inView?, full?}；auto：当前曲目由自动播放开始、用户尚未接手。
// 'view' 是滚动、重排后的检查（inView：中线在视窗内，full：正在全屏），'book' 是切书。
export function selectAfter<T>(sel: T | null, e: SelectEvent<T>): T | null {
  if (PICKS.has(e.type)) return e.player ?? sel;
  if (e.type === 'stop') return null;
  if (e.type === 'gone') return e.player === sel ? null : sel;
  if (!sel || !e.auto) return sel; // 后台播放：离开视窗、切书都不取消
  if (e.type === 'book') return null;
  if (e.type === 'view') return !e.full && !e.inView ? null : sel;
  return sel; // 'pause' 等：不变
}
// 阅读焦点所在的页：land = {i, top, fix} 是最近一次落焦（i 页，落焦时的滚动位置 top、当时的重排校正位置 fix），没有为 null；
// view = {top, fixed}：现在的滚动位置与最近一次正文重排校正到的位置（reader/view.ts correctedTop）；center：视窗中线所在的页。
// 正在滑向落焦处的（先落焦、再滑动）：land.until 是这次滑动最晚结束的时刻，view.now 还没到它时焦点就在 land.i，不看视窗位置；
// 到位后调用方重新落焦（不带 until），被打断则取消落焦。
// fold = {runs, n}：当前的折叠（core/fold.ts runsOf 的段、页数），没有折叠为 null。
// 返回 {i, land}：land 是仍然有效的落焦（经重排校正的换成校正后的位置），视窗动过即为 null、i 取 center；i 不是被折叠的页。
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
// 空格：'toggle' 切换自动滚动、'focus' 播放 / 暂停阅读焦点（playable：它是能播放的视频、音频）、'track' 播放 / 暂停当前曲目、'start' 开始自动滚动。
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
// 当前文件：有当前曲目时是它，否则阅读焦点所在的页；都没有为 null。
export const fileTarget = <T, F>(track: T, focus: F): NonNullable<T> | NonNullable<F> | null => track ?? focus ?? null;
// 书签作用的对象：当前曲目在本书（inBook）且中线在视窗内（inView）时是它，否则阅读焦点所在的页；都没有为 null。
export const markTarget = <T, F = null>(
  track: T,
  { inBook = false, inView = false }: MarkTargetState = {},
  focus?: F,
): NonNullable<T> | NonNullable<F> | null => (track && inBook && inView ? track : (focus ?? null));

// 点选的范围：order（显示顺序的 id 列表）里 from 到 to 之间（含两端）的 id；from 不在列表里时只有 to，to 不在时为空。
export function pickRange<T>(order: readonly T[], from: T, to: T): T[] {
  const a = order.indexOf(from),
    b = order.indexOf(to);
  if (b < 0) return [];
  if (a < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}
// 点选一项：返回新的 {picked, anchor}（不改传入的集合）。shift 且有上一次点选的（anchor）：并入它到这一项的一段；否则这一项已选就取消、未选就选上。
// 不在 order 里的项（折叠块、被搜索与类型筛选掉的）点不中，原样返回。
export function pickAt<T>(
  order: readonly T[],
  picked: Set<T>,
  anchor: T | null,
  id: T,
  shift = false,
): PickState<T> {
  if (!order.includes(id)) return { picked, anchor };
  const next = new Set(picked);
  if (shift && anchor != null) for (const x of pickRange(order, anchor, id)) next.add(x);
  else if (next.has(id)) next.delete(id);
  else next.add(id);
  return { picked: next, anchor: id };
}
// 点选的集合只保留仍在显示的结果（order）里的；上一次点选的不在了就清掉。
export function keepPicked<T>(order: readonly T[], picked: Set<T>, anchor: T | null): PickState<T> {
  const here = new Set(order),
    next = new Set([...picked].filter((x) => here.has(x)));
  return {
    picked: next.size === picked.size ? picked : next,
    anchor: anchor != null && here.has(anchor) ? anchor : null,
  };
}
// 已点选的项按显示顺序排好。
export const pickedIn = <T>(order: readonly T[], picked: ReadonlySet<T>): T[] => order.filter((x) => picked.has(x));
