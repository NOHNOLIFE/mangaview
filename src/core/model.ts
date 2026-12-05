import type { BookBase, DefaultSort, Ordered, Page, PageKind, PageName, SortMode } from '../types/model.ts';
export interface PageNames {
  name: PageName;
  file?: string;
  src?: string;
}
export interface PageSize extends PageNames {
  w?: number;
  h?: number;
}
export type AvKind = 'video' | 'audio';
/** 避免 FolderPage[] | LoosePage[] | VirtualPage[] 联合数组导致 indexOf / includes 参数收窄成 never。 */
export const pageList = (book: Pick<BookBase, 'pages'>): Page[] => book.pages;
export const isImage = (name: string): boolean => /\.(avif|bmp|gif|ico|jfif|jpe?g|png|svg|webp|apng)$/i.test(name);
// 仅按扩展名判断且不读盘；UNPLAYABLE 仅在首次导入时提示一次，刷新不再提示
const KINDS = new Map<string, AvKind>([
  ...'mp4 m4v webm mkv mov ogv'.split(' ').map((x): [string, AvKind] => [x, 'video']),
  ...'mp3 flac wav ogg oga opus m4a aac weba'.split(' ').map((x): [string, AvKind] => [x, 'audio']),
]);
const UNPLAYABLE = new Set(
  'avi wmv flv f4v rmvb rm ts m2ts mts mpg mpeg vob 3gp 3g2 asf divx wma ape ac3 dts amr'.split(' '),
);
export const extOf = (name: string | null | undefined): string => {
  const m = /\.([^./\\]+)$/.exec(name ?? '');
  return m ? m[1].toLowerCase() : '';
};
export const kindOf = (name: unknown): PageKind | null =>
  typeof name !== 'string' ? 'image' : (KINDS.get(extOf(name)) ?? (isImage(name) ? 'image' : null));
export const isContent = (name: unknown): boolean => kindOf(name) !== null;
export const unplayable = (name: string): boolean => UNPLAYABLE.has(extOf(name));
// 同主文件名对应多个媒体时不猜测跳过；精确扩展名匹配（X.flac.pbf）优先于 X.pbf
export const isPbf = (name: unknown): boolean => typeof name === 'string' && /\.pbf$/i.test(name);
const isAvName = (n: string) => ['video', 'audio'].includes(kindOf(n) ?? '');
export function pairPbf(names: string[], pbfs: string[]): Map<string, string> {
  const low = (s: string) => s.toLowerCase(),
    media = names.filter(isAvName),
    exact = new Map(media.map((n) => [low(n), n])),
    stems = new Map<string, string[]>(),
    out = new Map<string, string>(),
    rest: Array<[string, string]> = [];
  for (const n of media) {
    const s = stemOf(n);
    if (!stems.has(s)) stems.set(s, []);
    stems.get(s)!.push(n);
  }
  for (const p of pbfs) {
    const base = low(p.slice(0, -4)),
      m = exact.get(base);
    if (m) out.set(m, p);
    else rest.push([base, p]);
  }
  for (const [base, p] of rest) {
    const list = stems.get(base);
    if (list?.length === 1 && !out.has(list[0])) out.set(list[0], p);
  }
  return out;
}
// 多个媒体主文件名均可前缀匹配时取最长者（如 ep1.part2.srt 配 ep1.part2.mp4 而非 ep1.mp4）
export const isSub = (name: unknown): boolean => typeof name === 'string' && /\.(srt|vtt|ass|ssa|lrc)$/i.test(name);
const stemOf = (name: string) => stem(name).toLowerCase();
export function pairSubs(names: string[], subs: string[]): Map<string, string[]> {
  const stems = new Map<string, string[]>(),
    out = new Map<string, string[]>();
  for (const n of names)
    if (isAvName(n)) {
      const s = stemOf(n);
      if (!stems.has(s)) stems.set(s, []);
      stems.get(s)!.push(n);
    }
  for (const sub of subs) {
    const low = sub.toLowerCase();
    let best: string | null = null;
    for (let i = low.indexOf('.'); i > 0; i = low.indexOf('.', i + 1))
      if (stems.has(low.slice(0, i))) best = low.slice(0, i);
    for (const m of best == null ? [] : stems.get(best)!) {
      if (!out.has(m)) out.set(m, []);
      out.get(m)!.push(sub);
    }
  }
  for (const list of out.values()) list.sort(natural);
  return out;
}
export function defaultSub(media: string, subs: Iterable<string>): string | null {
  const list = [...subs].sort(natural),
    s = stemOf(media);
  return list.find((x) => stemOf(x) === s) ?? list[0] ?? null;
}
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const natural = (a: string, b: string): number => collator.compare(a, b) || (a > b ? 1 : a < b ? -1 : 0);
export function shuffled<T>(list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  if (out.length > 1 && out.every((v, i) => v === list[i])) [out[0], out[1]] = [out[1], out[0]];
  return out;
}
export const orderOf = (book: { ordered?: Ordered | null }): Ordered => book.ordered ?? 'nameAsc';
export const ownSort = (book: { sort?: SortMode | null }): SortMode | null => book.sort ?? null;
export function needsSort(
  book: {
    virtual?: boolean;
    sort?: SortMode | null;
    ordered?: Ordered | null;
    shuffleRevision?: DefaultSort['revision'];
  },
  defaults: DefaultSort,
): boolean {
  if (book.virtual) return false; // 虚拟书恒为手动顺序
  const own = ownSort(book),
    mode = own ?? defaults.mode;
  return orderOf(book) !== mode || (own === null && mode === 'shuffle' && book.shuffleRevision !== defaults.revision);
}
export const byTime = (mode: Ordered | string): boolean => mode === 'timeAsc' || mode === 'timeDesc';
// name 是页内唯一标识（散图可能带区分序号），读文件用 fileOf、展示用 shownName
export const fileOf = (p: PageNames): string => p.file ?? (p.src ? p.name.slice(p.src.length + 1) : p.name);
export const shownName = (p: PageNames & { path?: string }): string =>
  p.file != null ? (p.path ? p.path + '/' : '') + p.file : p.name;
