// 书目记录：新建（newBook、folderSource：建书记录只在这里）与读入存储时的归一化（normalize：类型防御 + 数据结构版本的转换入口 upgrade）。
// 数据结构版本 schemaVersion（2.3.0 起，冻结字段表见开发文档）：记录与备份各带一个，缺省按 1；转换链在 upgrade，现在只有 1 版所以是空链。
// 高于本程序支持的版本：备份拒绝导入（core/backup.ts）；存储里读到的记录原样保留、不降级（normalize 不改它的 schemaVersion，保存时 books.ts 也不会往下写）。
// 虚拟书（virtual）读入时只留可用的引用页、顺序固定为手动（normalizeVirtual）。
import type {
  Book,
  BookBase,
  DirRef,
  FileRef,
  SchemaVersion,
  Source,
  SourceLocator,
  VirtualBook,
} from '../types/model.ts';
import { orderOf, sortedPages } from './model.ts';
import { dirOf } from './sources.ts';
import { MANUAL, fullOf } from './virtual.ts';
/** 本程序写入、能完整读懂的数据结构版本。 */
export const SCHEMA_VERSION: SchemaVersion = 1;
/** 读入时的原始记录：来自存储或备份文件，字段类型不可信，normalize 之后才是 Book。 */
export type RawBook = Record<string, unknown>;
/** 记录带的数据结构版本：缺省或不是正整数按 1。 */
export const schemaOf = (rec: { schemaVersion?: unknown } | null | undefined): number => {
  const v = rec?.schemaVersion;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 1;
};
/** 记录是不是更高版本程序写的（本程序读不全：不改写、不降级）。 */
export const isNewerSchema = (rec: { schemaVersion?: unknown } | null | undefined): boolean =>
  schemaOf(rec) > SCHEMA_VERSION;
