// 书架筛选与评分的纯逻辑（不依赖 DOM）。
import type { Book, Page, PageKind, ShelfFilter } from '../types/model.ts';
import type { FilterPart } from './state.ts';
import { pageKind } from '../core/model.ts';
import { norm } from '../core/match.ts';

export const KINDS: readonly PageKind[] = ['image', 'video', 'audio'];
export const KIND_LABEL: Record<PageKind, string> = { image: 'kindImage', video: 'kindVideo', audio: 'kindAudio' };
export const EMPTY: ShelfFilter = { q: '', min: '', max: '', rmin: '', rmax: '', tags: [], marked: false, kinds: [] };
export const RATE_MIN = 1,
  RATE_MAX = 10,
  RATE_STEP = 0.5,
  STARS = 10;
export function rateValue(v: unknown): number | null {
  if (v === '' || v == null || typeof v === 'boolean') return null;
  const n = +(v as string | number);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round(n / RATE_STEP) * RATE_STEP));
}
export const ratingOf = (b: Pick<Book, 'rating'> | null | undefined): number | null => rateValue(b?.rating);
export const rateText = (v: number | null | undefined): string =>
  v == null ? '' : Number.isInteger(v) ? String(v) : v.toFixed(1);
// 5 分为冷暖分界（低分冷色、高分暖色），亮度保持在深色背景上清晰可读。
export function rateColor(v: unknown): string {
  const r = rateValue(v);
  if (r == null) return '';
  if (r <= 5) {
    const k = (r - RATE_MIN) / (5 - RATE_MIN);
    return `hsl(${Math.round(228 - 40 * k)} 85% ${Math.round(62 - 4 * k)}%)`;
  }
  const k = (r - 5.5) / (RATE_MAX - 5.5);
  return `hsl(${Math.round(52 - 52 * k)} 92% ${Math.round(56 + 2 * (1 - k))}%)`;
}
export const starFill = (v: unknown, i: number): number => Math.max(0, Math.min(1, (rateValue(v) ?? 0) - (i - 1)));
export const starValue = (i: number, left: boolean): number => Math.max(RATE_MIN, i - (left ? RATE_STEP : 0));
export function rateKey(v: unknown, key: string): number | null {
  const r = rateValue(v);
  if (key === 'Home') return RATE_MIN;
  if (key === 'End') return RATE_MAX;
  const d = ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 } as Record<string, number | undefined>)[key];
  if (!d) return null;
  if (r == null) return RATE_MIN;
  return Math.min(RATE_MAX, Math.max(RATE_MIN, r + d * RATE_STEP));
}
export function clean(f: unknown): ShelfFilter {
  const raw = (!f || typeof f !== 'object' ? {} : f) as Record<string, unknown>;
  const num = (v: unknown): string =>
      v !== '' && v != null && Number.isFinite(+(v as string | number)) && +(v as string | number) >= 0
        ? String(Math.floor(+(v as string | number)))
        : '',
    seen = new Set<string>(),
    tags: string[] = [];
  for (const x of Array.isArray(raw.tags) ? raw.tags : [])
    if (typeof x === 'string' && x.trim() && !seen.has(norm(x))) {
      seen.add(norm(x));
      tags.push(x.trim());
    }
  const kinds = Array.isArray(raw.kinds) ? KINDS.filter((k) => (raw.kinds as unknown[]).includes(k)) : [];
  const rate = (v: unknown): string => rateText(rateValue(v));
  return {
    q: typeof raw.q === 'string' ? raw.q : '',
    min: num(raw.min),
    max: num(raw.max),
    rmin: rate(raw.rmin),
    rmax: rate(raw.rmax),
    tags,
    marked: !!raw.marked,
    kinds,
  };
}
export const same = (a: ShelfFilter, b: ShelfFilter): boolean => {
  const k = (f: ShelfFilter) =>
    JSON.stringify([f.q.trim(), f.min, f.max, f.rmin, f.rmax, f.tags.map(norm).sort(), f.marked, f.kinds]);
  return k(a) === k(b);
};
export const tagsOf = (b: Pick<Book, 'tags'>): string[] => b.tags,
  marksOf = (b: Pick<Book, 'bookmarks'>): number => b.bookmarks.length,
  pagesOf = (b: Pick<Book, 'pages'>): number => b.pages.length;
