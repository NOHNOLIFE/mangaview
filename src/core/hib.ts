// 书籍小存档（.hib）：不压缩 zip 容器（book.json + thumbs/ 按摘要去重），不碰 DOM、不读盘。
import type {
  Book,
  BookId,
  Bookmark,
  CustomCover,
  EpochMs,
  MediaPosEntry,
  Page,
  PageName,
  ReadingAnchor,
  SchemaVersion,
  Seconds,
  SortMode,
  SubPickEntry,
} from '../types/model.ts';
import type { OpenPack, PackEntry, PackReader } from '../types/pack.ts';
import { digestHead, HEAD_BYTES } from './match.ts';
import { pageKind, pageList } from './model.ts';
import { origin } from './virtual.ts';

export const HIB_EXT = '.hib';
export const HIB_NAME = 'hibako.hib';
export const HIB_FORMAT = 1;
export const HIB_BOOK = 'book.json';
export const HIB_THUMBS = 'thumbs/';
const SCHEMA: SchemaVersion = 1;

export const hibBeside = (packName: string): string => packName + HIB_EXT;
export const isHib = (name: string): boolean => name.toLowerCase().endsWith(HIB_EXT);

export type HibPath = string;
/** .pbf 不导出，故不带 pbfName / from；f 与 t 互斥且必有其一。 */
export interface HibBookmark {
  id: string;
  file: HibPath;
  f?: number;
  t?: Seconds;
  name?: string;
  named?: true;
  created: EpochMs;
  updatedAt?: EpochMs;
}
export interface HibMediaPos {
  file: HibPath;
  t: Seconds;
}
export interface HibSubPick {
  file: HibPath;
  f: string;
}
export interface HibRange {
  file: HibPath;
  a?: Seconds;
  b?: Seconds;
}
/** 不依赖书签的自定义封面仅在容器内携带 thumbs.custom 时写出。 */
export interface HibCover {
  file?: HibPath;
  bm?: string;
  r: number;
  at: EpochMs;
}
export interface HibImage {
  img: string;
  w: number;
  h: number;
}
export interface HibCoverImage extends HibImage {
  pic?: HibPath;
  src?: string;
}
export interface HibThumbs {
  cover?: HibCoverImage;
  custom?: HibImage;
  bm?: Record<string, HibImage>;
  vt?: Record<HibPath, HibImage>;
}
export interface HibPos {
  file: HibPath;
  f: number;
}
export interface HibBook {
  title?: string | null;
  name?: string;
  rating?: number;
  tags?: string[];
  sort?: SortMode | null;
  bookmarks?: HibBookmark[];
  mediaPos?: HibMediaPos[];
  subPick?: HibSubPick[];
  pages?: HibRange[];
  customCover?: HibCover;
}
/** newer 仅在 parseHib 遇到高于本版本的 format / schemaVersion 时标记，不写进文件。 */
export interface HibFile {
  app: 'HiBako';
  kind: 'book';
  format: number;
  schemaVersion?: number;
  saved?: EpochMs;
  version?: string;
  id?: BookId;
  updatedAt?: EpochMs;
  book: HibBook;
  pos?: HibPos;
  pack?: string;
  thumbs?: HibThumbs;
  newer?: true;
}

export interface BuildHibOptions {
  pathOf(page: PageName): HibPath | null;
  pos?: ReadingAnchor | null;
  version: string;
  now: EpochMs;
  pack?: string;
  subOf?(page: PageName, sub: string): string | null;
  thumbs?: HibThumbs;
  /** 导出时无损剪切的页切点（秒），该页的范围、书签与播放位置均减去此切点。 */
  cutOf?(page: PageName): Seconds | null | undefined;
}

/** 仅保留落在虚拟页时间范围 [a, b] 内的时间点，并按切点平移。 */
export function hibTime(page: Page | undefined, cut: Seconds | null | undefined, t: Seconds): Seconds | null {
  if (page && ((page.a != null && t < page.a) || (page.b != null && t > page.b))) return null;
  return cut ? Math.max(0, minus(t, cut)) : t;
}
// 四舍五入到毫秒，消除浮点减法尾差
const minus = (t: Seconds, cut: Seconds): Seconds => Math.round((t - cut) * 1000) / 1000;

