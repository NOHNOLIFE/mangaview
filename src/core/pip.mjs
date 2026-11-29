// 画中画窗口的纯规则（media/pip.mjs、media/pipview.mjs、media/piplist.mjs 调用，tests/core/pip.test.mjs 覆盖）：入口的作用、
// 窗口尺寸（归一化、打开时请求的尺寸）、播放列表的行（书名小标题）、可见范围与滚动位置，列表的宽度与能否停靠，
// 「固定」的三段与切换时窗口尺寸的变化。
// 入口（文件栏标题行的「画中画」、音频卡片上的同一个按钮、Z 键）按作用的文件与窗口的状态决定做什么（entry）：
// - 视频、音频：它是当前曲目且画面已在画中画窗口里 → 'close' 关闭窗口；否则 'show'：它成为当前曲目、开始播放（已在播放的不中断），
//   画面搬进窗口（没开就打开）；
// - 图片或没有文件：窗口开着 → 'close'，否则 'open' 只打开窗口（不搬动现有曲目的画面）。
// 入口按钮在 entry 为 'close' 时显示为按下（pressed）。
// open：窗口开着；kind：作用的文件的类型；track：它是当前曲目；out：当前曲目的画面在画中画窗口里。
export function entry({ open = false, kind = null, track = false, out = false } = {}) {
  if (kind === 'video' || kind === 'audio') return open && track && out ? 'close' : 'show';
  return open ? 'close' : 'open';
}
// 窗口尺寸（内尺寸，CSS 像素）：布局类偏好 'pipWindow' 存 {width, height}，打开时作为 requestWindow 的宽高。
// 归一化：不是正数的（没有记录、坏数据）用默认的 480×480；夹在 [WIN_MIN, max] 之内并取整，max 为屏幕的可用尺寸（没有时 WIN_MAX）。
export const WIN = { width: 480, height: 480 },
  WIN_MIN = { width: 200, height: 150 },
  WIN_MAX = { width: 4096, height: 4096 };
const positive = (n) =>
  (typeof n === 'number' || (typeof n === 'string' && n.trim() !== '')) && +n > 0 && Number.isFinite(+n);
