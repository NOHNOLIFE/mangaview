// 书籍小存档（.hib）：导出时随书写出、添加时读回的这本书的存档，纯逻辑（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §7.1–§7.2、§7.5、§12、§13）。
// - 位置：导出为文件夹时在书的根写 hibako.hib（HIB_NAME）；导出为压缩包时写在包旁边，名为包文件名加 .hib（作品.zip.hib，hibBeside）。
// - 容器：不压缩的 zip（写经 pack/zipwrite.ts，读经注入的 OpenPack 即 pack/zip.ts openZip，core 不 import pack/）：
//   book.json（HIB_BOOK，UTF-8 JSON，靠 app / kind 识别）+ thumbs/ 下这本书的记忆图（书签图、默认封面、自定义封面、视频的图，core/thumbkeys.ts），
//   图按内容摘要命名（同一张只放一份），book.json 的 thumbs 按书签 id / 相对路径引用（keepsOf 列出要放的键，openHib 读回）。不兼容旧的纯 JSON 存档。
// - 只放属于这本书、用户意图产生的数据（§7.2）；页一律以相对书根的路径（file，'/' 分隔）引用，不用内部页名：buildHib 经 pathOf 把页名换成路径，readHib 经 pageOf 换回。
//   虚拟书里带时间范围的页上的书签与播放位置只放范围内的；导出时无损剪切了的页（cutOf），范围、书签、播放位置的时间都减去切点（§5.1，hibTime）。
// - 读入：openHib 打开容器、parseHib 解析 book.json（校验 app / kind / format），坏字段跳过、不抛；format 或 schemaVersion 高于本版本的只读其中认得的字段（标 newer）。
// - 与库里同一本书（同 id）比较：hibWins，较新者胜，相同或无法比较取存档（§7.5）。
// - 包旁的存档记包的内容身份 pack（「摘要:大小」，同 core/match.ts packIdentity / samePack），包改名后按它配对（§12）；identityOf 由写出的包头部算出。
// 不碰 DOM、不读盘。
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
/** 文件夹根的存档名。 */
export const HIB_NAME = 'hibako.hib';
/** 存档的容器版本：高于它的只读（newer）。 */
export const HIB_FORMAT = 1;
/** 容器里的存档正文。 */
export const HIB_BOOK = 'book.json';
/** 容器里放记忆图的文件夹（路径前缀）。 */
export const HIB_THUMBS = 'thumbs/';
/** 本版本认得的书目数据结构版本（同 Book.schemaVersion）。 */
const SCHEMA: SchemaVersion = 1;

/** 包旁的存档名：完整包名加 .hib（作品.cbz → 作品.cbz.hib）。 */
export const hibBeside = (packName: string): string => packName + HIB_EXT;
/** 按扩展名看是不是存档（不分大小写）；内容是否真是 HiBako 的存档由 parseHib 判定。 */
export const isHib = (name: string): boolean => name.toLowerCase().endsWith(HIB_EXT);

// ---- 存档的形状（§7.2）---------------------------------------------------------------------------------
/** 相对书根的路径（'/' 分隔）。 */
export type HibPath = string;
/** 书签：页名换成 file，其余字段取自 Bookmark（.pbf 的跟踪字段 pbfName / from 不带：.pbf 不导出）。f 与 t 有且只有一个。 */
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
  /** 字幕文件名。 */
  f: string;
}
/** 带时间范围的页（只列有 a 或 b 的）。 */
export interface HibRange {
  file: HibPath;
  a?: Seconds;
  b?: Seconds;
}
/**
 * 自定义封面：来自书签的记 file（书签所在的文件）与 bm（书签 id），读回后没有图时按书签重新截取；
 * 直接取当前画面的（没有 bm）只在容器里带着它的图（thumbs.custom）时写出。
 */