export function buildHib(book: Book, opts: BuildHibOptions): HibFile {
  const { pathOf } = opts,
    subOf = opts.subOf ?? ((_: PageName, sub: string) => sub);
  // 虚拟书里带时间范围的页：按页名找回范围，书签与播放位置只留范围内的；剪了的再减去切点。
  const ranged = new Map<PageName, Page>();
  for (const p of pageList(book)) if (p.ref && (p.a != null || p.b != null)) ranged.set(p.name, p);
  const timeOf = (page: PageName, t: Seconds): Seconds | null => hibTime(ranged.get(page), opts.cutOf?.(page), t);
  const bookmarks: HibBookmark[] = [];
  for (const m of book.bookmarks) {
    const file = pathOf(m.page);
    if (file == null) continue;
    const x: HibBookmark = { id: m.id, file, created: m.created };
    if (m.t != null && Number.isFinite(m.t)) {
      const t = timeOf(m.page, m.t);
      if (t == null) continue;
      x.t = t;
    } else if (m.f != null) x.f = m.f;
    else continue;
    if (m.name != null) x.name = m.name;
    if (m.named) x.named = true;
    if (m.updatedAt != null) x.updatedAt = m.updatedAt;
    bookmarks.push(x);
  }
  const mediaPos: HibMediaPos[] = [];
  for (const e of book.mediaPos) {
    const file = pathOf(e.page),
      t = file == null ? null : timeOf(e.page, e.t);
    if (file != null && t != null) mediaPos.push({ file, t });
  }
  const subPick: HibSubPick[] = [];
  for (const e of book.subPick) {
    const file = pathOf(e.page),
      f = file == null ? null : subOf(e.page, e.f);
    if (file != null && f != null) subPick.push({ file, f });
  }
  const pages: HibRange[] = [];
  for (const p of pageList(book)) {
    if (p.a == null && p.b == null) continue;
    const file = pathOf(p.name);
    if (file == null) continue;
    // 剪了的页：范围随切点平移（a 落在切点上即从头开始，不再记 a）。
    const cut = opts.cutOf?.(p.name),
      at = (t: Seconds): Seconds => (cut ? minus(t, cut) : t),
      a = p.a != null && at(p.a) > 0 ? at(p.a) : undefined,
      b = p.b != null ? at(p.b) : undefined;
    if (a != null || b != null) pages.push({ file, ...(a != null && { a }), ...(b != null && { b }) });
  }
  const hb: HibBook = { title: book.title };
  if (book.name != null) hb.name = book.name;
  if (book.rating != null) hb.rating = book.rating;
  Object.assign(hb, { tags: [...book.tags], sort: book.sort, bookmarks, mediaPos, subPick, pages });
  const cc = book.customCover,
    mark =
      cc?.bm != null && bookmarks.some((m) => m.id === cc.bm) ? book.bookmarks.find((m) => m.id === cc.bm) : undefined, // 书签被范围筛掉时不靠它
    ccFile = mark ? pathOf(mark.page) : null;
  if (cc && mark && ccFile != null) hb.customCover = { file: ccFile, bm: mark.id, r: cc.r, at: cc.at };
  else if (cc && opts.thumbs?.custom) hb.customCover = { r: cc.r, at: cc.at }; // 图在容器里：不靠书签也能带出
  const out: HibFile = {
    app: 'HiBako',
    kind: 'book',
    format: HIB_FORMAT,
    schemaVersion: book.schemaVersion ?? SCHEMA,
    saved: opts.now,
    version: opts.version,
    id: book.id,
    ...(book.updatedAt != null && { updatedAt: book.updatedAt }),
    book: hb,
  };
  const posFile = opts.pos ? pathOf(opts.pos.name) : null;
  if (opts.pos && posFile != null) out.pos = { file: posFile, f: opts.pos.f };
  if (opts.pack) out.pack = opts.pack;
  if (opts.thumbs && Object.keys(opts.thumbs).length) out.thumbs = opts.thumbs;
  return out;
}

