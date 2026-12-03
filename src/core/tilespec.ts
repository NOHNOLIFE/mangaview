// 图片化列表（格子）的规格：纯函数与常量，不碰 DOM。规则的正文在 {HiBako_H}/pwa/docs/guide/ui/tile-ui.md；改规则要同时改本文件、
// 样式 ui/tilekit.css 与 tests/tiles*.browser.mjs（tests/tiles.browser.mjs 会核对样式里的 token 与这里的数值一致）。
// 内容：
// - 档位 tierOf（按格子宽度分 s / m / l，带迟滞）与各档的尺寸 GEOM；
// - 信息项 × 槽位 × 档位的矩阵 ITEMS（每个信息项只有一个槽位；降级只删不换）与查询 itemsAt / slotOf / visibleAt；
// - 名称条的文字规则 nameOf（主名 / 副名 / 前缀图标 / 是否常显 / 行数）；
// - 状态通道的类名 STATE、节点预算 BUDGET、悬停按钮个数上限 ACTIONS_MAX；
// - 颜色 token 与对比度计算（按白页最坏情况），CHECKS 列出必须达标的组合。
// 实体 kind：book（书架封面、保险区封面）、page（缩略图栏 / 全屏缩略图的页）、mark（书签格）、fold（折叠块）。
// 不做的事：不建 DOM（见 ui/tilekit.ts），不读布局，不含文案（调用方把已翻译好的文字传进来）。

import type { PageKind } from '../types/model.ts';

export type Tier = 's' | 'm' | 'l';
export type TileSlot = 'bk' | 'tl' | 'tr' | 'bl' | 'br' | 'nm' | 'pg' | 'el';
export type TileKind = 'book' | 'page' | 'mark' | 'fold';
export type ShowMode = 'on' | 'hot' | '';
export type ActiveShowMode = 'on' | 'hot';

export interface TierGeom {
  m: number;
  chip: number;
  font: number;
  icon: number;
  tick: number;
  btn: number;
  btnMax: number;
  bar: number;
  barFont: number;
  bar2: number;
}
export interface TileItemSpec {
  id: string;
  slot: TileSlot;
  kinds: TileKind[];
  show: Record<Tier, ShowMode>;
}
export interface TileItemAt {
  id: string;
  slot: TileSlot;
  show: ActiveShowMode;
}
export interface TileNameInfo {
  kind: TileKind;
  av?: PageKind;
  named?: boolean;
  name?: string | null;
  file?: string | null;
  title?: string | null;
  pages?: string | null;
  progress?: string | null;
  warn?: string | null;
  caption?: string | null;
  textCover?: boolean;
}
export type TileNameId = 'title' | 'caption' | 'markname' | 'fnameImg' | 'fname';
export interface TileNameSpec {
  id: TileNameId;
  main: string;
  mid: boolean;
  icon: 'bookmark' | null;
  sub: string | null;
  tone: 'warn' | null;
  when: ActiveShowMode;
  rows: 1 | 2;
}
export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}
export type ColorInput = string | RgbaColor;
export interface ContrastCheck {
  name: string;
  fg: string;
  bg: string;
  min: number;
}
export interface ContrastResult {
  name: string;
  ratio: number;
  min: number;
  ok: boolean;
}

export const TIERS = ['s', 'm', 'l'] as const;
// 档位的宽度阈值：m 从 100px 起，l 从 150px 起；迟滞 4px：升档要超过阈值 + 4，降档要低于阈值 - 4，之间保持原档，拖宽时不来回切换。
export const EDGES = { m: 100, l: 150 } as const;
export const HYST = 4;
const EDGE: readonly [number, number] = [EDGES.m, EDGES.l];
// tierOf(宽度, 上一档?) → 's' | 'm' | 'l'。没有上一档（第一次）时按阈值直接分；宽度不是正数时保持上一档（没有则 's'）。
export function tierOf(width: number, prev?: string): Tier {
  const p0 = TIERS.indexOf(prev as Tier);
  if (!(width > 0)) return p0 < 0 ? 's' : (prev as Tier);
  if (p0 < 0) return TIERS[EDGE.filter((e) => width >= e).length];
  let p = p0;
  while (p < 2 && width >= EDGE[p] + HYST) p++;
  while (p > 0 && width < EDGE[p - 1] - HYST) p--;
  return TIERS[p];
}