export function winSize(v, max = WIN_MAX) {
  if (!v || typeof v !== 'object' || !positive(v.width) || !positive(v.height)) return { ...WIN };
  const fit = (n, lo, hi) => Math.round(Math.min(Math.max(lo, hi || lo), Math.max(lo, +n)));
  return {
    width: fit(v.width, WIN_MIN.width, max?.width ?? WIN_MAX.width),
    height: fit(v.height, WIN_MIN.height, max?.height ?? WIN_MAX.height),
  };
}
export const sameSize = (a, b) => !!a && !!b && a.width === b.width && a.height === b.height;
// 打开时请求的尺寸。Chromium 的画中画位置缓存（picture_in_picture_bounds_cache，按标签页、同源）只在请求的内容尺寸与上次的请求完全相同
// （或不指定尺寸）时沿用上次窗口的位置与大小，否则忘掉并按请求的尺寸、默认位置打开；页面不能指定位置（不允许 moveTo）。所以本标签页里
// 每次都用同一个尺寸请求：session 为本标签页的记录 {ask: 第一次请求的尺寸, saved: 之后这里最后存下的尺寸}（sessionStorage，随刷新保留、
// 关掉标签页即没有，与浏览器的缓存同寿命）；存档的尺寸仍是这里最后存的（没有被「还原默认设置」或别的窗口改掉）时沿用 ask，
// 否则（新的标签页、存档变了）用存档的尺寸，并成为新的 ask。saved 为偏好里的尺寸（可为空），max 同 winSize。
export function askSize(saved, session = null, max = WIN_MAX) {
  const now = winSize(saved, max);
  if (session?.ask && session.saved && sameSize(winSize(session.saved, max), now)) return winSize(session.ask, max);
  return now;
}
// 虚拟列表：n 项、每项 row 像素高，可视区从 top 起 height 高，前后各多渲染 extra 项；返回要渲染的 [from, to)。
export function span(n, row, top, height, extra = 4) {
  if (!n || !(row > 0)) return [0, 0];
  const from = Math.max(0, Math.floor(Math.max(0, top) / row) - extra),
    to = Math.min(n, Math.ceil((Math.max(0, top) + Math.max(0, height)) / row) + extra);
  return [Math.min(from, to), to];
}
// 让第 i 项居中的滚动位置（打开窗口时滚到当前曲目），夹在可滚动范围内。
export function centerTop(i, n, row, height) {
  const max = Math.max(0, n * row - height);
  return Math.min(max, Math.max(0, i * row + row / 2 - height / 2));
}
// 让第 i 项完整可见所需的滚动位置（键盘移动选中项时）：已完整可见则不变。
export function revealTop(i, row, top, height) {
  const a = i * row,
    b = a + row;
  if (a < top) return a;
  if (b > top + height) return Math.max(0, b - height);
  return top;
}
// 播放列表的行：列表跨多本书时，每段连续的同一本书的项前加一行书名小标题（与项同样的行高，虚拟列表按行计算）；只有一本书时不加。
// 被折叠的项（foldOf(项) 为真，只播区段开着时，media/queue.mjs）：连续的几项（可以跨书）合成一行 {fold: 项数, i: 第一项的序号}；
// 折叠行从新的一本书开始时前面照常有小标题，并进去的别的书不另加；折叠行之后的项与最近的小标题不是同一本书时补一行小标题。
// items 为列表的项，bookOf(项) 取它所在的书。返回 {rows, at}：rows 为 {head: 书}、{item: 项, i: 项的序号} 或 {fold, i}，
// at[i] 为第 i 项所在的行号（被折叠的项为它所在的折叠行）。
export function listRows(items, bookOf = (it) => it.book, foldOf = (it) => !!it.folded) {
  const many = new Set(items.map(bookOf)).size > 1,
    rows = [],
    at = [];
  let last, headed; // 上一项的书、最近一行小标题的书
  items.forEach((item, i) => {
    const b = bookOf(item);
    if (foldOf(item)) {
      const r = rows.at(-1);
      if (r?.fold) r.fold++;
      else {
        if (many && (i === 0 || b !== last)) {
          rows.push({ head: b });
          headed = b;
        }
        rows.push({ fold: 1, i });
      }
      last = b;
      at.push(rows.length - 1);
      return;
    }
    if (many && (i === 0 || b !== last || b !== headed)) {
      rows.push({ head: b });
      headed = b;
    }
    last = b;
    at.push(rows.length);
    rows.push({ item, i });
  });
  return { rows, at };
}
// 「固定」（布局类偏好 'pipPin'）有三段，一个按钮循环切换（PINS 的顺序）：'bar' 底部固定（功能栏常显在窗口底部、播放列表浮出，默认）→
// 'all' 底部和播放列表固定（列表停靠在功能栏以上的右侧）→ 'none' 全部隐藏（两者都浮出）。旧值 true（功能栏与列表一起固定）读作 'all'，
// 其余不认识的值读作默认。pinParts：这一段固定了哪些（dock 功能栏、list 播放列表）。
export const PINS = ['bar', 'all', 'none'];
export const pinMode = (v) => (v === true || v === 'all' ? 'all' : v === 'none' ? 'none' : 'bar');
export const nextPin = (v) => PINS[(PINS.indexOf(pinMode(v)) + 1) % PINS.length];
export const pinParts = (v) => ({ dock: pinMode(v) !== 'none', list: pinMode(v) === 'all' });
// 固定的播放列表停靠在右侧、只占功能栏以上的高度（内容区在它左边）。列表的宽度可以拖动左边缘调节
// （布局类偏好 'pipSide'，停靠与浮出共用，夹在 [SIDE_MIN, SIDE_MAX]，默认 SIDE）；内容区至少留 STAGE_MIN 宽时才停靠（docks），
// 更窄时固定也按浮出的方式显示。piplist.css 的 --side 默认值与 SIDE 一致。
export const SIDE = 220,
  SIDE_MIN = 160,
  SIDE_MAX = 420,
  STAGE_MIN = 200,
  DOCK_MIN = SIDE + STAGE_MIN;
// 列表宽度的归一化：不是数字的用默认值，夹在上下限之内并取整。
export const sideWidth = (v) =>
  Number.isFinite(+v) && v !== null && v !== '' ? Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, +v))) : SIDE;
// 面板宽 width、列表宽 side 时，固定的列表能否停靠（内容区至少留 stageMin）。
export const docks = (width, side = SIDE, stageMin = STAGE_MIN) => width >= side + stageMin;
// 拖动调宽时列表宽度的上限：停靠时给内容区留出 stageMin（不会拖着拖着变成浮出），浮出时不超过面板宽。
export const sideRoom = (width, docked, stageMin = STAGE_MIN) =>
  Math.max(SIDE_MIN, Math.min(SIDE_MAX, docked ? width - stageMin : width));
// 真实画中画窗口里「固定」从 from 段切到 to 段时窗口要变化的尺寸，使内容区（画面）的宽高保持不变：功能栏由浮出变为固定时高度加上功能栏高、
// 反之减去；列表由浮出变为停靠时宽度加上列表宽、反之减去（停靠只在内容区留得出 stageMin 时成立：切换之前看窗口宽，之后看内容区宽）。
// width / height：窗口当前的内尺寸；side：列表的宽；dock：功能栏的高；stageMin：停靠时内容区的最小宽。
// 返回 {dw, dh}（resizeBy 的参数）与目标内尺寸 {width, height}。
export function pinResize({ from, to, width, height, side = SIDE, dock = 0, stageMin = STAGE_MIN }) {
  const a = pinParts(from),
    b = pinParts(to),
    before = a.list && docks(width, side, stageMin), // 切换之前列表是否停靠
    stage = width - (before ? side : 0), // 内容区的宽（保持不变）
    after = b.list && stage >= stageMin, // 切换之后列表是否停靠
    dw = (after ? side : 0) - (before ? side : 0),
    dh = Math.max(0, dock) * (Number(b.dock) - Number(a.dock));
  return { dw, dh, width: Math.max(0, width + dw), height: Math.max(0, height + dh) };
}