export const pageKind = (p: PageNames): PageKind => kindOf(fileOf(p)) ?? 'image';
export const isAv = (kind: unknown): kind is AvKind => kind === 'video' || kind === 'audio';
export const isAvPage = (p: PageNames): boolean => isAv(pageKind(p));
// 按页表引用与长度缓存音视频页序号，避免每帧全书重扫
const avPages = new WeakMap<object, { pages: PageNames[]; n: number; idx: number[] }>();
export function avOf(book: { pages: PageNames[] }): number[] {
  let c = avPages.get(book);
  if (!c || c.pages !== book.pages || c.n !== book.pages.length) {
    const idx: number[] = [];
    book.pages.forEach((p, i) => isAvPage(p) && idx.push(i));
    avPages.set(book, (c = { pages: book.pages, n: book.pages.length, idx }));
  }
  return c.idx;
}
export const kindIcon = (kind: PageKind | string): 'music' | 'film' | 'photo' =>
  kind === 'audio' ? 'music' : kind === 'video' ? 'film' : 'photo';
export function compareDirs(a: string, b: string): number {
  if (a === b) return 0;
  const A = a ? a.split('/') : [],
    B = b ? b.split('/') : [];
  for (let i = 0; i < Math.min(A.length, B.length); i++) {
    const c = natural(A[i], B[i]);
    if (c) return c;
  }
  return A.length - B.length;
}
// 目录相同时再按 src key 分开，防止合并作品两卷同目录名时交错
export const nameOrder =
  <P extends PageNames & { path?: string }>(dir: (p: P) => string = (p) => p.path ?? '') =>
  (a: P, b: P): number =>
    compareDirs(dir(a), dir(b)) ||
    natural(a.src ?? '', b.src ?? '') ||
    natural(fileOf(a), fileOf(b)) ||
    natural(a.name, b.name);
