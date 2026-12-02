// 筛选条件的纯逻辑：条件的归一化与比较、哪些条件生效（parts）、按条件匹配书（compileFilter），书的标签、书签数、页数、页类型、评分（取值、显示、配色、星的填充），
// 不碰 DOM，可在 Node 里测试（tests/core/criteria.test.mjs）。
import type { Book, Page, PageKind, ShelfFilter } from '../types/model.ts';
import type { FilterPart } from './types.ts';
import { pageKind } from '../core/model.ts';
import { norm } from '../core/match.ts';

// 筛选条件：{q 关键词, min/max 页数（字符串，空为不限）, rmin/rmax 评分（字符串，0.5 步进、1–10，空为不限；设了任一个时未评分的书不匹配）,
// tags 选中的标签, marked 只看有书签的书, kinds 页的类型（含有任一所选类型的页即匹配，空为不限）}。
// 缺字段或损坏的数据归一化为空条件（缺的字段即不限）。
export const KINDS: readonly PageKind[] = ['image', 'video', 'audio'];
export const KIND_LABEL: Record<PageKind, string> = { image: 'kindImage', video: 'kindVideo', audio: 'kindAudio' };
export const EMPTY: ShelfFilter = { q: '', min: '', max: '', rmin: '', rmax: '', tags: [], marked: false, kinds: [] };
// 评分：书的字段 rating，1–10、步进 0.5；没有（或无效）即未评分。
export const RATE_MIN = 1,
  RATE_MAX = 10,
  RATE_STEP = 0.5,
  STARS = 10;
// 取值：按 0.5 取整、夹在 1–10 之间；不是正数的为 null（未评分 / 不限）。
export function rateValue(v: unknown): number | null {
  if (v === '' || v == null || typeof v === 'boolean') return null;
  const n = +(v as string | number);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round(n / RATE_STEP) * RATE_STEP));
}
export const ratingOf = (b: Pick<Book, 'rating'> | null | undefined): number | null => rateValue(b?.rating);
// 显示：整数不带小数（7），半分带一位（7.5）。
export const rateText = (v: number | null | undefined): string =>
  v == null ? '' : Number.isInteger(v) ? String(v) : v.toFixed(1);
// 配色（弹出层里的星与封面角标共用）：5 分为分界，5 分及以下越低越冷（青 → 蓝），5 分以上越高越暖（黄 → 橙 → 红）；
// 返回 CSS 颜色。亮度保持在深色底上看得清的范围。
export function rateColor(v: unknown): string {
  const r = rateValue(v);
  if (r == null) return '';
  if (r <= 5) {
    const k = (r - RATE_MIN) / (5 - RATE_MIN); // 0（1 分）→ 1（5 分）
    return `hsl(${Math.round(228 - 40 * k)} 85% ${Math.round(62 - 4 * k)}%)`; // 蓝 228° → 青 188°
  }
  const k = (r - 5.5) / (RATE_MAX - 5.5); // 0（5.5 分）→ 1（10 分）
  return `hsl(${Math.round(52 - 52 * k)} 92% ${Math.round(56 + 2 * (1 - k))}%)`; // 黄 52° → 橙 → 红 0°
}
// 第 i 颗星（从 1 起）在分数 v 下的填充：0、0.5 或 1。
export const starFill = (v: unknown, i: number): number => Math.max(0, Math.min(1, (rateValue(v) ?? 0) - (i - 1)));
// 指针落在第 i 颗星的左半 / 右半时的分数（最低 1 分）。
export const starValue = (i: number, left: boolean): number => Math.max(RATE_MIN, i - (left ? RATE_STEP : 0));
// 键盘：← → 每次 0.5（未评分时从 1 分起），Home / End 到 1 / 10。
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
// 书的标签、书签数、页数（书一律经 core/normalize.ts 读入，这几个字段一定在）。
export const tagsOf = (b: Pick<Book, 'tags'>): string[] => b.tags,
  marksOf = (b: Pick<Book, 'bookmarks'>): number => b.bookmarks.length,
  pagesOf = (b: Pick<Book, 'pages'>): number => b.pages.length;
// 书中含有的页类型（'image' | 'video' | 'audio'，只按扩展名），按页表缓存：类型筛选和封面上的类型角标用。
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

// 生效的条件项（不含关键词，即筛选面板里的那些）：每个标签一项，页数、评分、书签、类型各一项。摘要、角标数、是否在筛选都由它得出。
export function parts(f: ShelfFilter): FilterPart[] {
  return [
    ...f.tags.map((tag): FilterPart => ({ type: 'tag', tag })),
    ...(f.min || f.max ? ([{ type: 'pages' }] as const) : []),
    ...(f.rmin || f.rmax ? ([{ type: 'rate' }] as const) : []),
    ...(f.marked ? ([{ type: 'marked' }] as const) : []),
    ...(f.kinds.length ? ([{ type: 'kinds' }] as const) : []),
  ];
}
// 去掉某一类条件时要覆盖的字段（标签按个去掉，不在这里）。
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
// 搜索文本按书缓存：书名、路径、标签或合并作品各卷（源文件夹）的名称、路径变化时才重新归一化。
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
// 编译条件 f（已 clean）→ 匹配函数 (书, 书名函数) → 是否符合：
// 关键词按空白分词、全部包含才算（'#标签' 一词匹配以它开头的标签）；页数在范围内；设了评分范围时未评分的书不匹配；
// 类型含有任一所选的；选中的标签都要有；只看有书签的。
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
