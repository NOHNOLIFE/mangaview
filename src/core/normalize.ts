// 建书与入库归一化；更高 schemaVersion 的记录保留原样不降级。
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
export const SCHEMA_VERSION: SchemaVersion = 1;
export type RawBook = Record<string, unknown>;
export const schemaOf = (rec: { schemaVersion?: unknown } | null | undefined): number => {
  const v = rec?.schemaVersion;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 1;
};
/** 高版本记录本程序读不全，禁止改写或降级。 */
export const isNewerSchema = (rec: { schemaVersion?: unknown } | null | undefined): boolean =>
  schemaOf(rec) > SCHEMA_VERSION;
const STEPS: Array<(b: RawBook) => void> = [];
export function upgrade(b: RawBook): RawBook {
  for (let v = schemaOf(b); v < SCHEMA_VERSION; v++) {
    STEPS[v - 1]?.(b);
    b.schemaVersion = v + 1;
  }
  b.schemaVersion = schemaOf(b); // 缺省按 1，更高版本保持原值
  return b;
}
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
  } as Book; // 文件夹书 title、虚拟书 virtual 等由调用方经 fields 给出
}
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
const LISTS = ['tags', 'bookmarks', 'pages', 'mediaPos', 'subPick', 'sources'];
const isStr = (x: unknown): x is string => typeof x === 'string' && !!x;
const isRec = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isNum = (x: unknown): x is number => typeof x === 'number';
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
// 经下方逐项防御后将不可信 RawBook 收拢为 Book（书种由 virtual 与 sources 决定，无法由 Record 直接收窄）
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
  const b = upgrade(raw as RawBook);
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
