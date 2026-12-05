import type { DirRef, FileRef, FolderPage, LoosePage, Page, Source } from '../types/model.ts';
import type {
  DirListing,
  FsDriver,
  PackIssue,
  RefPermission,
  ScanGroup,
  ScanOptions,
  ScanSub,
  SkippedCounter,
} from '../types/provider.ts';
import { isContent, unplayable, extOf, nameOrder, isPbf, isSub } from './model.ts';
import { timed, errName, fsOf } from './handles.ts';
import { live, pbfLive } from './live.ts';
import { attachPbf, attachSubs, setSubs, addSubs, liveSubs, subOf, bindPbf } from './sidecars.ts';
import type { OpenPack } from '../types/pack.ts';
import type { HibFile } from './hib.ts';
import { HIB_NAME, isHib, openHib } from './hib.ts';
import { samePack } from './match.ts';

// 由 app.ts 装配时注入，避免 core 直接依赖 src/pack/
export interface PackScanner {
  scanEntries(entries: ReadonlyArray<DirRef | FileRef>, opts?: ScanOptions): AsyncGenerator<ScanGroup>;
  listSource(src: Source, ask: boolean): Promise<DirListing>;
}
let packer: PackScanner | null = null,
  packName: (name: string) => boolean = () => false;
export function usePacks(p: PackScanner | null, isPack: (name: string) => boolean = () => false): void {
  packer = p;
  packName = p ? isPack : () => false;
}
let hibOpen: OpenPack | null = null;
export function useHibOpen(open: OpenPack | null): void {
  hibOpen = open;
}
export const packScanner = (): PackScanner | null => packer;
export const isPackFile = (name: string): boolean => packName(name);
export interface PackScan {
  issues: PackIssue[] | null;
}
export interface ScanHib {
  hib: HibFile;
  image(path: string): Promise<Blob | null>;
  at: 'folder' | 'pack';
  root: string;
  name: string;
  dir?: DirRef;
}
const hibs = new WeakMap<ScanGroup, ScanHib>();
export const hibOf = (g: ScanGroup): ScanHib | undefined => hibs.get(g);
export function hibDir(g: Pick<ScanGroup, 'path' | 'locator'>, h: Pick<ScanHib, 'at' | 'root'>): string {
  if (h.at === 'pack') return (g.locator?.uri ?? '').replace(/^\/+|\/+$/g, '');
  const p = g.path ?? '';
  return p === h.root ? '' : p.startsWith(h.root + '/') ? p.slice(h.root.length + 1) : p;
}
// 读不了的 .hib 静默退回普通文件夹/包处理，不阻断导入
type HibRead = Pick<ScanHib, 'hib' | 'image'>;
async function readHibRef(ref: FileRef, io?: FsDriver): Promise<HibRead | null> {
  const open = hibOpen;
  if (!open) return null;
  try {
    const f = await timed(ref, () => fsOf(io).getFile(ref));
    return await timed(ref, () => openHib(open, f));
  } catch {
    return null;
  }
}
const packFileName = (g: ScanGroup): string =>
  /^[^:]*:\d+:(.+)$/.exec(g.locator?.fingerprint ?? '')?.[1] ?? g.file?.[0]?.name ?? '';
// 先按「包名 + .hib」配，再从同目录无同名包的孤立存档按 pack 指纹配（每个存档至多配一个包）
async function* packGroups(
  files: readonly FileRef[],
  prefix: string,
  odd: SkippedCounter | null,
  packs: PackScan,
  sides: readonly FileRef[] = [],
  io?: FsDriver,
): AsyncGenerator<ScanGroup> {
  if (!files.length || !packer) return;
  const low = (s: string) => s.toLowerCase(),
    named = new Map(sides.map((h): [string, FileRef] => [low(h.name), h])),
    present = new Set(files.map((f) => low(f.name))),
    orphans = sides.filter((h) => !present.has(low(h.name.slice(0, -4)))),
    read = new Map<FileRef, Promise<HibRead | null>>(),
    hibAt = (h: FileRef) => read.get(h) ?? read.set(h, readHibRef(h, io)).get(h)!,
    used = new Set<FileRef>();
  async function besides(g: ScanGroup): Promise<ScanHib | null> {
    const name = packFileName(g),
      root = (prefix ? prefix + '/' : '') + (g.path ?? '').split('/')[0],
      mk = (box: HibRead, ref: FileRef): ScanHib => (used.add(ref), { ...box, at: 'pack', root, name }),
      same = named.get(low(name + '.hib'));
    if (same && !used.has(same)) {
      const box = await hibAt(same);
      if (box) return mk(box, same);
    }
    for (const ref of orphans) {
      if (used.has(ref)) continue;
      const box = await hibAt(ref);
      if (box && samePack(box.hib.pack, g.locator?.fingerprint)) return mk(box, ref);
    }
    return null;
  }
  let fp: string | null = null,
    found: ScanHib | null = null;
  for await (const g of packer.scanEntries(files, { odd, packIssues: packs.issues })) {
    const out = prefix && g.path ? { ...g, path: prefix + '/' + g.path } : g;
    if (sides.length && (g.locator?.fingerprint ?? '') !== fp) {
      fp = g.locator?.fingerprint ?? '';
      found = await besides(g);
    }
    if (found) hibs.set(out, found);
    yield out;
  }
}
function pageFor(file: File): FolderPage {
  const p: FolderPage = { name: file.name, lastModified: file.lastModified };
  live.set(p, file);
  return p;
}
const ordered = <P extends Page>(pages: P[]): P[] => pages.sort(nameOrder());
const loosePage = (path: string, file: string, extra?: Partial<LoosePage>): LoosePage =>
  path ? { name: path + '/' + file, path, file, ...extra } : { name: file, ...extra };