export function sortedPages<P extends PageNames & { path?: string; lastModified?: number }>(
  pages: readonly P[],
  mode: Ordered | string,
  dir?: (p: P) => string,
): P[] {
  if (mode === 'shuffle') return shuffled(pages);
  const direction = mode === 'nameDesc' || mode === 'timeDesc' ? -1 : 1;
  const byName = nameOrder(dir);
  return [...pages].sort((a, b) => {
    if (byTime(mode)) {
      const timeA = a.lastModified ?? NaN,
        timeB = b.lastModified ?? NaN,
        knownA = Number.isFinite(timeA),
        knownB = Number.isFinite(timeB);
      if (knownA !== knownB) return knownA ? -1 : 1;
      if (knownA && timeA !== timeB) return direction * (timeA - timeB);
      return byName(a, b);
    }
    return direction * byName(a, b);
  });
}
// splitTail 保留扩展名及其前 keep 字符供 .mid-name 中间省略
export const clipEnd = (s: string, max = 40): string => {
  const a = [...s];
  return a.length <= max ? s : a.slice(0, max - 1).join('') + '…';
};
export function splitTail(name: string, keep = 8): [string, string] {
  const a = [...name],
    ext = [...(/\.[^./\s]{1,8}$/.exec(name)?.[0] ?? '')].length,
    n = Math.min(a.length, ext + keep);
  return n >= a.length ? [name, ''] : [a.slice(0, a.length - n).join(''), a.slice(a.length - n).join('')];
}
export function cellRatio(pages: PageSize[]): number {
  const r = pages
    .filter((p) => p.w && p.h)
    .map((p) => (p.h ?? 0) / (p.w ?? 1))
    .sort((x, y) => x - y);
  return Math.min(1.6, Math.max(0.7, r.length ? r[r.length >> 1] : 1.4));
}
// 前瞻断言确保以点开头的 .hidden 不被当作扩展名去掉
export const stem = (name: string): string => name.replace(/(?<=.)\.[^./\s]{1,8}$/, '');
// 累计高度同时服务于虚拟滚动、跳转与续读；音频卡固定高须匹配 media/shell.css
export const AUDIO_H = 246;
export function offsets(
  pages: PageSize[],
  width: number,
  fit: boolean,
  cap = Infinity,
  nav: boolean | number = false,
): number[] {
  const starts = [0],
    cell = nav ? width * (typeof nav === 'number' ? nav : cellRatio(pages)) : 0;
  for (const p of pages) {
    const kind = pageKind(p);
    let h: number;
    if (nav && kind !== 'image') h = cell;
    else if (kind === 'audio') h = AUDIO_H;
    else {
      const w = p.w || (kind === 'video' ? 1600 : 800),
        ph = p.h || (kind === 'video' ? 900 : 1120);
      h = (ph * (fit ? width : Math.min(width, w))) / w;
      if (kind === 'video' && !nav) h = Math.min(h, cap);
    }
    starts.push(starts[starts.length - 1] + Math.max(1, h));
  }
  return starts;
}
export function clock(s: number): string {
  s = Math.max(0, Math.floor(Number.isFinite(s) ? s : 0));
  const h = Math.floor(s / 3600),
    m = Math.floor(s / 60) % 60,
    x = String(s % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + x : m + ':' + x;
}
export const seekStep = (ms: number): number => (ms < 1000 ? 2 : ms < 2000 ? 5 : ms < 3000 ? 10 : 30);
export const nudge = (v: number, d: number): number =>
  Math.round(Math.min(1, Math.max(0, (Number.isFinite(v) ? v : 1) + d * 0.05)) * 100) / 100;
export function videoWidth(p: PageSize, width: number, fit: boolean, cap = Infinity): number {
  const w = p.w || 1600,
    h = p.h || 900,
    dw = fit ? width : Math.min(width, w);
  return (h * dw) / w > cap ? (cap * w) / h : dw;
}
export function at(starts: number[], y: number): { i: number; f: number } {
  let lo = 0,
    hi = starts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid] <= y) lo = mid;
    else hi = mid;
  }
  return { i: lo, f: Math.min(1, Math.max(0, (y - starts[lo]) / (starts[lo + 1] - starts[lo] || 1))) };
}
export const point = (s: number[], { i, f }: { i: number; f: number }): number => s[i] + (s[i + 1] - s[i]) * f;