export interface HibCover {
  file?: HibPath;
  bm?: string;
  r: number;
  at: EpochMs;
}
/** 容器里的一张记忆图：img 为容器内路径（thumbs/<摘要>.<扩展名>），w / h 为图的尺寸。 */
export interface HibImage {
  img: string;
  w: number;
  h: number;
}
/** 默认封面另记画面取自哪个文件（pic，同 book.fp.pic）与视频画面的来源（src，同 book.fp.src）：读回后不必重做。 */
export interface HibCoverImage extends HibImage {
  pic?: HibPath;
  src?: string;
}
/** book.json 里对记忆图的引用。 */
export interface HibThumbs {
  cover?: HibCoverImage;
  custom?: HibImage;
  /** 书签 id → 书签图。 */
  bm?: Record<string, HibImage>;
  /** 视频的相对路径 → 视频的图。 */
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
/**
 * 存档文件。buildHib 写出的各字段齐全；parseHib 读到的坏字段被跳过，所以除 app / kind / format / book 之外都可能缺。
 * newer 只出现在 parseHib 的结果上（format 或 schemaVersion 高于本版本），不写进文件。
 */
export interface HibFile {
  app: 'HiBako';
  kind: 'book';
  format: number;
  schemaVersion?: number;
  /** 写出时间。 */
  saved?: EpochMs;
  /** 写出时的应用版本。 */
  version?: string;
  /** 书的身份（同 Book.id，导出副本与原书相同）。 */
  id?: BookId;
  /** 同 Book.updatedAt（§7.5 比较新旧）。 */
  updatedAt?: EpochMs;
  book: HibBook;
  /** 阅读位置（mv2:pos:<id>）。 */
  pos?: HibPos;
  /** 仅包旁的存档：包的内容身份「摘要:大小」。 */
  pack?: string;
  /** 容器里的记忆图。 */
  thumbs?: HibThumbs;
  newer?: true;
}

// ---- 写出 -----------------------------------------------------------------------------------------------
export interface BuildHibOptions {
  /** 页名 → 导出后相对书根的路径；null 为没导出的页（找不到、parked 等），引用它的条目丢弃。 */
  pathOf(page: PageName): HibPath | null;
  /** 阅读位置（mv2:pos:<id>）；没有为 null。 */
  pos?: ReadingAnchor | null;
  /** 应用版本（__MV_VERSION__）。 */
  version: string;
  /** 写出时间。 */
  now: EpochMs;
  /** 仅包旁的存档：identityOf 的结果。 */
  pack?: string;
  /** 页配对的字幕导出后的文件名（虚拟书导出时字幕随页改名）；省略为原名，null 为没导出（字幕选择丢弃）。 */
  subOf?(page: PageName, sub: string): string | null;
  /** 随存档写进容器的记忆图（noteThumb 攒成）。 */
  thumbs?: HibThumbs;
  /**
   * 导出时无损剪切了的页（提案 §5.1）：页名 → 切点（秒，剪出的文件的 0 对应原文件的这一时刻）；没剪的为 null / undefined。
   * 剪了的页上，时间范围、书签与播放位置的时间都减去切点。
   */
  cutOf?(page: PageName): Seconds | null | undefined;
}

/**
 * 虚拟书里带时间范围的页上的时间换算（§5.1）：只保留落在范围 [a, b] 内的（书签、播放位置；范围外的返回 null），剪了的页再减去切点。
 * page 为 undefined（不是这类页）且没剪时原样返回。
 */
export function hibTime(page: Page | undefined, cut: Seconds | null | undefined, t: Seconds): Seconds | null {
  if (page && ((page.a != null && t < page.a) || (page.b != null && t > page.b))) return null;
  return cut ? Math.max(0, minus(t, cut)) : t;
}
// 减去切点，取到毫秒（不带浮点误差的尾巴）。
const minus = (t: Seconds, cut: Seconds): Seconds => Math.round((t - cut) * 1000) / 1000;

/** 由书目记录生成存档（只放 §7.2 列出的字段）。 */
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

// ---- 记忆图 ---------------------------------------------------------------------------------------------
/** 视频的图的键（同 reader/frames.ts 的 frameKey）：虚拟书里整个文件的视频用原页的键，带时间范围的用虚拟书自己的。 */
export function vtKey(book: Book, page: Page): string {
  const o = page.ref && !Number.isFinite(page.a) && origin(page);
  return o ? o.book.id + ':vt:' + o.page.name : book.id + ':vt:' + page.name;
}
/** 要放进存档的一张记忆图：key 为缩略图库里的键；kind 与 ref（书签 id 或相对路径）决定它在 HibThumbs 里的位置。 */
export interface KeepRef {
  key: string;
  kind: 'cover' | 'custom' | 'bm' | 'vt';
  ref?: string;
}
/** 一本书要放进存档的记忆图（库里有没有由调用方去取）：书签只取导出了的，视频只取导出了的视频页。 */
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
/** 图在容器里的路径：thumbs/<内容的 SHA-256 前 32 个十六进制字符>.<扩展名>（同一张图同一个名字）。 */
export async function thumbPath(blob: Blob): Promise<string> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  let hex = '';
  for (const b of sum.subarray(0, 16)) hex += b.toString(16).padStart(2, '0');
  return HIB_THUMBS + hex + '.' + (EXT[blob.type] ?? 'webp');
}
const mimeOf = (path: string): string =>
  Object.keys(EXT).find((t) => path.toLowerCase().endsWith('.' + EXT[t])) ?? 'image/webp';
