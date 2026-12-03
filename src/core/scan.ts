// 导入时的扫描：文件夹（scan）、拖入的句柄（handleGroups、looseImages）、文件选择器回退的 File（fileGroups、looseFiles）整理成 group，
// 刷新时只列目录（listDir）。group：{title, dir?, path?, pages, subs?}，title 为 null 的是散图（归入散图图集，见 loose.ts）。
// 压缩包（'pack' 数据源，src/pack/）：导入时（scan / handleGroups 给了 packs 选项）把包文件交给 app.ts 装配时注入的 PackScanner（usePacks）成组，
// 单独选 / 拖入的包与文件夹里的包都一样：一个包按其中直接含内容的目录各出一组（规则同文件夹），分卷按同一文件夹里的文件名成组；读不了的记进 packs.issues。
// 读盘（列目录、权限）经 FsDriver（io 省略时用 handles.ts useFs 装配的驱动）；fileGroups / looseFiles 只处理会话内的 File（file-input 回退），没有句柄依赖，留在 core 作纯函数，不进 provider。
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
/** 注入的压缩包扫描（没有时为 null）。 */
export const packScanner = (): PackScanner | null => packer;
/** 是不是压缩包或它的一卷（按文件名；没有注入时一律否）。 */
export const isPackFile = (name: string): boolean => packName(name);
/** 导入时一并扫描压缩包：issues 收集读不了的包（缺卷、损坏、不支持），null 为不记。 */
export interface PackScan {
  issues: PackIssue[] | null;
}
// 一批包文件 → 组；prefix 为它们所在文件夹相对所选根目录的路径（组的 path 接在它后面）。
async function* packGroups(
  files: readonly FileRef[],
  prefix: string,
  odd: SkippedCounter | null,
  packs: PackScan,
): AsyncGenerator<ScanGroup> {
  if (!files.length || !packer) return;
  for await (const g of packer.scanEntries(files, { odd, packIssues: packs.issues }))
    yield prefix && g.path ? { ...g, path: prefix + '/' + g.path } : g;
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
export async function* scan(
  dir: DirRef,
  base = '',
  odd: SkippedCounter | null = null,
  io?: FsDriver,
  packs?: PackScan | null,
): AsyncGenerator<ScanGroup> {
  const path = base ? base + '/' + dir.name : dir.name;
  const pages: FolderPage[] = [],
    children: DirRef[] = [],
    pbfs: string[] = [],
    subs: string[] = [],
    zips: FileRef[] = [];
  for await (const h of fsOf(io).values(dir)) {
    if (h.kind === 'directory') children.push(h);
    else if (isContent(h.name)) pages.push({ name: h.name });
    else if (packs && packName(h.name)) zips.push(h);
    else if (isPbf(h.name)) pbfs.push(h.name);
    else if (isSub(h.name)) subs.push(h.name);
    else skip(odd, h.name);
  }
  attachPbf(pages, pbfs, (p, f) => {
    p.pbf = { file: f };
  });
  attachSubs(pages, subs, setSubs);
  if (pages.length) yield { title: dir.name, dir, path, pages: ordered(pages) };
  if (packs) yield* packGroups(zips, path, odd, packs);
  for (const child of children) yield* scan(child, path, odd, io, packs);
}
// 刷新用：只列目录，返回内容文件名 names，另带 .pbf 文件名 pbf、字幕文件名 subs（显式字段，见 applyNames）；找不到、句柄卡住或没有内容时为 'gone'，没有权限为 'denied'。不支持的文件不提示、不读取。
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
// packs：导入时给出，选入 / 拖入的压缩包（分卷要一起选入）各按包里的目录成组，文件夹里的同样（见 scan）。
export async function* handleGroups(
  handles: ReadonlyArray<DirRef | FileRef>,
  odd: SkippedCounter | null = null,
  io?: FsDriver,
  packs?: PackScan | null,
): AsyncGenerator<ScanGroup> {
  const loose: LoosePage[] = [],
    zips: FileRef[] = [],
    pbfs = handles.filter((h): h is FileRef => h.kind !== 'directory' && isPbf(h.name)),
    subs = handles.filter((h): h is FileRef => h.kind !== 'directory' && isSub(h.name));
  for (const h of handles) {
    if (h.kind === 'directory') yield* scan(h, '', odd, io, packs);
    else if (isContent(h.name)) loose.push({ name: h.name, handle: h });
    else if (packs && packName(h.name)) zips.push(h);
    else if (!isPbf(h.name) && !isSub(h.name)) skip(odd, h.name);
  }
  if (packs) yield* packGroups(zips, '', odd, packs);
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
