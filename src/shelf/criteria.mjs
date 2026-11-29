// 筛选条件的纯逻辑：条件的归一化与比较，书的标签、书签数、页数、页类型、评分（取值、显示、配色、星的填充），不碰 DOM，可在 Node 里测试。
import { pageKind } from '../core/model.mjs';
import { norm } from '../core/match.mjs';

// 筛选条件：{q 关键词, min/max 页数（字符串，空为不限）, rmin/rmax 评分（字符串，0.5 步进、1–10，空为不限；设了任一个时未评分的书不匹配）,
// tags 选中的标签, marked 只看有书签的书, kinds 页的类型（含有任一所选类型的页即匹配，空为不限）}。
// 旧数据或损坏的数据归一化为空条件（旧预设没有评分条件，即不限）。
export const KINDS = ['image', 'video', 'audio'],
  KIND_LABEL = { image: 'kindImage', video: 'kindVideo', audio: 'kindAudio' };
export const EMPTY = { q: '', min: '', max: '', rmin: '', rmax: '', tags: [], marked: false, kinds: [] };
// 评分：书的字段 rating，1–10、步进 0.5；没有（或无效）即未评分。
export const RATE_MIN = 1,
  RATE_MAX = 10,
  RATE_STEP = 0.5,
  STARS = 10;
// 取值：按 0.5 取整、夹在 1–10 之间；不是正数的为 null（未评分 / 不限）。
export function rateValue(v) {
  if (v === '' || v == null || typeof v === 'boolean') return null;
  const n = +v;
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round(n / RATE_STEP) * RATE_STEP));
}
export const ratingOf = (b) => rateValue(b?.rating);
// 显示：整数不带小数（7），半分带一位（7.5）。
export const rateText = (v) => (v == null ? '' : Number.isInteger(v) ? String(v) : v.toFixed(1));
// 配色（弹出层里的星与封面角标共用）：5 分为分界，5 分及以下越低越冷（青 → 蓝），5 分以上越高越暖（黄 → 橙 → 红）；
// 返回 CSS 颜色。亮度保持在深色底上看得清的范围。
export function rateColor(v) {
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
export const starFill = (v, i) => Math.max(0, Math.min(1, (rateValue(v) ?? 0) - (i - 1)));
// 指针落在第 i 颗星的左半 / 右半时的分数（最低 1 分）。
export const starValue = (i, left) => Math.max(RATE_MIN, i - (left ? RATE_STEP : 0));
// 键盘：← → 每次 0.5（未评分时从 1 分起），Home / End 到 1 / 10。
export function rateKey(v, key) {
  const r = rateValue(v);
  if (key === 'Home') return RATE_MIN;
  if (key === 'End') return RATE_MAX;
  const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[key];
  if (!d) return null;
  if (r == null) return RATE_MIN;
  return Math.min(RATE_MAX, Math.max(RATE_MIN, r + d * RATE_STEP));
}
export function clean(f) {
  if (!f || typeof f !== 'object') f = {};
  const num = (v) => (v !== '' && v != null && Number.isFinite(+v) && +v >= 0 ? String(Math.floor(+v)) : ''),
    seen = new Set(),
    tags = [];
  for (const x of Array.isArray(f.tags) ? f.tags : [])
    if (typeof x === 'string' && x.trim() && !seen.has(norm(x))) {
      seen.add(norm(x));
      tags.push(x.trim());
    }
  const kinds = Array.isArray(f.kinds) ? KINDS.filter((k) => f.kinds.includes(k)) : [];
  const rate = (v) => rateText(rateValue(v));
  return {
    q: typeof f.q === 'string' ? f.q : '',
    min: num(f.min),
    max: num(f.max),
    rmin: rate(f.rmin),
    rmax: rate(f.rmax),
    tags,
    marked: !!f.marked,
    kinds,
  };
}
export const same = (a, b) => {
  const k = (f) =>
    JSON.stringify([f.q.trim(), f.min, f.max, f.rmin ?? '', f.rmax ?? '', f.tags.map(norm).sort(), f.marked, f.kinds]);
  return k(a) === k(b);
};
export const tagsOf = (b) => (Array.isArray(b.tags) ? b.tags : []),
  marksOf = (b) => (Array.isArray(b.bookmarks) ? b.bookmarks.length : 0),
  pagesOf = (b) => b.pages?.length ?? 0;
// 书中含有的页类型（'image' | 'video' | 'audio'，只按扩展名），按页表缓存：类型筛选和封面上的类型角标用。
const kindCache = new WeakMap();
export const kindsOf = (b) => {
  const pages = b.pages || [];
  let c = kindCache.get(b);
  if (!c || c.pages !== pages || c.n !== pages.length) {
    c = { pages, n: pages.length, set: new Set(pages.map(pageKind)) };
    kindCache.set(b, c);
  }
  return c.set;
};
