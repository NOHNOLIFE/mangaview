import type { BookBase, DefaultSort, Ordered, Page, PageKind, PageName, SortMode } from '../types/model.ts';
// 本文件的函数只用到页 / 书的几个字段，参数按用到的字段声明（页、书的完整形状见 types/model.ts）。
/** 页的名称相关字段：name 页名，file 散图 / 虚拟页的原文件名，src 合并作品里所属源的 key。 */
export interface PageNames {
  name: PageName;
  file?: string;
  src?: string;
}
/** 页的尺寸相关字段（排版用）：w、h 为图片 / 视频的像素。 */
export interface PageSize extends PageNames {
  w?: number;
  h?: number;
}
export type AvKind = 'video' | 'audio';
/**
 * 书的可见页，统一按 Page[] 取：文件夹书、散图图集、虚拟书的页表元素类型不同（FolderPage[] | LoosePage[] | VirtualPage[]），
 * 在这种联合数组上 indexOf / includes 的参数会被收窄成 never；经本函数取就没有这个问题（不复制、不改动页表）。
 */
export const pageList = (book: Pick<BookBase, 'pages'>): Page[] => book.pages;
export const isImage = (name: string): boolean => /\.(avif|bmp|gif|ico|jfif|jpe?g|png|svg|webp|apng)$/i.test(name);
// 页的类型（图片、视频、音频）只按扩展名判断，导入、刷新都不打开文件。媒体只收浏览器原生能播的格式；
// 浏览器播不了的常见媒体格式（unplayable）导入时提示、不建记录，刷新时不再提示。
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
// PotPlayer 书签（.pbf，见 pbf.ts）本身不是页：与同一目录（散图为同一批拖入）里主文件名相同的视频、音频配对（X.flac ↔ X.pbf），也接受 X.flac.pbf。
// 只看文件名、不读盘；同一主文件名对应多个媒体文件时不猜测、跳过；X.flac.pbf 与 X.pbf 都在时用前者。返回 Map(媒体文件名 → .pbf 文件名)。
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
// 外挂字幕（.srt .vtt .ass .ssa .lrc，解析见 subtitles.ts）本身不是页：与同一目录（散图为同一批拖入或图集里的同一相对目录）里的媒体配对，
// 字幕的文件名以媒体的主文件名开头再接 "."（片名.srt、片名.zh.srt、片名.chs.ass，不区分大小写）。只看文件名、不读盘。
// 几个媒体的主文件名都能接上时只配最长的那个（ep1.part2.srt 配 ep1.part2.mp4 而不是 ep1.mp4）；主文件名相同的几个媒体共用。
// 返回 Map(媒体文件名 → [字幕文件名，按文件名顺序])。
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
// 默认的字幕：与媒体完全同名（只差扩展名）的优先，其次按文件名顺序第一个。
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
// 页表实际按什么排（book.ordered，记录里没有时是文件名正序）。
export const orderOf = (book: { ordered?: Ordered | null }): Ordered => book.ordered ?? 'nameAsc';
// 本书自己的排序设置（book.sort）；null 表示跟随默认。它是「设置」，orderOf 是「结果」：设置变了、页表还没重排时两者不同。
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
  if (book.virtual) return false; // 虚拟书只有手动顺序（virtual.ts）
  const own = ownSort(book),
    mode = own ?? defaults.mode;
  return orderOf(book) !== mode || (own === null && mode === 'shuffle' && book.shuffleRevision !== defaults.revision);
}
export const byTime = (mode: Ordered | string): boolean => mode === 'timeAsc' || mode === 'timeDesc';
// 页名是页在书内的唯一标识（书签、阅读位置靠它），不一定等于文件名：
// 合并作品（多个源文件夹）的页名为“源 key/文件名”，page.src 为源的 key；单文件夹书的页名就是文件名；
// 散图另记 file（文件名）和 path（来自文件夹时的相对目录），同名的不同图片页名加序号区分（见 sources.ts addLoose）。
export const fileOf = (p: PageNames): string => p.file ?? (p.src ? p.name.slice(p.src.length + 1) : p.name);
// 界面上显示的名称：散图为“相对目录/文件名”（不带区分用的序号），其他书为页名。
export const shownName = (p: PageNames & { path?: string }): string =>
  p.file != null ? (p.path ? p.path + '/' : '') + p.file : p.name;
