// 总控栏的纯逻辑，不碰界面和存储（reader/transport.ts、reader/controlbar.ts 调用，tests/core/control.test.mjs 覆盖）：
// 模式的归一化、滚动 / 播放速率的范围与档位、速率的显示文字、控制行的按钮排布与窄窗口时的收起方案、循环的三态、各模式下哪些控件禁用。
import type { LoopMode, PlayMode } from '../types/prefs.ts';

export type RateKind = 'scroll' | 'play';
export interface RateSpec {
  min: number;
  max: number;
  presets: readonly number[];
}
export type ControlButtonId =
  | 'play'
  | 'prevBook'
  | 'toStart'
  | 'toEnd'
  | 'nextBook'
  | 'scrollRate'
  | 'mode'
  | 'single'
  | 'loop'
  | 'autoplay'
  | 'pin';
export type ControlRowSide = 'left' | 'right';
export interface RowSize {
  BTN: number;
  ROUND: number;
  GAP: number;
  SPACE: number;
  CENTER: number;
}
export interface RowPlan {
  hidden: Set<ControlButtonId>;
  more: boolean;
}

export const MODES: readonly PlayMode[] = ['comic', 'mixed', 'media'];
export const modeOf = (v: unknown): PlayMode => (MODES.includes(v as PlayMode) ? (v as PlayMode) : 'mixed');
// 速率：滚动速率 0.2–4.0（1.0 = 每秒滚过视窗高度的 10%），播放速率 0.5–3.0（作用于所有媒体，变速不变调）。
// 一律按 0.1 一档（滑杆、小面板的常用档位、滚轮、方向键），显示一位小数即真实值；presets 是小面板里的常用档位。
export const RATES: Record<RateKind, RateSpec> = {
  scroll: { min: 0.2, max: 4, presets: [0.5, 1, 1.5, 2, 3] },
  play: { min: 0.5, max: 3, presets: [0.8, 1, 1.2, 1.5, 2] },
};
export const RATE_STEP = 0.1;
// 读入的速率：不是正数时为 1，按 0.1 取整并夹在范围内。
export function rateOf(v: unknown, kind: RateKind): number {
  const r = RATES[kind],
    n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(r.max, Math.max(r.min, Math.round(n * 10) / 10));
}
// 逐档调整：d 为 1 时加 0.1，-1 时减 0.1，夹在范围内（已在两端时不变）。
export const stepRate = (v: unknown, d: number, kind: RateKind): number =>
  rateOf(rateOf(v, kind) + (d > 0 ? RATE_STEP : -RATE_STEP), kind);