// 各档的尺寸（px），与 tilekit.css 里 [data-tier] 的变量一一对应（tests/tiles.browser.mjs 核对）：
// m 边距；chip 角标高；font 角标字号；icon 角标图标；tick 多选勾；btn 悬停按钮；btnMax 悬停按钮个数上限（超出的收进「⋯」）；
// bar 名称条高（0 = 不建）；barFont 名称条字号；bar2 两行名称条的高（只有 l 档有两行，其余档与 bar 同）。
export const GEOM: Record<Tier, TierGeom> = {
  s: { m: 4, chip: 16, font: 10, icon: 11, tick: 18, btn: 22, btnMax: 2, bar: 0, barFont: 11, bar2: 0 },
  m: { m: 5, chip: 18, font: 10, icon: 12, tick: 20, btn: 24, btnMax: 3, bar: 20, barFont: 11, bar2: 20 },
  l: { m: 6, chip: 20, font: 11, icon: 13, tick: 22, btn: 28, btnMax: 5, bar: 22, barFont: 12, bar2: 38 },
};
export const ACTIONS_MAX: Record<Tier, number> = { s: GEOM.s.btnMax, m: GEOM.m.btnMax, l: GEOM.l.btnMax };

// 环的数值（tilekit.css 的 --t-*-w 等）：悬停 = 白环 + 内侧深线；当前 = 强调色环 + 内侧深线 + 内光。改观感改这里与 tilekit.css 两处。
export const RING = {
  hot: { w: 2, deep: 1 },
  cur: { w: { s: 3, m: 4, l: 4 } as Record<Tier, number>, deep: 1, glow: 14 },
  flashMs: 520,
};

// 每格常驻节点数上限（tilekit 的 countNodes、tilecheck 的 nodeBudget 按同一规则数：不计 svg 图标、画面（.t-bk 及里面的内容、直接放在格子里的图片 / 画布 / 视频）与悬停按钮层 .t-tr，它们按需创建）。
export const BUDGET = { lite: 6, full: 12 } as const;

// 状态类名（四个通道：hot 交互反馈、cur 当前、picked 选择、bad / load 占位与异常）。
export const STATE = { hot: 'is-hot', cur: 'is-cur', picked: 'is-picked', bad: 'is-bad', load: 'is-load' } as const;

// ---- 信息项 × 槽位 × 档位 ----
// 槽位：bk 画面；tl 左上（多选勾）；tr 右上（悬停按钮；静止时是异常标记）；bl 左下（页码、书签数、评分、折叠数）；
// br 右下（虚拟书图标、类型 + 时长）；nm 底部名称条；pg 最底 3px 阅读进度；el 左缘 4px 前置标记。
export const SLOTS: readonly TileSlot[] = ['bk', 'tl', 'tr', 'bl', 'br', 'nm', 'pg', 'el'];
const ON = 'on', // 常显
  HOT = 'hot', // 悬停 / 键盘选中 / 当前时才出现
  OFF = '';