// 转换链：STEPS[n - 1] 把版本 n 的记录就地改成版本 n + 1 的形状。2.3.0 只有版本 1，链为空；以后升版在这里追加，并同步 SchemaVersion 与 SCHEMA_VERSION。
const STEPS: Array<(b: RawBook) => void> = [];
export function upgrade(b: RawBook): RawBook {
  for (let v = schemaOf(b); v < SCHEMA_VERSION; v++) {
    STEPS[v - 1]?.(b);
    b.schemaVersion = v + 1;
  }
  b.schemaVersion = schemaOf(b); // 缺省（2.2.24 及以前的记录）按 1；更高的版本保持原值
  return b;
}
// 新建一本书的记录，fields 覆盖默认值。place 区分书架 / 书库；tags、bookmarks 随书目保存，导出时一并带走；
// added 是添加时间；sort（本书的排序设置）为 null 表示页序跟随默认排序（页表实际的排序记在 ordered）；mediaPos、subPick 是按页记的播放位置与字幕选择（media/）。
// 不放进 books（调用方 books.set 后 persist）。
export function newBook(fields: Partial<VirtualBook> & { virtual: true }): VirtualBook;
export function newBook(fields?: Partial<Book>): Book;
export function newBook(fields: Partial<Book> = {}): Book {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: crypto.randomUUID(),
    added: Date.now(),
    place: 'shelf',
    sort: null,
    tags: [],
    bookmarks: [],
    mediaPos: [],
    subPick: [],
    sources: [],
    pages: [],
    ...fields,
  } as Book; // 文件夹书的 title、虚拟书的 virtual 等由调用方经 fields 给出
}
// 导入的一组文件（sources.ts 的 scan / handleGroups 等产出的 group）对应的源：key 为卷的 key（单文件夹的书用 ''）。
// 压缩包里的组没有 dir：源只写 locator（包内目录前缀 + 包指纹）与 file（包文件句柄，按卷序），有加密条目的记 enc。
export interface SourceGroup {
  title?: string | null;
  path?: string;
  dir?: DirRef;
  locator?: SourceLocator;
  file?: FileRef[];
  encrypted?: true;
}
export const folderSource = (group: SourceGroup, key = ''): Source => ({
  key,
  title: group.title ?? null,
  ...(group.path && { path: group.path }),
  ...(group.dir && { dir: group.dir }),
  ...(group.locator && { locator: { ...group.locator } }),
  ...(group.file?.length && { file: [...group.file] }),
  ...(group.encrypted && { enc: true as const }),
});
// 源上压缩包的字段（类型不对的去掉）：locator 要有 provider 与 uri（fingerprint 可省）；file 是包文件句柄的数组（每项有 kind 'file' 与 name）；
// enc 只能是 true；pass 是非空字符串；parent（包所在文件夹的句柄）要有 kind 'directory' 与 name。
const isFileRef = (x: unknown): boolean => isRec(x) && x.kind === 'file' && isStr(x.name);
function sourceFields(s: Record<string, unknown>): void {
  const l = s.locator;
  if (
    l != null &&
    !(isRec(l) && isStr(l.provider) && typeof l.uri === 'string' && (l.fingerprint == null || isStr(l.fingerprint)))
  )
    delete s.locator;
  if (s.file != null && !(Array.isArray(s.file) && s.file.length && s.file.every(isFileRef))) delete s.file;
  if (s.enc !== true) delete s.enc;
  if (!isStr(s.pass)) delete s.pass;
  if (s.parent != null && !(isRec(s.parent) && s.parent.kind === 'directory' && isStr(s.parent.name))) delete s.parent;
}
// 读入存储中的记录时（启动、别的窗口新增的书、备份导入）：数组字段不是数组就置空，坏的源跳过，place 取不到认识的值就放书架；
// 找不到的标记只在本次会话有效，载入时清掉并把暂存的页放回原位，由启动时的检查重新判断。
// 虚拟书（virtual.ts）：没有源、页表只有手动顺序；页不是对象或引用（ref）不全的跳过，时间范围（a、b）不合理的去掉；暂存的页（失效的引用）按完整页序（order）放回。
const LISTS = ['tags', 'bookmarks', 'pages', 'mediaPos', 'subPick', 'sources'];
const isStr = (x: unknown): x is string => typeof x === 'string' && !!x;
const isRec = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isNum = (x: unknown): x is number => typeof x === 'number';
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
// 原始记录逐项防御之后当作 Book：这是 normalize 里字段类型从「不可信」变成「可信」的唯一一处转换
// （书的种类 Folder / Loose / Virtual 由 virtual 与 sources 决定，类型上无法从 Record 推出，只能用 unknown 中转）。
const trusted = (b: RawBook): Book => b as unknown as Book;
function normalizeVirtual(b: RawBook): Book {
  b.virtual = true;
  b.ordered = MANUAL;
  b.sort = null;
  b.sources = [];
  delete b.roots;
  delete b.hibSync; // 虚拟书不提供随书存档
  if (!Array.isArray(b.order)) delete b.order;
  const good = (p: unknown): p is Record<string, unknown> =>
    isRec(p) && isStr(p.name) && isStr(p.file) && isRec(p.ref) && isStr(p.ref.book) && isStr(p.ref.page);
  const pages = arr(b.pages).filter(good);
  b.pages = pages;
  const parked = b.parked ? arr(b.parked).filter(good) : null;
  if (parked) b.parked = parked;
  for (const p of parked ? pages.concat(parked) : pages) {
    if (!(isNum(p.a) && p.a >= 0 && Number.isFinite(p.a))) delete p.a;
    if (!(isNum(p.b) && p.b >= 0 && Number.isFinite(p.b)) || p.b <= (isNum(p.a) ? p.a : 0)) delete p.b;
  }
  if (parked?.length) {
    b.pages = fullOf(trusted(b) as VirtualBook);
    delete b.parked;
  }
  return trusted(b);
}
export function normalize(raw: object): Book {
  const b = upgrade(raw as RawBook); // 存储 / 备份里读出的记录（对象），字段类型不可信：以下逐项防御
  if (b.place !== 'library') b.place = 'shelf';
  for (const k of LISTS) if (!Array.isArray(b[k])) b[k] = [];
  if (b.parked != null && !Array.isArray(b.parked)) delete b.parked;
  const sources = arr(b.sources).filter((s): s is Record<string, unknown> => isRec(s) && typeof s.key === 'string');
  b.sources = sources;
  if (b.roots != null && !Array.isArray(b.roots)) delete b.roots;
  if (b.hibSync !== true) delete b.hibSync;
  for (const s of sources) {
    delete s.missing;
    sourceFields(s);
  }
  if (b.virtual) return normalizeVirtual(b);
  const book: BookBase = trusted(b);
  if (book.parked?.length) {
    book.pages = book.pages.concat(book.parked);
    delete book.parked;
    if (orderOf(book) !== 'shuffle') book.pages = sortedPages(book.pages, orderOf(book), dirOf(book));
  }
  return book as Book;
}
