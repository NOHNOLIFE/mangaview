// 导入时的扫描：文件夹（scan）、拖入的句柄（handleGroups、looseImages）、文件选择器回退的 File（fileGroups、looseFiles）整理成 group，
// 刷新时只列目录（listDir）。group：{title, dir?, path?, pages, subs?}，title 为 null 的是散图（归入散图图集，见 loose.ts）。
// 压缩包（'pack' 数据源，src/pack/）：导入时（scan / handleGroups 给了 packs 选项）把包文件交给 app.ts 装配时注入的 PackScanner（usePacks）成组，
// 单独选 / 拖入的包与文件夹里的包都一样：一个包按其中直接含内容的目录各出一组（规则同文件夹），分卷按同一文件夹里的文件名成组；读不了的记进 packs.issues。
// 读盘（列目录、权限）经 FsDriver（io 省略时用 handles.ts useFs 装配的驱动）；fileGroups / looseFiles 只处理会话内的 File（file-input 回退），没有句柄依赖，留在 core 作纯函数，不进 provider。
// 随书存档（.hib，core/hib.ts）：不是页、不计入 skipped，包旁的 X.zip.hib（旧的 X.cbz.hib 同样）不当压缩包。扫描时读出找到的存档并划定书的边界（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §4、§12、§13）：
// 含 hibako.hib 的文件夹连同其下所有含内容的子目录是一本书，带包旁存档的包的全部组是一本书；同一本书的各组经 hibOf 取到同一个 ScanHib。
// 包旁存档先按名字配（包名 + .hib），同一文件夹里没有同名包的孤立存档再按其中的 pack 与包的身份配（samePack）。只有存在 .hib 时才读它：
// 存档是 zip 容器，经 useHibOpen 注入的读取（pack/zip.ts openZip，shelf/import.ts 装配）只读目录与 book.json，记忆图到读回时才取（ScanHib.image）；没注入时不认存档；
// 回退的 File（fileGroups）与「添加到散图图集」不划边界。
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

/** 压缩包的扫描与刷新（app.ts 装配时注入 'pack' 数据源，src/pack/provider.ts）：core 不引用 src/pack/，经它接触压缩包。 */
export interface PackScanner {
  /** 一批包文件（含分卷）→ 组（带 locator 与 file，没有 dir）；缺卷、读不了的记进 opts.packIssues。 */
  scanEntries(entries: ReadonlyArray<DirRef | FileRef>, opts?: ScanOptions): AsyncGenerator<ScanGroup>;
  /** 刷新：按源（locator + file）列出它在包里的目录，结果同 listDir。 */
  listSource(src: Source, ask: boolean): Promise<DirListing>;
}
let packer: PackScanner | null = null,
  packName: (name: string) => boolean = () => false;
/** 装配：注入压缩包的扫描与「是不是压缩包（或它的一卷）」的文件名判断（src/pack/volumes.ts isPackName）。 */
export function usePacks(p: PackScanner | null, isPack: (name: string) => boolean = () => false): void {
  packer = p;
  packName = p ? isPack : () => false;
}
let hibOpen: OpenPack | null = null;
/** 装配：注入读 .hib 容器用的 zip 读取（pack/zip.ts openZip）；null 为不认存档。 */
export function useHibOpen(open: OpenPack | null): void {
  hibOpen = open;
}
/** 注入的压缩包扫描（没有时为 null）。 */
export const packScanner = (): PackScanner | null => packer;
/** 是不是压缩包或它的一卷（按文件名；没有注入时一律否）。 */
export const isPackFile = (name: string): boolean => packName(name);
/** 导入时一并扫描压缩包：issues 收集读不了的包（缺卷、损坏、不支持），null 为不记。 */
export interface PackScan {
  issues: PackIssue[] | null;
}
// ---- 随书存档 ----
/** 扫描时找到的随书存档：同一本书（含它的文件夹及其下各组，或带它的包的全部组）共用这一个对象。 */
export interface ScanHib {
  hib: HibFile;
  /** 取容器里的一张记忆图（hib.thumbs 引用的路径）；没有或读不出为 null。 */
  image(path: string): Promise<Blob | null>;
  /** 存档所在：'folder' 为文件夹根的 hibako.hib，'pack' 为包旁的 <包名>.hib。 */
  at: 'folder' | 'pack';
  /** 书根相对所选根目录的路径：文件夹为含 hibako.hib 的文件夹的 path；压缩包为包的组路径的那一段（包名去扩展名）。 */
  root: string;
  /** 书根的名称：文件夹名，或包的文件名（分卷为逻辑名 X.zip）。 */
  name: string;
  /** 书根的文件夹句柄（只有文件夹的有）。 */
  dir?: DirRef;
}
const hibs = new WeakMap<ScanGroup, ScanHib>();
/** 扫描到的组所属的随书存档（没有为 undefined）。 */
export const hibOf = (g: ScanGroup): ScanHib | undefined => hibs.get(g);
/** 组的目录相对书根的路径（书根本身为 ''）：存档里的 file 以它为前缀。压缩包为包内目录（locator.uri），文件夹为 path 去掉书根。 */
export function hibDir(g: Pick<ScanGroup, 'path' | 'locator'>, h: Pick<ScanHib, 'at' | 'root'>): string {
  if (h.at === 'pack') return (g.locator?.uri ?? '').replace(/^\/+|\/+$/g, '');
  const p = g.path ?? '';
  return p === h.root ? '' : p.startsWith(h.root + '/') ? p.slice(h.root.length + 1) : p;
}
// 读一个 .hib：不是 HiBako 的书籍存档容器、读不了的为 null（不报错，按普通文件夹 / 包添加）。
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
// 包指纹「摘要:大小:文件名」里的文件名（分卷为逻辑名）。
const packFileName = (g: ScanGroup): string =>
  /^[^:]*:\d+:(.+)$/.exec(g.locator?.fingerprint ?? '')?.[1] ?? g.file?.[0]?.name ?? '';