/** 把一张取到的图记进 HibThumbs（默认封面的 pic 由书的 fp.pic 换成相对路径）。 */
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

// ---- 读入 -----------------------------------------------------------------------------------------------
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

/** 解析存档文本：不是 HiBako 的书籍存档（JSON 坏了、app / kind / format 不对）为 null；坏字段跳过、不抛。开头的 BOM 忽略。 */
export function parseHib(text: string): HibFile | null {
  let v: unknown;
  try {
    v = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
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

/** 读回到书目记录上的字段补丁（只含存档里有的字段）；ranges 为页上的 a / b（按页名，页上原有的 a / b 由它替换）。 */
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
  /** 阅读位置（写回 mv2:pos:<id>）；没有或对不上为 null。 */
  pos: ReadingAnchor | null;
}

/** 把存档换回书目记录的字段：pageOf(相对路径) → 新书里的页名，对不上（null）的条目丢弃。书签 id 保持存档里的。 */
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

/** §7.5：库里同一本书已有时是否整份采用存档：存档较新、相同或无法比较（任一方缺）时为 true，库里的较新为 false。 */
export function hibWins(
  libraryUpdatedAt: EpochMs | null | undefined,
  hibUpdatedAt: EpochMs | null | undefined,
): boolean {
  return !(num(libraryUpdatedAt) && num(hibUpdatedAt) && libraryUpdatedAt > hibUpdatedAt);
}

// ---- 容器 -----------------------------------------------------------------------------------------------
/** book.json 的大小上限：更大的不读（当作不是存档）。 */
const HIB_MAX = 16 * 1024 * 1024;
/** 打开的存档容器：book.json 已读出；记忆图用到时才读（image，thumbs/ 下的路径；没有或读不出为 null）。 */
export interface HibBox {
  hib: HibFile;
  image(path: string): Promise<Blob | null>;
}
const entryBlob = async (r: PackReader, e: PackEntry): Promise<Blob> => {
  const s = await r.open(e);
  return s.blob ?? new Blob([new Uint8Array(await s.read(0, s.size))]);
};
/** 打开一个 .hib：open 为注入的 zip 读取（pack/zip.ts openZip）。不是 zip、没有 book.json 或它不是 HiBako 的书籍存档为 null，不抛。 */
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

/** 写出的包的内容身份「摘要:大小」（与 pack/fingerprint.ts packFingerprint 的身份部分同一算法）：head 为包的开头（取前 HEAD_BYTES 字节），size 为包的大小。 */
export async function identityOf(head: Uint8Array, size: number): Promise<string> {
  return digestHead(head.slice(0, HEAD_BYTES).buffer, size);
}
