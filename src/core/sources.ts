import type { Book, BookBase, FolderPage, LooseBook, Page, Source } from '../types/model.ts';
import type { FsDriver } from '../types/provider.ts';
import { fileOf, compareDirs } from './model.ts';
import { timed, isStuck, errName, fsOf } from './handles.ts';
import { live } from './live.ts';
import { isVirtual, origin } from './virtual.ts';

export const allPages = (book: Pick<BookBase, 'pages' | 'parked'>): Page[] =>
  book.parked?.length ? book.pages.concat(book.parked) : book.pages;
export const keyOf = (page: Page): string => page.src ?? '';
export const sourceOf = (book: { sources?: Source[] }, page: Page): Source | undefined =>
  book.sources?.find((s) => s.key === keyOf(page));
export const isMerged = (book: { sources?: Source[] }): boolean => !!book.sources?.some((s) => s.key);
export const makePage = (key: string, name: string): FolderPage =>
  key ? { name: key + '/' + name, src: key } : { name };
export const isLoose = (book: Book): book is LooseBook => !isVirtual(book) && !book.sources?.length;
export const dirOf = (book: { sources?: Source[] }): ((p: Page) => string) => {
  const m = new Map<string, string>((book.sources ?? []).map((s): [string, string] => [s.key, s.path ?? s.key]));
  return (p) => (p.src != null ? (m.get(p.src) ?? p.src) : 'path' in p ? (p.path ?? '') : '');
};

export async function source(book: Book, page: Page, io?: FsDriver): Promise<File> {
  if (page.ref) {
    const o = origin(page);
    if (!o) throw new DOMException('', 'NotFoundError');
    return source(o.book, o.page, io);
  }
  const file = live.get(page);
  if (file) return file;
  const dir = sourceOf(book, page)?.dir;
  const handle = page.handle || (dir && (await timed(dir, () => fsOf(io).child(dir, fileOf(page)))));
  if (!handle) throw new DOMException('', 'NotFoundError');
  return timed(dir ?? handle, () => fsOf(io).getFile(handle)); // 按目录记超时卡住，避免同文件夹下其余页逐张等待
}
// 串行读取，避免机械硬盘被大量并发请求占满
export async function readMissingTimes(book: Book, active: () => boolean, io?: FsDriver): Promise<void> {
  for (const page of book.pages) {
    if (!active()) return;
    if (Number.isFinite(page.lastModified)) continue;
    try {
      const { lastModified } = await source(book, page, io);
      if (!active()) return;
      page.lastModified = lastModified;
    } catch (e) {
      const name = errName(e);
      if ((sourceOf(book, page)?.dir && name === 'NotAllowedError') || name === 'TimeoutError') break;
      if (!['NotAllowedError', 'NotFoundError', 'NotReadableError', 'SecurityError'].includes(name ?? '')) throw e;
    }
  }
}
export interface MergeGroup {
  path?: string;
  title?: string | null;
}
export function mergeKeys<G extends MergeGroup>(groups: Iterable<G>): Array<{ group: G; key: string }> {
  const list = [...groups].sort((a, b) => compareDirs(a.path ?? '', b.path ?? ''));
  const one = new Set(list.map((g) => (g.path ?? '').split('/')[0])).size === 1,
    seen = new Set<string>();
  return list.map((g) => {
    const parts = (g.path ?? g.title ?? '').split('/');
    const key = (one ? parts.slice(1).join('/') : parts.join('/')) || g.title || 'images';
    let k = key;
    for (let n = 2; seen.has(k); n++) k = key + ' (' + n + ')';
    seen.add(k);
    return { group: g, key: k };
  });
}
export const down = (book: Pick<BookBase, 'pages' | 'parked'>, s: Source): boolean =>
  !!s.missing ||
  isStuck(s.dir) ||
  (!s.dir && !s.file?.length && !allPages(book).some((p) => keyOf(p) === s.key && (p.handle || live.has(p))));
export function settle(book: BookBase): boolean {
  const gone = new Set(book.sources.filter((s) => down(book, s)).map((s) => s.key));
  const partial = gone.size > 0 && gone.size < book.sources.length,
    all = allPages(book),
    n = book.pages.length;
  const out = partial ? all.filter((p) => gone.has(keyOf(p))) : [];
  book.pages = out.length ? all.filter((p) => !gone.has(keyOf(p))) : all;
  if (out.length) book.parked = out;
  else delete book.parked;
  return book.pages.length !== n;
}
export const isLive = (book: Pick<BookBase, 'pages'>): boolean => book.pages.some((p) => live.has(p));
