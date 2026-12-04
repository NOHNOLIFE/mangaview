// 书籍小存档（.hib）：导出时随书写出、添加时读回的这本书的存档，纯逻辑（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §7.1–§7.2、§7.5、§12）。
// - 位置：导出为文件夹时在书的根写 hibako.hib（HIB_NAME）；导出为压缩包时写在包旁边，名为包文件名加 .hib（hibBeside）。内容是 UTF-8 JSON，靠 app / kind 识别。
// - 只放属于这本书、用户意图产生的数据（§7.2）；页一律以相对书根的路径（file，'/' 分隔）引用，不用内部页名：buildHib 经 pathOf 把页名换成路径，readHib 经 pageOf 换回。
// - 读入：parseHib 校验 app / kind / format，坏字段跳过、不抛；format 或 schemaVersion 高于本版本的只读其中认得的字段（标 newer）。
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
  PageName,
  ReadingAnchor,
  SchemaVersion,
  Seconds,
  SortMode,
  SubPickEntry,
} from '../types/model.ts';
import { digestHead, HEAD_BYTES } from './match.ts';
import { pageList } from './model.ts';

export const HIB_EXT = '.hib';
/** 文件夹根的存档名。 */
export const HIB_NAME = 'hibako.hib';
/** 存档的容器版本：高于它的只读（newer）。 */
export const HIB_FORMAT = 1;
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
/** 自定义封面：只有来自书签的能带出（file 为书签所在的文件，bm 为书签 id，读回后按书签重新截取）；直接取当前画面的不带。 */
export interface HibCover {
  file: HibPath;
  bm: string;
  r: number;
  at: EpochMs;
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
}

/** 由书目记录生成存档（只放 §7.2 列出的字段）。 */
export function buildHib(book: Book, opts: BuildHibOptions): HibFile {
  const { pathOf } = opts,
    subOf = opts.subOf ?? ((_: PageName, sub: string) => sub);
  const bookmarks: HibBookmark[] = [];
  for (const m of book.bookmarks) {
    const file = pathOf(m.page);
    if (file == null) continue;
    const x: HibBookmark = { id: m.id, file, created: m.created };
    if (m.t != null && Number.isFinite(m.t)) x.t = m.t;
    else if (m.f != null) x.f = m.f;
    else continue;
    if (m.name != null) x.name = m.name;
    if (m.named) x.named = true;
    if (m.updatedAt != null) x.updatedAt = m.updatedAt;
    bookmarks.push(x);
  }
  const mediaPos: HibMediaPos[] = [];
  for (const e of book.mediaPos) {
    const file = pathOf(e.page);
    if (file != null) mediaPos.push({ file, t: e.t });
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
    pages.push({ file, ...(p.a != null && { a: p.a }), ...(p.b != null && { b: p.b }) });
  }
  const hb: HibBook = { title: book.title };
  if (book.name != null) hb.name = book.name;
  if (book.rating != null) hb.rating = book.rating;
  Object.assign(hb, { tags: [...book.tags], sort: book.sort, bookmarks, mediaPos, subPick, pages });
  const cc = book.customCover,
    mark = cc?.bm != null ? book.bookmarks.find((m) => m.id === cc.bm) : undefined,
    ccFile = mark ? pathOf(mark.page) : null;
  if (cc && mark && ccFile != null) hb.customCover = { file: ccFile, bm: mark.id, r: cc.r, at: cc.at };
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
  return out;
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
  if (isObj(c) && str(c.file) && str(c.bm) && num(c.r) && c.r > 0 && num(c.at))
    b.customCover = { file: c.file, bm: c.bm, r: c.r, at: c.at };
  return b;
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
  if (cc && patch.bookmarks?.some((m) => m.id === cc.bm)) patch.customCover = { bm: cc.bm, r: cc.r, at: cc.at };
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

/** 写出的包的内容身份「摘要:大小」（与 pack/fingerprint.ts packFingerprint 的身份部分同一算法）：head 为包的开头（取前 HEAD_BYTES 字节），size 为包的大小。 */
export async function identityOf(head: Uint8Array, size: number): Promise<string> {
  return digestHead(head.slice(0, HEAD_BYTES).buffer, size);
}