const kindCache = new WeakMap<object, { pages: readonly Page[]; n: number; set: Set<PageKind> }>();
export const kindsOf = (b: Pick<Book, 'pages'>): Set<PageKind> => {
  const pages = b.pages;
  let c = kindCache.get(b);
  if (!c || c.pages !== pages || c.n !== pages.length) {
    c = { pages, n: pages.length, set: new Set(pages.map(pageKind)) };
    kindCache.set(b, c);
  }
  return c.set;
};

export function parts(f: ShelfFilter): FilterPart[] {
  return [
    ...f.tags.map((tag): FilterPart => ({ type: 'tag', tag })),
    ...(f.min || f.max ? ([{ type: 'pages' }] as const) : []),
    ...(f.rmin || f.rmax ? ([{ type: 'rate' }] as const) : []),
    ...(f.marked ? ([{ type: 'marked' }] as const) : []),
    ...(f.kinds.length ? ([{ type: 'kinds' }] as const) : []),
  ];
}
export const PART_RESET: Record<Exclude<FilterPart['type'], 'tag'>, Partial<ShelfFilter>> = {
  pages: { min: '', max: '' },
  rate: { rmin: '', rmax: '' },
  marked: { marked: false },
  kinds: { kinds: [] },
};
export const filtering = (f: ShelfFilter): boolean => !!f.q.trim() || parts(f).length > 0;

// 标签的归一化按字符串记忆：数千本书逐本比较、统计时不重复做 NFKC。
const tagNorms = new Map<string, string>();
export function normTag(x: string): string {
  let k = tagNorms.get(x);
  if (k === undefined) {
    if (tagNorms.size > 20000) tagNorms.clear();
    k = norm(x);
    tagNorms.set(x, k);
  }
  return k;
}
// 按书缓存归一化后的搜索文本，避免每次按键重算 NFKC。
const hays = new WeakMap<object, { key: string; text: string }>();
function hay(b: Book, title: (book: Book) => string): string {
  const key = [
    title(b),
    b.title ?? '',
    b.path ?? '',
    ...tagsOf(b),
    ...(b.sources?.length > 1 ? b.sources.flatMap((s) => [s.title ?? '', s.path ?? '']) : []),
  ].join('\n');
  let h = hays.get(b);
  if (h?.key !== key) {
    h = { key, text: norm(key.replace(/\n/g, ' ')) };
    hays.set(b, h);
  }
  return h.text;
}
export function compileFilter(f: ShelfFilter): (b: Book, title: (book: Book) => string) => boolean {
  const qtags: string[] = [],
    words: string[] = [];
  for (const w of f.q.trim().split(/\s+/))
    if (w.length > 1 && w.startsWith('#')) qtags.push(norm(w.slice(1)));
    else if (w) words.push(norm(w));
  const min = +f.min || 0,
    max = f.max !== '' ? +f.max : Infinity,
    rated = !!(f.rmin || f.rmax),
    rmin = +f.rmin || 0,
    rmax = f.rmax !== '' ? +f.rmax : Infinity,
    tags = f.tags.map(norm);
  return (b, title) => {
    const n = pagesOf(b);
    if (n < min || n > max || (f.marked && !marksOf(b))) return false;
    if (rated) {
      const r = ratingOf(b);
      if (r == null || r < rmin || r > rmax) return false;
    }
    if (f.kinds.length) {
      const mine = kindsOf(b);
      if (!f.kinds.some((k) => mine.has(k))) return false;
    }
    if (tags.length || qtags.length) {
      const mine = tagsOf(b).map(normTag);
      for (const k of tags) if (!mine.includes(k)) return false;
      for (const k of qtags) if (!mine.some((x) => x.startsWith(k))) return false;
    }
    if (words.length) {
      const h = hay(b, title);
      if (!words.every((w) => h.includes(w))) return false;
    }
    return true;
  };
}