/** 虚拟书整文件引用的视频共用原页键，带时间范围的用虚拟书自己的键。 */
export function vtKey(book: Book, page: Page): string {
  const o = page.ref && !Number.isFinite(page.a) && origin(page);
  return o ? o.book.id + ':vt:' + o.page.name : book.id + ':vt:' + page.name;
}
export interface KeepRef {
  key: string;
  kind: 'cover' | 'custom' | 'bm' | 'vt';
  ref?: string;
}
export function keepsOf(book: Book, pathOf: (page: PageName) => HibPath | null): KeepRef[] {
  const out: KeepRef[] = [{ key: book.id + ':cover', kind: 'cover' }];
  if (book.customCover) out.push({ key: book.id + ':custom', kind: 'custom' });
  for (const m of book.bookmarks)
    if (pathOf(m.page) != null) out.push({ key: book.id + ':bm:' + m.id, kind: 'bm', ref: m.id });
  for (const p of pageList(book)) {
    const file = pageKind(p) === 'video' ? pathOf(p.name) : null;
    if (file != null) out.push({ key: vtKey(book, p), kind: 'vt', ref: file });
  }
  return out;
}
const EXT: Record<string, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/avif': 'avif',
};
export async function thumbPath(blob: Blob): Promise<string> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  let hex = '';
  for (const b of sum.subarray(0, 16)) hex += b.toString(16).padStart(2, '0');
  return HIB_THUMBS + hex + '.' + (EXT[blob.type] ?? 'webp');
}
const mimeOf = (path: string): string =>
  Object.keys(EXT).find((t) => path.toLowerCase().endsWith('.' + EXT[t])) ?? 'image/webp';