// 只看文件名：非内容或不支持的文件除列目录外不触发读盘
export const skipped = (): SkippedCounter => ({ n: 0, exts: new Set<string>() });
const skip = (odd: SkippedCounter | null | undefined, name: string): void => {
  if (odd && unplayable(name)) {
    odd.n++;
    odd.exts.add(extOf(name));
  }
};
// path 为相对所选根目录的路径（浏览器无绝对路径，用于区分同名目录与恢复过期书）；含 hibako.hib 的目录及其子目录共用同一存档，内层不再另建
export function scan(
  dir: DirRef,
  base = '',
  odd: SkippedCounter | null = null,
  io?: FsDriver,
  packs?: PackScan | null,
): AsyncGenerator<ScanGroup> {
  return walk(dir, base, odd, io, packs, null);
}
async function* walk(
  dir: DirRef,
  base: string,
  odd: SkippedCounter | null,
  io: FsDriver | undefined,
  packs: PackScan | null | undefined,
  within: ScanHib | null,
): AsyncGenerator<ScanGroup> {
  const path = base ? base + '/' + dir.name : dir.name;
  const pages: FolderPage[] = [],
    children: DirRef[] = [],
    pbfs: string[] = [],
    subs: string[] = [],
    zips: FileRef[] = [],
    sides: FileRef[] = [];
  let mine: FileRef | null = null;
  for await (const h of fsOf(io).values(dir)) {
    if (h.kind === 'directory') children.push(h);
    else if (isHib(h.name)) {
      if (h.name.toLowerCase() === HIB_NAME) mine = h;
      else sides.push(h);
    } else if (isContent(h.name)) pages.push({ name: h.name });
    else if (packs && packName(h.name)) zips.push(h);
    else if (isPbf(h.name)) pbfs.push(h.name);
    else if (isSub(h.name)) subs.push(h.name);
    else skip(odd, h.name);
  }
  attachPbf(pages, pbfs, (p, f) => {
    p.pbf = { file: f };
  });
  attachSubs(pages, subs, setSubs);
  let found = within;
  if (!found && mine) {
    const box = await readHibRef(mine, io);
    if (box) found = { ...box, at: 'folder', root: path, name: dir.name, dir };
  }
  if (pages.length) {
    const g: ScanGroup = { title: dir.name, dir, path, pages: ordered(pages) };
    if (found) hibs.set(g, found);
    yield g;
  }
  if (packs) yield* packGroups(zips, path, odd, packs, sides, io);
  for (const child of children) yield* walk(child, path, odd, io, packs, found);
}
// .hib 不计入列目录，避免存档自身增删改被误判为内容变化
export async function listDir(dir: DirRef, ask: boolean, io?: FsDriver): Promise<DirListing> {
  try {
    const d = fsOf(io);
    let state: RefPermission = await timed(dir, () => d.queryPermission(dir));
    if (state === 'prompt' && ask) state = await d.requestPermission(dir).catch((): RefPermission => 'prompt');
    if (state !== 'granted') return 'denied';
    const names: string[] = [],
      pbf: string[] = [],
      subs: string[] = [],
      it = d.values(dir);
    for (;;) {
      const r = await timed(dir, () => it.next());
      if (r.done) break;
      if (r.value.kind === 'file') {
        if (isContent(r.value.name)) names.push(r.value.name);
        else if (isPbf(r.value.name)) pbf.push(r.value.name);
        else if (isSub(r.value.name)) subs.push(r.value.name);
      }
    }
    return names.length ? { names, pbf, subs } : 'gone';
  } catch (e) {
    const name = errName(e) ?? '';
    if (['NotFoundError', 'TimeoutError'].includes(name)) return 'gone';
    if (['NotAllowedError', 'SecurityError'].includes(name)) return 'denied';
    throw e;
  }
}
// 扩展名认不出的图片按 image/* 兜底；媒体仅认扩展名（不支持的格式也可能带 video/* MIME）
const accepted = (f: File): boolean => isContent(f.name) || (!unplayable(f.name) && f.type.startsWith('image/'));
export function fileGroups(files: Iterable<File>, odd: SkippedCounter | null = null): ScanGroup[] {
  const groups = new Map<string, FolderPage[]>(),
    pbfs = new Map<string, File[]>(),
    subs = new Map<string, File[]>(),
    dirOfFile = (f: File): string => f.webkitRelativePath?.split('/').slice(0, -1).join('/') || '';
  for (const f of files) {
    const side = isPbf(f.name) ? pbfs : isSub(f.name) ? subs : null;
    if (side) {
      const path = dirOfFile(f);
      let list = side.get(path);
      if (!list) side.set(path, (list = []));
      list.push(f);
      continue;
    }
    if (!accepted(f)) {
      skip(odd, f.name);
      continue;
    }
    const path = dirOfFile(f);
    let list = groups.get(path);
    if (!list) groups.set(path, (list = []));
    list.push(pageFor(f));
  }
  for (const [path, list] of groups) {
    attachPbf(list, pbfs.get(path) ?? [], (p, f) => pbfLive.set(p, f));
    attachSubs(list, subs.get(path) ?? [], liveSubs);
  }
  return Array.from(groups, ([path, pages]) => ({
    title: path.split('/').pop() || null,
    ...(path ? { path } : {}),
    pages: ordered(pages),
  }));
}
export async function* handleGroups(
  handles: ReadonlyArray<DirRef | FileRef>,
  odd: SkippedCounter | null = null,
  io?: FsDriver,
  packs?: PackScan | null,
): AsyncGenerator<ScanGroup> {
  const loose: LoosePage[] = [],
    zips: FileRef[] = [],
    pbfs = handles.filter((h): h is FileRef => h.kind !== 'directory' && isPbf(h.name)),
    subs = handles.filter((h): h is FileRef => h.kind !== 'directory' && isSub(h.name)),
    sides = handles.filter((h): h is FileRef => h.kind !== 'directory' && isHib(h.name));
  for (const h of handles) {
    if (h.kind === 'directory') yield* scan(h, '', odd, io, packs);
    else if (isHib(h.name)) continue;
    else if (isContent(h.name)) loose.push({ name: h.name, handle: h });
    else if (packs && packName(h.name)) zips.push(h);
    else if (!isPbf(h.name) && !isSub(h.name)) skip(odd, h.name);
  }
  if (packs) yield* packGroups(zips, '', odd, packs, sides, io);
  attachPbf(loose, pbfs, (p, h) => bindPbf(p, 'handle', h));
  const rest = attachSubs(loose, subs, (p, hs) => addSubs(p, hs.map(subOf)));
  if (loose.length || rest.length)
    yield { title: null, pages: ordered(loose), ...(rest.length ? { subs: rest.map(subOf) } : {}) };
}
// 保留文件夹相对路径到页名，按名称排序时可按文件夹聚在一起
export async function looseImages(
  handles: ReadonlyArray<DirRef | FileRef>,
  odd: SkippedCounter | null = null,
  io?: FsDriver,
): Promise<ScanGroup[]> {
  const pages: LoosePage[] = [],
    orphans: ScanSub[] = [];
  const pair = (list: LoosePage[], pbfs: FileRef[], subs: FileRef[], path: string): void => {
    attachPbf(list, pbfs, (p, h) => bindPbf(p, 'handle', h));
    for (const h of attachSubs(list, subs, (p, hs) => addSubs(p, hs.map(subOf))))
      orphans.push({ ...subOf(h), ...(path ? { path } : {}) });
    pages.push(...list);
  };
  async function walk(dir: DirRef, base: string): Promise<void> {
    const list: LoosePage[] = [],
      pbfs: FileRef[] = [],
      subs: FileRef[] = [];
    for await (const h of fsOf(io).values(dir)) {
      if (h.kind === 'directory') await walk(h, base + '/' + h.name);
      else if (isContent(h.name)) list.push(loosePage(base, h.name, { handle: h }));
      else if (isPbf(h.name)) pbfs.push(h);
      else if (isSub(h.name)) subs.push(h);
      else skip(odd, h.name);
    }
    pair(list, pbfs, subs, base);
  }
  const top: LoosePage[] = [],
    pbfs: FileRef[] = [],
    subs: FileRef[] = [];
  for (const h of handles) {
    if (h.kind === 'directory') await walk(h, h.name);
    else if (isContent(h.name)) top.push({ name: h.name, handle: h });
    else if (isPbf(h.name)) pbfs.push(h);
    else if (isSub(h.name)) subs.push(h);
    else skip(odd, h.name);
  }
  pair(top, pbfs, subs, '');
  return pages.length || orphans.length
    ? [{ title: null, pages: ordered(pages), ...(orphans.length ? { subs: orphans } : {}) }]
    : [];
}
// file-input 回退无句柄可比，额外记录大小供去重比较
export function looseFiles(files: Iterable<File>, odd: SkippedCounter | null = null): ScanGroup[] {
  const pages = fileGroups(files, odd).flatMap((g) =>
    g.pages.map((p) => {
      if (g.path) Object.assign(p, loosePage(g.path, p.name));
      const f = live.get(p);
      if (f) p.size = f.size;
      return p;
    }),
  );
  return pages.length ? [{ title: null, pages: ordered(pages) }] : [];
}
