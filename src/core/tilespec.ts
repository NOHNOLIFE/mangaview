// 格子规格与计算规则，须与 {HiBako_H}/pwa/docs/rules/tile-ui.md 及 ui/tilekit.css 保持一致。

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
// 档位阈值 EDGES 与迟滞 HYST(4px)：升档超阈值 +4、降档低于阈值 -4，防止拖宽边界时抖动切换
export const EDGES = { m: 100, l: 150 } as const;
export const HYST = 4;
const EDGE: readonly [number, number] = [EDGES.m, EDGES.l];
export function tierOf(width: number, prev?: string): Tier {
  const p0 = TIERS.indexOf(prev as Tier);
  if (!(width > 0)) return p0 < 0 ? 's' : (prev as Tier);
  if (p0 < 0) return TIERS[EDGE.filter((e) => width >= e).length];
  let p = p0;
  while (p < 2 && width >= EDGE[p] + HYST) p++;
  while (p > 0 && width < EDGE[p - 1] - HYST) p--;
  return TIERS[p];
}

export const GEOM: Record<Tier, TierGeom> = {
  s: { m: 4, chip: 16, font: 10, icon: 11, tick: 18, btn: 22, btnMax: 2, bar: 0, barFont: 11, bar2: 0 },
  m: { m: 5, chip: 18, font: 10, icon: 12, tick: 20, btn: 24, btnMax: 3, bar: 20, barFont: 11, bar2: 20 },
  l: { m: 6, chip: 20, font: 11, icon: 13, tick: 22, btn: 28, btnMax: 5, bar: 22, barFont: 12, bar2: 38 },
};
export const ACTIONS_MAX: Record<Tier, number> = { s: GEOM.s.btnMax, m: GEOM.m.btnMax, l: GEOM.l.btnMax };

export const RING = {
  hot: { w: 2, deep: 1 },
  cur: { w: { s: 3, m: 4, l: 4 } as Record<Tier, number>, deep: 1, glow: 14 },
  flashMs: 520,
};

// 常驻节点数上限（不含 svg 图标、.t-bk 画面层与按需创建的 .t-tr 悬停按钮层）
export const BUDGET = { lite: 6, full: 12 } as const;

export const STATE = { hot: 'is-hot', cur: 'is-cur', picked: 'is-picked', bad: 'is-bad', load: 'is-load' } as const;

export const SLOTS: readonly TileSlot[] = ['bk', 'tl', 'tr', 'bl', 'br', 'nm', 'pg', 'el'];
const ON = 'on',
  HOT = 'hot',
  OFF = '';
// 同槽位内按行顺序为优先级（小档仅留靠前项）
type TableRow = readonly [id: string, slot: TileSlot, kinds: string, s: ShowMode, m: ShowMode, l: ShowMode];
const TABLE: readonly TableRow[] = [
  ['bk', 'bk', 'book page mark fold', ON, ON, ON],
  ['title', 'nm', 'book', OFF, OFF, HOT], // 文字封面自带书名，不建名称条
  ['fname', 'nm', 'page mark', OFF, ON, ON],
  ['markname', 'nm', 'mark', OFF, ON, ON],
  ['fnameImg', 'nm', 'page', OFF, OFF, HOT],
  ['caption', 'nm', 'fold', OFF, OFF, ON],
  ['sub', 'nm', 'book', OFF, OFF, HOT],
  ['virt', 'br', 'book', ON, ON, ON],
  ['kind', 'br', 'book page mark', ON, ON, ON],
  ['dur', 'br', 'page mark', OFF, ON, ON],
  ['index', 'bl', 'page mark', OFF, OFF, HOT],
  ['count', 'bl', 'book page', ON, ON, ON],
  ['rating', 'bl', 'book', OFF, OFF, ON],
  ['foldN', 'bl', 'fold', ON, ON, ON],
  ['progress', 'pg', 'book', ON, ON, ON],
  ['front', 'el', 'page', ON, ON, ON],
  ['pick', 'tl', 'book page', ON, ON, ON],
  ['actions', 'tr', 'book page mark', HOT, HOT, HOT],
  ['warn', 'tr', 'book page mark', ON, ON, ON], // hot 时让位给功能按钮
];
export const ITEMS: Record<string, TileItemSpec> = Object.fromEntries(
  TABLE.map(([id, slot, kinds, s, m, l]): [string, TileItemSpec] => [
    id,
    { id, slot, kinds: kinds.split(' ') as TileKind[], show: { s, m, l } },
  ]),
);
export const slotOf = (id: string): TileSlot | null => ITEMS[id]?.slot ?? null;
export const visibleAt = (id: string, tier: Tier): ShowMode => ITEMS[id]?.show[tier] ?? OFF;
const RANK: Record<ShowMode, number> = { [OFF]: 0, [HOT]: 1, [ON]: 2 };
export const rankOf = (mode: ShowMode): number => RANK[mode] ?? 0;
export function itemsAt(kind: TileKind, tier: Tier): TileItemAt[] {
  const out: TileItemAt[] = [];
  for (const slot of SLOTS)
    for (const it of Object.values(ITEMS))
      if (it.slot === slot && it.kinds.includes(kind) && it.show[tier])
        out.push({ id: it.id, slot, show: it.show[tier] as ActiveShowMode });
  return out;
}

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
  deepCur: 'rgba(0,0,0,.75)', // 白页上强调色与深线对比度需 ≥ 3（.6 仅 2.2），故取 .75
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
export function over(top: ColorInput, bottom: ColorInput): RgbaColor {
  const t = typeof top === 'string' ? parseColor(top) : top,
    b = typeof bottom === 'string' ? parseColor(bottom) : bottom;
  return { r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 };
}
const lin = (v: number): number => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const luminance = ({ r, g, b }: Pick<RgbaColor, 'r' | 'g' | 'b'>): number =>
  0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export function contrast(fg: ColorInput, bg: ColorInput, page: ColorInput = COLORS.page): number {
  const base = over(bg, page),
    f = over(fg, base),
    [x, y] = [luminance(f), luminance(base)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
// 文字对比度 ≥ 4.5，图标与图形（含白页上的环深线）≥ 3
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
