// 总控栏的纯逻辑，不碰界面和存储（reader/transport.mjs、reader/controlbar.mjs 调用，tests/core/control.test.mjs 覆盖）：
// 模式的归一化、滚动 / 播放速率的范围与档位、速率的显示文字、控制行的按钮排布与窄窗口时的收起方案、循环的三态、各模式下哪些控件禁用。
import { overflow } from './overflow.mjs';
export const MODES = ['comic', 'mixed', 'media'];
export const modeOf = (v) => (MODES.includes(v) ? v : 'mixed');
// 速率：滚动速率 0.2–4.0（1.0 = 每秒滚过视窗高度的 10%），播放速率 0.5–3.0（作用于所有媒体，变速不变调）。
// 一律按 0.1 一档（滑杆、小面板的常用档位、滚轮、方向键），显示一位小数即真实值；presets 是小面板里的常用档位。
export const RATES = {
  scroll: { min: 0.2, max: 4, presets: [0.5, 1, 1.5, 2, 3] },
  play: { min: 0.5, max: 3, presets: [0.8, 1, 1.2, 1.5, 2] },
};
export const RATE_STEP = 0.1;
// 读入的速率：不是正数时为 1，按 0.1 取整并夹在范围内。
export function rateOf(v, kind) {
  const r = RATES[kind],
    n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(r.max, Math.max(r.min, Math.round(n * 10) / 10));
}
// 逐档调整：d 为 1 时加 0.1，-1 时减 0.1，夹在范围内（已在两端时不变）。
export const stepRate = (v, d, kind) => rateOf(rateOf(v, kind) + (d > 0 ? RATE_STEP : -RATE_STEP), kind);
// 显示文字：一位小数，不带单位（按钮与其他图标按钮同宽，controlbar.css）；提示与小面板里另加「×」（rateLabel）。
export const rateText = (x) => (Math.round(x * 10) / 10).toFixed(1);
export const rateLabel = (x) => rateText(x) + '×';
// 控制行（总控栏下面的一行，44px）的按钮排布（id 与 controlbar.mjs 的 data-id 一致，'|' 是分隔线）：最左是「自动滚动」（'play'，圆形主按钮，不收起），
// 其余按钮全部靠右，中间留空：
// 滚动速率、滚动模式（轮换按钮，id 'mode'）、折叠模式、单文件模式、循环（轮换按钮）│ 上一本、书首、书尾、下一本 │「⋯」（有按钮被收起时才出现）、「固定」（'pin'，不收起）。
export const ROW = {
  run: 'play',
  groups: [
    ['scrollRate', 'mode', 'sections', 'single', 'loop'],
    ['prevBook', 'toStart', 'toEnd', 'nextBook'],
  ],
  pin: 'pin',
};
// 一行放不下时不换行、高度不变，次要按钮按这个顺序依次收进「⋯」（先收的在前）；「自动滚动」与「固定」从不收起。
export const COLLAPSE = [
  'toStart',
  'toEnd',
  'single',
  'loop',
  'scrollRate',
  'sections',
  'mode',
  'prevBook',
  'nextBook',
];
// 行内各部分的宽度与间距（px，与 controlbar.css 一致；tests/controlbar.browser.mjs 量真实尺寸把关）：
// 图标按钮（含速率按钮）BTN、圆形主按钮 ROUND、分隔线（含两侧留白）SEP、按钮之间的间距 GAP、主按钮与右侧按钮之间至少留的空 SPACE。
export const ROW_SIZE = { BTN: 36, ROUND: 40, SEP: 9, GAP: 2, SPACE: 8 };
// 控制行的收起方案（纯规则，按 core/overflow.mjs 的 overflow）：width 是整行可用的宽度（内容区，不含栏的内边距）。
// 返回 { hidden: 被收起的按钮 id（Set）, more: 「⋯」是否出现, seps: [第一组与第二组之间, 最后一组之前] 的分隔线是否显示 }。
// 分隔线只在两侧都有按钮时显示（一组全被收起时它旁边的不显示）；放得下与否按两道分隔线都在预留，被省掉的分隔线只会让行更松一点。
export function rowPlan(width, size = ROW_SIZE) {
  const items = [...ROW.groups.flat(), ROW.pin],
    avail = width - size.ROUND - size.SPACE - 2 * (size.SEP + size.GAP),
    out = overflow({
      widths: items.map(() => size.BTN),
      order: COLLAPSE.map((id) => items.indexOf(id)),
      avail,
      gap: size.GAP,
      more: size.BTN,
    }),
    hidden = new Set([...out].map((i) => items[i])),
    left = ROW.groups.map((g) => g.some((id) => !hidden.has(id)));
  return { hidden, more: hidden.size > 0, seps: [left[0] && left[1], left[0] || left[1]] };
}
// 循环（总控栏的轮换按钮，设置类偏好 'loopMode'）：'file' 单文件循环、'book' 本书循环（默认）、'books' 跨书循环，没有"不循环"。
// 点击按 LOOPS 的顺序轮换（滚动模式按 MODES 的顺序，轮换见 core/cycle.mjs 的 step）。读入：合法值原样，其余为本书循环。
export const LOOPS = ['file', 'book', 'books'];
export const loopOf = (v) => (LOOPS.includes(v) ? v : 'book');
// 变暗并禁用的控件（不隐藏、不移动）：影音模式下滚动速率（影音模式按媒体自己的时间走）。
// 「自动滚动」任何模式、有无图片和媒体都可用（没有可看的内容时由开始时的检查提示）；其余按钮始终可用
// （折叠模式里的图片开关按本书的排序禁用，见 controlbar.mjs）。返回禁用的控件 id 集合。
export function disabledControls({ mode }) {
  const off = new Set();
  if (mode === 'media') off.add('scrollRate');
  return off;
}