// [id, 槽位, 适用实体, s, m, l]；同一槽位里按表里的先后为优先级（小档只留靠前的）。
type TableRow = readonly [id: string, slot: TileSlot, kinds: string, s: ShowMode, m: ShowMode, l: ShowMode];
const TABLE: readonly TableRow[] = [
  ['bk', 'bk', 'book page mark fold', ON, ON, ON],
  ['title', 'nm', 'book', OFF, OFF, HOT], // 书名；文字封面（封面自己就写着书名）不建名称条，见 nameOf
  ['fname', 'nm', 'page mark', OFF, ON, ON], // 视频、音频的文件名；未改名的媒体书签
  ['markname', 'nm', 'mark', OFF, ON, ON], // 已改名的书签的名字（图片 / 媒体书签），带书签图标前缀
  ['fnameImg', 'nm', 'page', OFF, OFF, HOT], // 图片页的文件名
  ['caption', 'nm', 'fold', OFF, OFF, ON], // 折叠块的「已折叠」
  ['sub', 'nm', 'book', OFF, OFF, HOT], // 副名：页数 · 进度，或异常说明（--warn）
  ['virt', 'br', 'book', ON, ON, ON], // 虚拟书标识
  ['kind', 'br', 'book page mark', ON, ON, ON], // 类型图标（film / music）
  ['dur', 'br', 'page mark', OFF, ON, ON], // 时长 / 书签时间点（与类型图标同一个胶囊）
  ['index', 'bl', 'page mark', OFF, OFF, HOT], // 页码 / 序号
  ['count', 'bl', 'book page', ON, ON, ON], // 书签数（S 档只留数字）
  ['rating', 'bl', 'book', OFF, OFF, ON],
  ['foldN', 'bl', 'fold', ON, ON, ON], // 折叠数「×N」
  ['progress', 'pg', 'book', ON, ON, ON],
  ['front', 'el', 'page', ON, ON, ON], // 前置标记
  ['pick', 'tl', 'book page', ON, ON, ON], // 多选勾（罩层在格子的 ::before）
  ['actions', 'tr', 'book page mark', HOT, HOT, HOT], // 悬停功能按钮（个数上限见 ACTIONS_MAX）
  ['warn', 'tr', 'book page mark', ON, ON, ON], // 异常标记（hot 时让位给按钮）
];
export const ITEMS: Record<string, TileItemSpec> = Object.fromEntries(
  TABLE.map(([id, slot, kinds, s, m, l]): [string, TileItemSpec] => [
    id,
    { id, slot, kinds: kinds.split(' ') as TileKind[], show: { s, m, l } },
  ]),
);
export const slotOf = (id: string): TileSlot | null => ITEMS[id]?.slot ?? null;
// 该信息项在这一档的显示方式：'on' 常显 / 'hot' 悬停时 / '' 不显示。
export const visibleAt = (id: string, tier: Tier): ShowMode => ITEMS[id]?.show[tier] ?? OFF;
const RANK: Record<ShowMode, number> = { [OFF]: 0, [HOT]: 1, [ON]: 2 };
export const rankOf = (mode: ShowMode): number => RANK[mode] ?? 0;
// 这个实体在这一档里有哪些信息项：[{id, slot, show}]，按槽位的顺序、同槽位按优先级。
export function itemsAt(kind: TileKind, tier: Tier): TileItemAt[] {
  const out: TileItemAt[] = [];
  for (const slot of SLOTS)
    for (const it of Object.values(ITEMS))
      if (it.slot === slot && it.kinds.includes(kind) && it.show[tier])
        out.push({ id: it.id, slot, show: it.show[tier] as ActiveShowMode });
  return out;
}

// ---- 名称条的文字规则 ----
// nameOf(info, tier) → null | { id, main, mid, icon, sub, tone, when, rows }
//   info：{kind, av?, named?, name?, file?, title?, pages?, progress?, warn?, caption?, textCover?}
//     kind 'book'：title 书名，pages / progress 已翻译好的文字（如「120 页」「42%」），warn 异常说明（过期、缺卷），textCover 文字封面；
//     kind 'page'：av 'video' | 'audio' | 'image'（缺省为 image），file 文件名；
//     kind 'mark'：av 同上，named 是否改过名（默认名「书签N」不显示），name 书签名，file 文件名（媒体书签）；
//     kind 'fold'：caption「已折叠」。
//   返回：main 主名；mid 为真时按文件名省略中间（保留结尾序号 / 扩展名），否则省略末尾；icon 前缀图标 id（书签名带 'bookmark'）；
//   sub 副名（书的第二行）；tone 'warn' 时副名用 --warn；when 'on' 常驻 / 'hot' 悬停或当前时出现；rows 1 或 2；
//   这一档不显示（S 档不建）或没有可写的内容时为 null。媒体书签条里只放一个主名：已改名 → 书签名，未改名 → 文件名。
export function nameOf(info: TileNameInfo, tier: Tier): TileNameSpec | null {
  const { kind, av = 'image' } = info;
  let id: TileNameId,
    main: string | null | undefined,
    mid = false,
    icon: 'bookmark' | null = null,
    sub: string | null = null,
    tone: 'warn' | null = null;
  if (kind === 'book') {
    if (info.textCover) return null;
    id = 'title';
    main = info.title;
    sub = info.warn || [info.pages, info.progress].filter(Boolean).join(' · ') || null;
    if (info.warn) tone = 'warn';
  } else if (kind === 'fold') {
    id = 'caption';
    main = info.caption;
  } else if (kind === 'mark' && info.named) {
    id = 'markname';
    main = info.name;
    icon = 'bookmark';
  } else if (av === 'image') {
    if (kind !== 'page') return null; // 图片书签没改名时没有名称条
    id = 'fnameImg';
    main = info.file;
    mid = true;
  } else {
    id = 'fname';
    main = info.file;
    mid = true;
  }
  const when = visibleAt(id, tier);
  if (!when || !main) return null;
  const two = id === 'title' && !!sub && tier === 'l' && GEOM.l.bar2 > 0;
  return { id, main, mid, icon, sub: two ? sub : null, tone: two ? tone : null, when, rows: two ? 2 : 1 };
}