// 一批包文件 → 组；prefix 为它们所在文件夹相对所选根目录的路径（组的 path 接在它后面）。
// sides：同一文件夹里的 .hib（不含 hibako.hib）：先按「包名 + .hib」配，再拿同一文件夹里没有同名包的孤立存档按 pack 与包的身份配（每个存档只配一个包）。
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
// 遍历文件夹等读盘经 FsDriver：io 省略时用 app.ts 装配的当前驱动（core/handles.ts useFs）。
function pageFor(file: File): FolderPage {
  const p: FolderPage = { name: file.name, lastModified: file.lastModified };
  live.set(p, file);
  return p;
}
const ordered = <P extends Page>(pages: P[]): P[] => pages.sort(nameOrder());
const loosePage = (path: string, file: string, extra?: Partial<LoosePage>): LoosePage =>
  path ? { name: path + '/' + file, path, file, ...extra } : { name: file, ...extra };
// 导入时浏览器播不了的媒体文件（按扩展名）不建记录，只计数，导入结果里提示：odd 为 skipped() 返回的计数器，省略则不计。
// 只看文件名：非内容文件和不支持的文件除了列目录本身不产生任何读盘。
export const skipped = (): SkippedCounter => ({ n: 0, exts: new Set<string>() });
const skip = (odd: SkippedCounter | null | undefined, name: string): void => {
  if (odd && unplayable(name)) {
    odd.n++;
    odd.exts.add(extOf(name));
  }
};
// path：从所选根目录起的相对路径，用于区分同名文件夹和恢复过期书（浏览器拿不到磁盘绝对路径）。
// packs：导入时给出，文件夹里的压缩包各成组（同子文件夹规则，在本文件夹的组之后、子文件夹之前）；省略则压缩包当作不认识的文件。
// 含 hibako.hib 的文件夹：它和它下面的各组都挂上同一个 ScanHib（within）；里层再有 hibako.hib 的不另成书。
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
// 刷新用：只列目录，返回内容文件名 names，另带 .pbf 文件名 pbf、字幕文件名 subs（显式字段，见 applyNames）；找不到、句柄卡住或没有内容时为 'gone'，没有权限为 'denied'。不支持的文件不提示、不读取。
// .hib 不在其中：它的增减与改写不算内容变了。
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
// 扩展名认不出的图片（type 为 image/*）照旧收下；媒体只认扩展名（不支持的格式也有 video/* 之类的 type）。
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
// packs：导入时给出，选入 / 拖入的压缩包（分卷要一起选入）各按包里的目录成组，文件夹里的同样（见 scan）；一起选入 / 拖入的 .hib 按包旁存档配给包。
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
  // 没配上同一批媒体的字幕（group.subs）：并入散图图集时与图集里已有的媒体配对（addLooseSubs）。
  const rest = attachSubs(loose, subs, (p, hs) => addSubs(p, hs.map(subOf)));
  if (loose.length || rest.length)
    yield { title: null, pages: ordered(loose), ...(rest.length ? { subs: rest.map(subOf) } : {}) };
}
// 拖到「添加到散图图集」：所有图片、视频、音频（包括文件夹里的，递归）合成一组散图（title 为 null，归入散图图集）。
// 来自文件夹的图记下相对目录（如“卷1”），页名为“卷1/001.jpg”，按名称排序时按文件夹聚在一起。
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
  // 没配上同一批媒体的字幕（group.subs，带相对目录）：并入时与图集里已有的媒体配对（addLooseSubs）。
  return pages.length || orphans.length
    ? [{ title: null, pages: ordered(pages), ...(orphans.length ? { subs: orphans } : {}) }]
    : [];
}
// 同上，用于不支持文件句柄的浏览器（只有本次会话的 File）。记下大小，供去重时比较。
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
