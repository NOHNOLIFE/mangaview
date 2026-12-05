import type { Book, BookBase, FileRef, Page, PageSub, Source } from '../types/model.ts';
import type { FsDriver } from '../types/provider.ts';
import { fileOf, natural, pairPbf, pairSubs } from './model.ts';
import { timed, fsOf } from './handles.ts';
import { pbfLive, subLive } from './live.ts';
import { allPages, keyOf, sourceOf } from './sources.ts';
import { origin } from './virtual.ts';
// 配对消失时仅删 file / handle，保留 done 等已处理记录
export function bindPbf<K extends 'file' | 'handle'>(p: Page, key: K, value: PagePbfValue<K> | null | undefined): void {
  if (value == null) {
    if (p.pbf?.[key] == null) return;
    const { [key]: _, ...rest } = p.pbf;
    if (Object.keys(rest).length) p.pbf = rest;
    else delete p.pbf;
  } else if (p.pbf?.[key] !== value) p.pbf = { ...p.pbf, [key]: value };
}
type PagePbfValue<K extends 'file' | 'handle'> = K extends 'file' ? string : FileRef;
type Named = string | { name: string };
const nameOf = (x: Named): string => (typeof x === 'string' ? x : x.name);
export function attachPbf<P extends Named>(
  pages: readonly Page[],
  pbfs: readonly P[],
  put: (p: Page, pbf: P) => void,
): void {
  if (!pbfs.length) return;
  const byName = new Map(pbfs.map((x): [string, P] => [nameOf(x), x])),
    map = pairPbf(pages.map(fileOf), [...byName.keys()]);
  for (const p of pages) {
    const f = map.get(fileOf(p));
    const x = f && byName.get(f);
    if (x) put(p, x);
  }
}
export function pairSource(
  book: Pick<BookBase, 'pages' | 'parked'>,
  s: Source,
  map: ReadonlyMap<string, string>,
): void {
  for (const p of allPages(book)) if (keyOf(p) === s.key) bindPbf(p, 'file', map.get(fileOf(p)) ?? null);
}
export async function pbfFile(book: Book, page: Page, io?: FsDriver): Promise<File | null> {
  const o = page.ref && origin(page);
  if (o) return pbfFile(o.book, o.page, io);
  const f = pbfLive.get(page);
  if (f) return f;
  const h = page.pbf?.handle;
  if (h && fsOf(io).readable(h)) return timed(h, () => fsOf(io).getFile(h));
  const name = page.pbf?.file;
  if (!name) return null;
  const dir = sourceOf(book, page)?.dir;
  if (!dir) return null;
  const fh = await timed(dir, () => fsOf(io).child(dir, name));
  return timed(dir, () => fsOf(io).getFile(fh));
}
export function pairFrom(book: Pick<BookBase, 'pages' | 'parked'>, s: Source, pages: readonly Page[]): void {
  pairSource(
    book,
    s,
    new Map(
      pages.flatMap((p): Array<[string, string]> => (typeof p.pbf?.file === 'string' ? [[fileOf(p), p.pbf.file]] : [])),
    ),
  );
  pairSubsSource(book, s, new Map(pages.map((p): [string, string[]] => [fileOf(p), subEntries(p).map((e) => e.file)])));
}
export const subEntries = (p: Page | null | undefined): PageSub[] => {
  const list = p?.subs;
  return Array.isArray(list) ? list.filter((e) => typeof e?.file === 'string') : [];
};
export function setSubs(p: Page, files: Iterable<string>): boolean {
  const old = subEntries(p).map((e) => e.file),
    next = [...new Set(files)].sort(natural);
  if (old.length === next.length && old.every((x, i) => x === next[i])) return false;
  if (next.length) p.subs = next.map((file) => ({ file }));
  else delete p.subs;
  return true;
}
export function addSubs(p: Page, entries: Iterable<PageSub>): boolean {
  const list = subEntries(p);
  let changed = list.length !== (p.subs?.length ?? 0);
  for (const e of entries) {
    const i = list.findIndex((x) => x.file === e.file),
      next = { file: e.file, ...(e.handle && { handle: e.handle }) };
    if (i < 0) list.push(next);
    else if (e.handle && list[i].handle !== e.handle) list[i] = next;
    else continue;
    changed = true;
  }
  if (changed) p.subs = list.sort((a, b) => natural(a.file, b.file));
  return changed;
}
export function liveSubs(p: Page, files: Iterable<File>): void {
  const m = subLive.get(p) ?? new Map<string, File>();
  for (const f of files) m.set(f.name, f);
  subLive.set(p, m);
}
export const subOf = (h: FileRef): PageSub & { handle: FileRef } => ({ file: h.name, handle: h });
export function attachSubs<P extends Named>(
  pages: readonly Page[],
  subs: readonly P[],
  put: (p: Page, list: P[]) => void,
): P[] {
  if (!subs.length) return [];
  const byName = new Map(subs.map((x): [string, P] => [nameOf(x), x])),
    map = pairSubs(pages.map(fileOf), [...byName.keys()]),
    used = new Set<string>();
  for (const p of pages) {
    const list = map.get(fileOf(p));
    if (!list) continue;
    put(
      p,
      list.flatMap((n) => byName.get(n) ?? []),
    );
    for (const n of list) used.add(n);
  }
  return [...byName.values()].filter((x) => !used.has(nameOf(x)));
}
export function pairSubsSource(
  book: Pick<BookBase, 'pages' | 'parked'>,
  s: Source,
  map: ReadonlyMap<string, string[]>,
): boolean {
  let changed = false;
  for (const p of allPages(book)) if (keyOf(p) === s.key && setSubs(p, map.get(fileOf(p)) ?? [])) changed = true;
  return changed;
}
export function subsOf(page: Page): string[] {
  const o = page.ref && origin(page);
  if (o) return subsOf(o.page);
  const set = new Set(subEntries(page).map((e) => e.file));
  for (const f of subLive.get(page)?.keys() ?? []) set.add(f);
  return [...set].sort(natural);
}
export async function subFile(book: Book, page: Page, file: string, io?: FsDriver): Promise<File> {
  const o = page.ref && origin(page);
  if (o) return subFile(o.book, o.page, file, io);
  const live = subLive.get(page)?.get(file);
  if (live) return live;
  const e = subEntries(page).find((x) => x.file === file),
    h = e?.handle;
  if (h && fsOf(io).readable(h)) return timed(h, () => fsOf(io).getFile(h));
  const dir = e && sourceOf(book, page)?.dir;
  if (!dir) throw new DOMException('', 'NotFoundError');
  const fh = await timed(dir, () => fsOf(io).child(dir, file));
  return timed(dir, () => fsOf(io).getFile(fh));
}
export const hasPbf = (page: Page, io?: FsDriver): boolean =>
  pbfLive.has(page) || (!!page.pbf?.handle && fsOf(io).readable(page.pbf.handle)) || typeof page.pbf?.file === 'string';