// ---- 颜色 token 与对比度 ----
// 叠在画面上的字与图标都放在深底上：角标 / 悬停按钮底 .84，名称条底 .88；对比度按背后是白页的最坏情况算。
export const COLORS = {
  chipBg: 'rgba(10,10,12,.84)',
  barBg: 'rgba(10,10,12,.88)',
  white: '#ffffff',
  muted: '#a0a1ab',
  warn: '#ffb35c',
  virt: '#b08cff',
  accent: '#ff7a59',
  accentInk: '#2a0e05',
  pick: '#2f7dff',
  deepHot: 'rgba(0,0,0,.55)',
  deepCur: 'rgba(0,0,0,.75)', // 白页上强调色与深线的对比度要 ≥ 3（.6 只有 2.2），所以当前环的内侧深线取 .75
  page: '#ffffff',
  dark: '#000000',
} as const;
export function parseColor(s: string): RgbaColor {
  s = String(s).trim().toLowerCase();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (m) {
    const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (!m) throw Error('Unsupported colour: ' + s);
  const a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return { r: +m[1], g: +m[2], b: +m[3], a };
}
// top 叠在 bottom 上（bottom 不透明）得到的不透明颜色。
export function over(top: ColorInput, bottom: ColorInput): RgbaColor {
  const t = typeof top === 'string' ? parseColor(top) : top,
    b = typeof bottom === 'string' ? parseColor(bottom) : bottom;
  return { r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 };
}
const lin = (v: number): number => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const luminance = ({ r, g, b }: Pick<RgbaColor, 'r' | 'g' | 'b'>): number =>
  0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
// contrast(前景, 背景, 背后的页) → 对比度（前景、背景可半透明，依次叠在 page 上；省略 page 时按白页）。
export function contrast(fg: ColorInput, bg: ColorInput, page: ColorInput = COLORS.page): number {
  const base = over(bg, page),
    f = over(fg, base),
    [x, y] = [luminance(f), luminance(base)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
// 必须达标的组合（要求：文字 4.5，图标与图形 3）；环的深线要让强调色环在白页上也分得出来。
export const CHECKS: readonly ContrastCheck[] = [
  { name: 'white on chip', fg: COLORS.white, bg: COLORS.chipBg, min: 4.5 },
  { name: 'white on name bar', fg: COLORS.white, bg: COLORS.barBg, min: 4.5 },
  { name: 'muted on chip', fg: COLORS.muted, bg: COLORS.chipBg, min: 4.5 },
  { name: 'muted on name bar', fg: COLORS.muted, bg: COLORS.barBg, min: 4.5 },
  { name: 'warn on chip', fg: COLORS.warn, bg: COLORS.chipBg, min: 4.5 },
  { name: 'virt on chip', fg: COLORS.virt, bg: COLORS.chipBg, min: 4.5 },
  { name: 'accent icon on chip', fg: COLORS.accent, bg: COLORS.chipBg, min: 3 },
  { name: 'cur ring deep line on accent', fg: COLORS.accent, bg: COLORS.deepCur, min: 3 },
  { name: 'hot ring deep line on white page', fg: COLORS.deepHot, bg: COLORS.page, min: 3 },
  { name: 'white tick on pick', fg: COLORS.white, bg: COLORS.pick, min: 3 },
  { name: 'accent ink on accent', fg: COLORS.accentInk, bg: COLORS.accent, min: 4.5 },
];
export function checkAll(): ContrastResult[] {
  return CHECKS.map((c) => {
    const ratio = contrast(c.fg, c.bg);
    return { name: c.name, ratio, min: c.min, ok: ratio >= c.min };
  });
}