export function noteThumb(
  into: HibThumbs,
  ref: KeepRef,
  img: HibImage,
  book: Book,
  pathOf: (page: PageName) => HibPath | null,
): void {
  if (ref.kind === 'cover') {
    const pic = book.fp?.pic != null ? pathOf(book.fp.pic) : null;
    into.cover = { ...img, ...(pic != null && { pic }), ...(pic != null && book.fp?.src && { src: book.fp.src }) };
  } else if (ref.kind === 'custom') into.custom = img;
  else (into[ref.kind] ??= {})[ref.ref!] = img;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === 'string';
const SORTS: ReadonlySet<unknown> = new Set<SortMode>(['nameAsc', 'nameDesc', 'timeAsc', 'timeDesc', 'shuffle']);
// 数组字段：不是数组整项跳过（undefined）；是数组时逐条经 one 校验，坏的条目跳过。
function list<T>(v: unknown, one: (x: Obj) => T | null): T[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: T[] = [];
  for (const x of v) {
    const r = isObj(x) ? one(x) : null;
    if (r) out.push(r);
  }
  return out;
}
function bookmarkOf(x: Obj): HibBookmark | null {
  if (!str(x.id) || !x.id || !str(x.file) || !num(x.created)) return null;
  const media = num(x.t);
  if (media === num(x.f)) return null; // f 与 t 有且只有一个
  if (media && !str(x.name)) return null; // 媒体书签必有名称
  const m: HibBookmark = { id: x.id, file: x.file, created: x.created };
  if (media) m.t = x.t as number;
  else m.f = x.f as number;
  if (str(x.name)) m.name = x.name;
  if (x.named === true) m.named = true;
  if (num(x.updatedAt)) m.updatedAt = x.updatedAt;
  return m;
}
function rangeOf(x: Obj): HibRange | null {
  if (!str(x.file)) return null;
  const a = num(x.a) && x.a > 0 ? x.a : undefined,
    b = num(x.b) && x.b > (a ?? 0) ? x.b : undefined;
  if (a == null && b == null) return null;
  return { file: x.file, ...(a != null && { a }), ...(b != null && { b }) };
}
function bookOf(v: unknown): HibBook {
  if (!isObj(v)) return {};
  const b: HibBook = {};
  if (v.title === null || str(v.title)) b.title = v.title;
  if (str(v.name) && v.name) b.name = v.name;
  if (num(v.rating) && v.rating >= 1 && v.rating <= 10) b.rating = v.rating;
  if (Array.isArray(v.tags)) b.tags = v.tags.filter((t): t is string => str(t) && !!t);
  if (v.sort === null || SORTS.has(v.sort)) b.sort = v.sort as SortMode | null;
  const bookmarks = list(v.bookmarks, bookmarkOf),
    mediaPos = list(v.mediaPos, (x) => (str(x.file) && num(x.t) && x.t >= 0 ? { file: x.file, t: x.t } : null)),
    subPick = list(v.subPick, (x) => (str(x.file) && str(x.f) ? { file: x.file, f: x.f } : null)),
    pages = list(v.pages, rangeOf);
  if (bookmarks) b.bookmarks = bookmarks;
  if (mediaPos) b.mediaPos = mediaPos;
  if (subPick) b.subPick = subPick;
  if (pages) b.pages = pages;
  const c = v.customCover;
  if (isObj(c) && num(c.r) && c.r > 0 && num(c.at)) {
    if (str(c.file) && str(c.bm)) b.customCover = { file: c.file, bm: c.bm, r: c.r, at: c.at };
    else if (c.file === undefined && c.bm === undefined) b.customCover = { r: c.r, at: c.at };
  }
  return b;
}
function imageOf(v: unknown): HibImage | null {
  if (!isObj(v) || !str(v.img) || !v.img.startsWith(HIB_THUMBS) || !num(v.w) || !num(v.h) || v.w <= 0 || v.h <= 0)
    return null;
  return { img: v.img, w: v.w, h: v.h };
}
function imagesOf(v: unknown): Record<string, HibImage> | undefined {
  if (!isObj(v)) return undefined;
  const out: Record<string, HibImage> = {};
  for (const [k, x] of Object.entries(v)) {
    const img = imageOf(x);
    if (k && img) out[k] = img;
  }
  return Object.keys(out).length ? out : undefined;
}
function thumbsOf(v: unknown): HibThumbs | undefined {
  if (!isObj(v)) return undefined;
  const t: HibThumbs = {},
    cover = imageOf(v.cover),
    custom = imageOf(v.custom),
    bm = imagesOf(v.bm),
    vt = imagesOf(v.vt);
  if (cover) {
    const c = v.cover as Obj;
    t.cover = { ...cover, ...(str(c.pic) && { pic: c.pic }), ...(str(c.pic) && str(c.src) && { src: c.src }) };
  }
  if (custom) t.custom = custom;
  if (bm) t.bm = bm;
  if (vt) t.vt = vt;
  return Object.keys(t).length ? t : undefined;
}

export function parseHib(text: string): HibFile | null {
  let v: unknown;
  try {
    v = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); // 忽略 UTF-8 BOM
  } catch {
    return null;
  }
  if (!isObj(v) || v.app !== 'HiBako' || v.kind !== 'book' || !Number.isInteger(v.format) || (v.format as number) < 1)
    return null;
  const out: HibFile = { app: 'HiBako', kind: 'book', format: v.format as number, book: bookOf(v.book) };
  if (Number.isInteger(v.schemaVersion) && (v.schemaVersion as number) >= 1)
    out.schemaVersion = v.schemaVersion as number;
  if (num(v.saved)) out.saved = v.saved;
  if (str(v.version)) out.version = v.version;
  if (str(v.id) && v.id) out.id = v.id;
  if (num(v.updatedAt)) out.updatedAt = v.updatedAt;
  const p = v.pos;
  if (isObj(p) && str(p.file) && num(p.f)) out.pos = { file: p.file, f: p.f };
  if (str(v.pack) && v.pack) out.pack = v.pack;
  const thumbs = thumbsOf(v.thumbs);
  if (thumbs) out.thumbs = thumbs;
  if (out.format > HIB_FORMAT || (out.schemaVersion ?? SCHEMA) > SCHEMA) out.newer = true;
  return out;
}

export interface HibPatch {
  title?: string;
  name?: string;
  rating?: number;
  tags?: string[];
  sort?: SortMode | null;
  bookmarks?: Bookmark[];
  mediaPos?: MediaPosEntry[];
  subPick?: SubPickEntry[];
  ranges?: Array<{ page: PageName; a?: Seconds; b?: Seconds }>;
  customCover?: CustomCover;
}
export interface HibRead {
  patch: HibPatch;
  pos: ReadingAnchor | null;
}

