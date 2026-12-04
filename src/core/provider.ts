// 数据源与读取的装配：用一个 FsDriver 做成 SourceProvider（扫描、列目录、探测、读取），再由 ResourceResolver 统一入口分派。
// 逻辑都在 scan / sources / sidecars / loose / handles 里，驱动（platform/web/fsaProvider.ts 的 FSA 句柄，或测试里的内存目录树）只负责底层读写；
// 所以 core 的扫描与读取不依赖 File System Access。旧的模块级函数（scan、listDir、source …）保留，省略 io 时用 useFs 装配的当前驱动。
import type { Book, Page, ProviderKind } from '../types/model.ts';
import type {
  FileStat,
  FsDriver,
  HeadResource,
  ImageOpenOptions,
  ImageResource,
  MediaResource,
  OpenOptions,
  RawResource,
  ResourceResolver,
  SidecarRef,
  SourceProvider,
  TextResource,
} from '../types/provider.ts';
import { handleGroups, listDir, looseImages, scan } from './scan.ts';
import { fileIn, fileNames, isDead, isStuck, probe, queryAccess, requestAccess, sameEntry, useFs } from './handles.ts';
import { source, sourceOf } from './sources.ts';
import { pbfFile, subFile } from './sidecars.ts';
import { live } from './live.ts';
import { origin } from './virtual.ts';
import { headResource, imageResource, mediaResource, statOf, textResource } from './resource.ts';

/** core 里造出的 provider：除了契约的 SourceProvider，还带着它的驱动（装配时 useFs 注入给省略 io 的模块级函数）。 */
export interface CoreSourceProvider extends SourceProvider {
  readonly io: FsDriver;
}
/** fsa 必须是 core 造出的 provider（它的驱动供模块级函数使用）；其余（如 'pack'）只需满足契约。 */
export type CoreProviderRegistry = { fsa?: CoreSourceProvider } & Partial<Record<ProviderKind, SourceProvider>>;

export function createSourceProvider(kind: ProviderKind, io: FsDriver): CoreSourceProvider {
  const file = (book: Book, page: Page): Promise<File> => source(book, page, io);
  return {
    kind,
    io,
    scanDir: (dir, opts) => scan(dir, '', opts?.odd ?? null, io),
    scanEntries: (entries, opts) => handleGroups(entries, opts?.odd ?? null, io),
    scanLoose: (entries, opts) => looseImages(entries, opts?.odd ?? null, io),
    listDir: (dir, ask) => listDir(dir, ask, io),
    probe: (dirs, files) => probe(dirs, files, io),
    isDead,
    isStuck,
    sameEntry: (a, b) => sameEntry(a, b, io),
    queryAccess: (ref) => queryAccess(ref, io),
    requestAccess: (ref) => requestAccess(ref, io),
    fileIn: (dir, name) => fileIn(dir, name, io),
    fileNames: (dir) => fileNames(dir, io),
    async openMedia(book, page) {
      return mediaResource(await file(book, page));
    },
    async openImage(book, page, opts) {
      return imageResource(await file(book, page), opts);
    },
    async openText(book, page, sidecar) {
      const f = sidecar.kind === 'pbf' ? await pbfFile(book, page, io) : await subFile(book, page, sidecar.file, io);
      return f ? textResource(f) : null;
    },
    async stat(book, page) {
      return statOf(await file(book, page));
    },
    async openHead(book, page, bytes) {
      return headResource(await file(book, page), bytes);
    },
    async openRaw(book, page) {
      return rawOf(await file(book, page));
    },
  };
}

const notFound = (): DOMException => new DOMException('', 'NotFoundError');
// 导出读原始字节（openRaw）：会话内的 File（core/live.ts）与文件夹源取到的磁盘支撑 File 都直接给它的流（每次 stream() 新开一条，不整读进内存），
// 并给出 File 本身（blob：无损剪切按位置读）。
const rawOf = (f: File): RawResource => ({ name: f.name, size: f.size, stream: () => f.stream(), blob: f });

// 上层唯一的读取入口：虚拟页转到原页；本次会话持有的 File 优先；其余按源的 locator.provider（缺省 'fsa'）交给对应 provider。
export function createResolver(providers: CoreProviderRegistry): ResourceResolver {
  // 页的原页（虚拟页转到原书的原页，引用失效时找不到）。
  const real = (book: Book, page: Page): { book: Book; page: Page } => {
    if (!page.ref) return { book, page };
    const o = origin(page);
    if (!o) throw notFound();
    return o;
  };
  const providerOf = (book: Book, page: Page): SourceProvider => {
    const kind =
      sourceOf(book, page)?.locator?.provider ?? ('locator' in page ? page.locator?.provider : undefined) ?? 'fsa';
    const p = providers[kind];
    if (!p) throw notFound();
    return p;
  };
  return {
    async openMedia(book, page, opts?: OpenOptions): Promise<MediaResource> {
      const o = real(book, page),
        f = live.get(o.page);
      return f ? mediaResource(f) : providerOf(o.book, o.page).openMedia(o.book, o.page, opts);
    },
    async openImage(book, page, opts?: ImageOpenOptions): Promise<ImageResource> {
      const o = real(book, page),
        f = live.get(o.page);
      return f ? imageResource(f, opts) : providerOf(o.book, o.page).openImage(o.book, o.page, opts);
    },
    async openText(book, page, sidecar: SidecarRef, opts?: OpenOptions): Promise<TextResource | null> {
      const o = real(book, page);
      return providerOf(o.book, o.page).openText(o.book, o.page, sidecar, opts);
    },
    async stat(book, page, opts?: OpenOptions): Promise<FileStat> {
      const o = real(book, page),
        f = live.get(o.page);
      return f ? statOf(f) : providerOf(o.book, o.page).stat(o.book, o.page, opts);
    },
    async openHead(book, page, bytes, opts?: OpenOptions): Promise<HeadResource> {
      const o = real(book, page),
        f = live.get(o.page);
      return f ? headResource(f, bytes) : providerOf(o.book, o.page).openHead(o.book, o.page, bytes, opts);
    },
    async openRaw(book, page, opts?: OpenOptions): Promise<RawResource> {
      const o = real(book, page),
        f = live.get(o.page);
      return f ? rawOf(f) : providerOf(o.book, o.page).openRaw(o.book, o.page, opts);
    },
  };
}

// 装配：把 fsa provider 的驱动设为模块级函数省略 io 时用的当前驱动（useFs），返回上层用的 ResourceResolver。app.ts 在启动时调用一次。
export function installSources(providers: CoreProviderRegistry): ResourceResolver {
  useFs(providers.fsa?.io ?? null);
  return createResolver(providers);
}