// 页的类型：'image' | 'video' | 'audio'（散图的页名可能带区分序号，按文件名判断）。
export const pageKind = (p: PageNames): PageKind => kindOf(fileOf(p)) ?? 'image';
// 视频或音频（能放进播放器的类型）；能不能真的播放还要看页记录的探测结果，由播放器一侧判断（media 的 S.playable）。
export const isAv = (kind: unknown): kind is AvKind => kind === 'video' || kind === 'audio';
export const isAvPage = (p: PageNames): boolean => isAv(pageKind(p));
// 一本书里视频、音频页的序号（页的类型只按扩展名，页表不变就不变；页表换了或页数变了重取）：几何、上一个 / 下一个媒体每帧都要问，
// 不必每次对全书的页判断类型。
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
// 类型对应的图标名：音频 music、视频 film、图片 photo；各处的类型图标都取它。
export const kindIcon = (kind: PageKind | string): 'music' | 'film' | 'photo' =>
  kind === 'audio' ? 'music' : kind === 'video' ? 'film' : 'photo';
// 目录路径逐段自然比较（'' 为根）：父目录在其子目录之前。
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
// 「文件名」排序实际按完整路径：先比较所在目录（dir(page)，见 sources.ts dirOf），同一目录内比较文件名；
// 单文件夹书的目录都相同，即按文件名；合并作品即先按卷、再按文件名；目录完全相同的两卷按 key 分开，不交错；
// 同名散图最后按页名（加入先后的序号）定次序。所有书共用这一个比较。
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
// 长名称：作品名末尾省略，clipEnd 按字符截短（用于通知等无法悬停查看全名的纯文本）；
// 文件名中间省略、保留开头和结尾（结尾常带集数、序号和扩展名）：splitTail 拆成可省略的开头和保留的结尾（扩展名连同其前 keep 个字符），
// 界面把两段并排，开头按宽度省略（见 style.css .mid-name）。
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
// 全屏缩略图网格的格子比例（高 / 宽）：本书已知尺寸的页面比例的中位数，限制在 0.7 ~ 1.6，一页都不知道时为 1.4。
// 缩略图栏里的视频、音频也按它（offsets 的 nav），与全屏缩略图的格子同样大小。
export function cellRatio(pages: PageSize[]): number {
  const r = pages
    .filter((p) => p.w && p.h)
    .map((p) => (p.h ?? 0) / (p.w ?? 1))
    .sort((x, y) => x - y);
  return Math.min(1.6, Math.max(0.7, r.length ? r[r.length >> 1] : 1.4));
}
// 去掉扩展名（与 splitTail 认的扩展名一致；以点开头的 .hidden 不算）：文件栏、音频卡片的标题不带扩展名；配对用的主文件名（stemOf）也取它。
export const stem = (name: string): string => name.replace(/(?<=.)\.[^./\s]{1,8}$/, '');
// 只为可见项创建元素；累计高度同时用于虚拟窗口、长图内跳转和续读。
// 媒体页：视频的宽度规则与图片相同、高度按帧比例（尺寸未知时按 16:9），高于 cap（阅读视窗高度）时等比缩小到正好一屏；
// 音频在正文里是固定高度的卡片（AUDIO_H：上下各 24px 的空白、文件名、4 行字幕区、控件，样式在 media/shell.css）。
// nav：缩略图栏的排版（宽度一律铺满），视频、音频是与全屏缩略图格子同样比例的小块（cellRatio；nav 为数字时即用它作比例）。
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
// 媒体时间（秒）显示为 m:ss 或 h:mm:ss。
export function clock(s: number): string {
  s = Math.max(0, Math.floor(Number.isFinite(s) ? s : 0));
  const h = Math.floor(s / 3600),
    m = Math.floor(s / 60) % 60,
    x = String(s % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + x : m + ':' + x;
}
// 长按快进 / 快退的步长（秒）：按住第 1 秒内 2 秒，第 2 秒内 5 秒，第 3 秒内 10 秒，之后 30 秒封顶。ms 为已按住的毫秒数。
export const seekStep = (ms: number): number => (ms < 1000 ? 2 : ms < 2000 ? 5 : ms < 3000 ? 10 : 30);
// 音量每次调 5%，夹在 0–1 之间，避免浮点误差累积。
export const nudge = (v: number, d: number): number =>
  Math.round(Math.min(1, Math.max(0, (Number.isFinite(v) ? v : 1) + d * 0.05)) * 100) / 100;
// 视频在正文里的显示宽度（封顶后等比缩小，居中）：与 offsets 同一规则。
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