export function readHib(hib: HibFile, opts: { pageOf(file: HibPath): PageName | null }): HibRead {
  const { pageOf } = opts,
    b = hib.book,
    patch: HibPatch = {};
  if (str(b.title)) patch.title = b.title;
  if (b.name != null) patch.name = b.name;
  if (b.rating != null) patch.rating = b.rating;
  if (b.tags) patch.tags = [...b.tags];
  if (b.sort !== undefined) patch.sort = b.sort;
  if (b.bookmarks) {
    const out: Bookmark[] = [];
    for (const m of b.bookmarks) {
      const page = pageOf(m.file);
      if (page == null) continue;
      const base = { id: m.id, page, created: m.created, ...(m.updatedAt != null && { updatedAt: m.updatedAt }) },
        named = m.named ? { named: true as const } : {};
      if (m.t != null) out.push({ ...base, t: m.t, name: m.name ?? '', ...named });
      else if (m.f != null) out.push({ ...base, f: m.f, ...(m.name != null && { name: m.name }), ...named });
    }
    patch.bookmarks = out;
  }
  if (b.mediaPos) {
    const out: MediaPosEntry[] = [];
    for (const e of b.mediaPos) {
      const page = pageOf(e.file);
      if (page != null) out.push({ page, t: e.t });
    }
    patch.mediaPos = out;
  }
  if (b.subPick) {
    const out: SubPickEntry[] = [];
    for (const e of b.subPick) {
      const page = pageOf(e.file);
      if (page != null) out.push({ page, f: e.f });
    }
    patch.subPick = out;
  }
  if (b.pages) {
    const out: NonNullable<HibPatch['ranges']> = [];
    for (const r of b.pages) {
      const page = pageOf(r.file);
      if (page != null) out.push({ page, ...(r.a != null && { a: r.a }), ...(r.b != null && { b: r.b }) });
    }
    patch.ranges = out;
  }
  const cc = b.customCover;
  if (cc?.bm != null && patch.bookmarks?.some((m) => m.id === cc.bm))
    patch.customCover = { bm: cc.bm, r: cc.r, at: cc.at };
  else if (cc && cc.bm == null && hib.thumbs?.custom) patch.customCover = { bm: null, r: cc.r, at: cc.at };
  const posPage = hib.pos ? pageOf(hib.pos.file) : null;
  return { patch, pos: hib.pos && posPage != null ? { name: posPage, f: hib.pos.f } : null };
}

/** 相同或任一方缺时间戳时均取存档。 */
export function hibWins(
  libraryUpdatedAt: EpochMs | null | undefined,
  hibUpdatedAt: EpochMs | null | undefined,
): boolean {
  return !(num(libraryUpdatedAt) && num(hibUpdatedAt) && libraryUpdatedAt > hibUpdatedAt);
}

/** 防止超大非存档读爆内存。 */
const HIB_MAX = 16 * 1024 * 1024;
export interface HibBox {
  hib: HibFile;
  image(path: string): Promise<Blob | null>;
}
const entryBlob = async (r: PackReader, e: PackEntry): Promise<Blob> => {
  const s = await r.open(e);
  return s.blob ?? new Blob([new Uint8Array(await s.read(0, s.size))]);
};
export async function openHib(open: OpenPack, file: Blob): Promise<HibBox | null> {
  try {
    const r = await open([file]),
      at = new Map(r.index.entries.filter((e) => !e.encrypted && !e.unsupported).map((e) => [e.path, e])),
      book = at.get(HIB_BOOK);
    if (!book || book.size > HIB_MAX) return null;
    const hib = parseHib(await (await entryBlob(r, book)).text());
    if (!hib) return null;
    return {
      hib,
      async image(path) {
        const e = path.startsWith(HIB_THUMBS) ? at.get(path) : undefined;
        if (!e) return null;
        try {
          const b = await entryBlob(r, e);
          return b.slice(0, b.size, mimeOf(path));
        } catch {
          return null;
        }
      },
    };
  } catch {
    return null;
  }
}

export async function identityOf(head: Uint8Array, size: number): Promise<string> {
  return digestHead(head.slice(0, HEAD_BYTES).buffer, size);
}
