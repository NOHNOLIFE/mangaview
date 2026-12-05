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

export interface CoreSourceProvider extends SourceProvider {
  readonly io: FsDriver;
}
/** fsa 需附带底层驱动供模块级函数使用；其余 provider（如 'pack'）只需满足契约。 */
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
// 每次 stream() 新开流，不整读进内存；blob 供无损剪切按位置读
const rawOf = (f: File): RawResource => ({ name: f.name, size: f.size, stream: () => f.stream(), blob: f });

export function createResolver(providers: CoreProviderRegistry): ResourceResolver {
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

export function installSources(providers: CoreProviderRegistry): ResourceResolver {
  useFs(providers.fsa?.io ?? null);
  return createResolver(providers);
}