// 显示文字：一位小数，不带单位（按钮与其他图标按钮同宽，controlbar.css）；提示与小面板里另加「×」（rateLabel）。
export const rateText = (x: number): string => (Math.round(x * 10) / 10).toFixed(1);
export const rateLabel = (x: number): string => rateText(x) + '×';
// 控制行（总控栏下面的一行，44px）的按钮排布（id 与 controlbar.ts 的 data-id 一致），自动滚动居中，两侧各有两组：
//   [上一本、书首、书尾、下一本]   [滚动速率、滚动模式] (自动滚动) [单文件模式、循环、自动播放]   [⋯、固定]
// 左半边 = left（靠左）+ midLeft（紧贴主按钮）；右半边 = midRight（紧贴主按钮）+「⋯」（有按钮被收起时才出现）+ 固定（'pin'，靠右）。
// 「自动滚动」（'play'，圆形主按钮）相对整个行居中：两半边等宽（controlbar.css 的网格），所以不随两侧按钮的数量偏移。区与区之间只靠间距分开，没有分隔线。
export const ROW = {
  run: 'play' as const,
  left: ['prevBook', 'toStart', 'toEnd', 'nextBook'] as readonly ControlButtonId[],
  midLeft: ['scrollRate', 'mode'] as readonly ControlButtonId[],
  midRight: ['single', 'loop', 'autoplay'] as readonly ControlButtonId[],
  pin: 'pin' as const,
};
// 一行放不下时不换行、高度不变，次要按钮按这个顺序依次收进「⋯」（先收的在前）；「自动滚动」与「固定」从不收起。
export const COLLAPSE: readonly ControlButtonId[] = [
  'toStart',
  'toEnd',
  'single',
  'loop',
  'autoplay',
  'scrollRate',
  'mode',
  'prevBook',
  'nextBook',
];
// 按钮在哪半边（收起时只在放不下的那半边里找）。
const LEFT = new Set<ControlButtonId>([...ROW.left, ...ROW.midLeft]);
export const sideOf = (id: ControlButtonId): ControlRowSide => (LEFT.has(id) ? 'left' : 'right');
// 行内各部分的宽度与间距（px，与 controlbar.css 一致；tests/controlbar.browser.mjs 量真实尺寸把关）：
// 图标按钮（含速率按钮）BTN、圆形主按钮 ROUND、同一组里按钮之间的间距 GAP、同一半边里两组之间至少留的空 SPACE、主按钮与两侧按钮的间距 CENTER。
export const ROW_SIZE: RowSize = { BTN: 36, ROUND: 40, GAP: 2, SPACE: 12, CENTER: 8 };
// 一半边里这些按钮（个数 a 与 b 两组）需要的宽度：按钮 + 组内间距，两组都有按钮时再加组间的 SPACE。
const span = (n: number, size: RowSize): number => (n ? n * size.BTN + (n - 1) * size.GAP : 0);
const need = (a: number, b: number, size: RowSize): number => span(a, size) + span(b, size) + (a && b ? size.SPACE : 0);
// 控制行的收起方案（纯规则）：width 是整行可用的宽度（内容区，不含栏的内边距）。主按钮在正中，左右两半边等宽，各自放自己的按钮；
// 哪半边放不下，就按 COLLAPSE 的顺序收起那半边里的下一个按钮（另一半边够用时不动它）；有按钮被收起时右半边多一个「⋯」，它也占宽度。
// 返回 { hidden: 被收起的按钮 id（Set）, more: 「⋯」是否出现 }。放不下又没有可收的按钮时到此为止（宽度小到只剩主按钮与固定时）。
export function rowPlan(width: number, size: RowSize = ROW_SIZE): RowPlan {
  const half = (width - size.ROUND - 2 * size.CENTER) / 2,
    hidden = new Set<ControlButtonId>(),
    shown = (ids: readonly ControlButtonId[]): number => ids.filter((id) => !hidden.has(id)).length;
  for (;;) {
    const over: Record<ControlRowSide, boolean> = {
      left: need(shown(ROW.left), shown(ROW.midLeft), size) > half,
      // 右半边：紧贴主按钮的一组，之后是（有收起时的）「⋯」与固定，靠右。
      right: need(shown(ROW.midRight), (hidden.size ? 1 : 0) + 1, size) > half,
    };
    const next = COLLAPSE.find((id) => !hidden.has(id) && over[sideOf(id)]);
    if (!next) break;
    hidden.add(next);
  }
  return { hidden, more: hidden.size > 0 };
}
// 循环（总控栏的轮换按钮，运行时类偏好 'loopMode'）：'file' 单文件循环、'book' 本书循环（默认）、'books' 跨书循环，没有"不循环"。
// 点击按 LOOPS 的顺序轮换（滚动模式按 MODES 的顺序，轮换见 core/cycle.ts 的 step）。读入：合法值原样，其余为本书循环。
export const LOOPS: readonly LoopMode[] = ['file', 'book', 'books'];
export const loopOf = (v: unknown): LoopMode => (LOOPS.includes(v as LoopMode) ? (v as LoopMode) : 'book');
// 自动播放（总控栏的开关按钮，偏好 'autoplay'）图片模式下不可用（那里没有媒体可播）：按钮 aria-disabled 并说明原因，偏好的值不变（media/autoplay.ts 同用这条规则）。
export const autoplayOk = (mode: PlayMode): boolean => mode !== 'comic';
// 变暗并禁用的控件（不隐藏、不移动）：影音模式下滚动速率（影音模式按媒体自己的时间走）。
// 「自动滚动」任何模式、有无图片和媒体都可用（没有可看的内容时由开始时的检查提示）；其余按钮始终可用
// （自动播放在图片模式下不可用，用 aria-disabled，见 autoplayOk）。返回禁用的控件 id 集合。
export function disabledControls({ mode }: { mode: PlayMode }): Set<ControlButtonId> {
  const off = new Set<ControlButtonId>();
  if (mode === 'media') off.add('scrollRate');
  return off;
}
