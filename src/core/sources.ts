// 书目与源的规则：页与源的对应、取文件（source）、源是否可用（down / settle）、合并作品的 key。
// 扫描与列目录见 scan.ts，.pbf 与字幕配对见 sidecars.ts，散图图集见 loose.ts，页表与文件夹对上见 rebind.ts，会话内的 File 见 live.ts，句柄限时见 handles.ts。
// 虚拟书（isVirtual）没有源：它的页经 page.ref 转到原页取文件（source），不算散图图集（isLoose）。
import type { Book, BookBase, FolderPage, LooseBook, Page, Source } from '../types/model.ts';
import type { FsDriver } from '../types/provider.ts';
import { fileOf, compareDirs } from './model.ts';
import { timed, isStuck, errName, fsOf } from './handles.ts';
import { live } from './live.ts';
import { isVirtual, origin } from './virtual.ts';

// 书目与源：book.sources=[{key,title,path,dir,fp?,missing?}]，每个源是一个直接包含内容（图片、视频或音频）的文件夹。
// 单文件夹书只有一个 key 为 '' 的源；合并作品（添加为单个作品）有多个源，key 为相对所选文件夹的路径，页名为“key/文件名”。
// 部分源暂时找不到时，它们的页移到 book.parked（不显示、记录保留），找回后再移回。
// 散图图集（全应用只有一本）没有源，文件句柄记在每页上；页另记 file（文件名）和 path（来自文件夹时的相对目录），允许同名图片共存（见 addLoose）。
// 虚拟书（virtual.ts）也没有源，它的页带 ref（原书与原页），取文件时转到原书的原页（source），不算散图图集。
export const allPages = (book: Pick<BookBase, 'pages' | 'parked'>): Page[] =>
  book.parked?.length ? book.pages.concat(book.parked) : book.pages;
export const keyOf = (page: Page): string => page.src ?? '';
export const sourceOf = (book: { sources?: Source[] }, page: Page): Source | undefined =>
  book.sources?.find((s) => s.key === keyOf(page));
export const isMerged = (book: { sources?: Source[] }): boolean => !!book.sources?.some((s) => s.key);
export const makePage = (key: string, name: string): FolderPage =>
  key ? { name: key + '/' + name, src: key } : { name };
export const isLoose = (book: Book): book is LooseBook => !isVirtual(book) && !book.sources?.length;
// 页所在的目录，供「文件名」排序按路径比较（model.ts nameOrder）：合并作品为卷的相对路径，散图为页记下的相对目录，单文件夹书为空。
export const dirOf = (book: { sources?: Source[] }): ((p: Page) => string) => {
  const m = new Map<string, string>((book.sources ?? []).map((s): [string, string] => [s.key, s.path ?? s.key]));
  return (p) => (p.src != null ? (m.get(p.src) ?? p.src) : 'path' in p ? (p.path ?? '') : '');
};

// 取页的文件：本次会话持有的 File（live.ts），或经源文件夹 / 页上的句柄读取；虚拟书的页转到原书的原页（引用失效时找不到文件）。
// 读取经 FsDriver（io 省略时用 app.ts 装配的当前驱动）；core/provider.ts 的 openImage / openText / stat / openHead 都经它取文件。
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
  return timed(dir ?? handle, () => fsOf(io).getFile(handle)); // 文件夹里的页按文件夹记卡住：同一文件夹的其他页不再逐张等待
}
// 只取元数据，串行访问避免机械硬盘被大量并发请求占满。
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
// 添加为单个作品：给扫描出的各个文件夹排定顺序和 key。只选了一个文件夹时 key 为相对它的路径（它本身的图用它的名称），
// 选了多个时带上各自的名称；按路径逐段自然排序（与「文件名」排序相同），父文件夹自己的图排在子文件夹之前。返回 [{group,key}]。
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
// 源是否暂时不可用：刷新时找不到、句柄卡住，或者既没有目录句柄、也没有本次会话的文件（如从备份导入）。
export const down = (book: Pick<BookBase, 'pages' | 'parked'>, s: Source): boolean =>
  !!s.missing ||
  isStuck(s.dir) ||
  (!s.dir && !s.file?.length && !allPages(book).some((p) => keyOf(p) === s.key && (p.handle || live.has(p))));
// 部分源找不到时，把它们的页移到 parked；全部找不到（整本书过期）或全部可用时页面原样保留。返回可见页是否有变化。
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
// 本次会话里是否还持有文件选择器给的 File（无句柄的书重启后即失效）。
export const isLive = (book: Pick<BookBase, 'pages'>): boolean => book.pages.some((p) => live.has(p));
