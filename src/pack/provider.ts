// 'pack' 数据源（SourceProvider）：包内每个直接含内容的目录各是一个源，禁止整条读入内存。
import type { Book, DirRef, FileRef, Page, Source } from '../types/model.ts';
import type {
  DirListing,
  FileStat,
  HeadResource,
  ImageBlobResource,
  MediaResource,
  OpenOptions,
  PackIssue,
  PackMediaInfo,
  RawResource,
  RefPermission,
  ResourceInfo,
  ScanGroup,
  ScanOptions,
  SourceProvider,
  TextResource,
} from '../types/provider.ts';
import type { ByteSource, OpenPack, PackCache, PackEntry, PackReader, StreamHost } from '../types/pack.ts';
import type { Sliced } from './slices.ts';
import { withTimeout } from '../core/async.ts';
import { fileOf, kindOf } from '../core/model.ts';
import { sourceOf } from '../core/sources.ts';
import { isDead, isStuck, timed } from '../core/handles.ts';
import { listDir, scan } from '../core/scan.ts';
import { aborted, errName, notFound, notReadable, passwordError } from './errors.ts';
import { createSlices } from './slices.ts';
import { joinParts, packFingerprint, packIdentity, samePack } from './fingerprint.ts';
import { mimeOf } from './mime.ts';
import { isPackDir, isPackRef, joinPath, packDriver, packTree } from './tree.ts';
import type { PackDir, PackFile, PackTree } from './tree.ts';
import { isPackName, packVolumes, spanMissing } from './volumes.ts';
import { openZip } from './zip.ts';

export interface PackDeps {
  getFile(ref: FileRef): Promise<File>;
  cache(): Promise<PackCache | null>;
  stream: StreamHost;
  password(src: Source, fingerprint: string): Promise<string[]>;
  open?: OpenPack;
  changed?(src: Source, fingerprint: string): void;
  /** 仅标记为缺失并保留原包指纹作恢复线索。 */
  broken?(src: Source): void;
  permission?(ref: FileRef, ask: boolean): Promise<RefPermission>;
}
export const PACK_LIMITS = {
  /** 会话内按 LRU 关闭，正在流式播放的不关。 */
  sessions: 4,
  read: 20000,
  /** 两次核对包文件大小 / 修改时间的最短间隔（ms）。 */
  recheck: 2000,
  /** 非 direct 且超过此大小的视频在导入时提醒播放可能卡顿。 */
  bigMedia: 5 * 1024 ** 3,
  /** 非播放打开（截帧/读时长）允许解压的最大条目，避免为单帧整条解压。 */
  peek: 256 * 1024 ** 2,
};
// 解析 missingVolumes 消息中的总卷数，供 ZIP 跨卷包列出缺失的 .zNN
const volumesNeeded = (e: unknown): number =>
  +(/pack volumes missing: \d+ of (\d+)/.exec((e as Error)?.message ?? '')?.[1] ?? 0);
export interface PackProvider extends SourceProvider {
  readonly kind: 'pack';
  listSource(src: Source, ask: boolean): Promise<DirListing>;
  /** 试对的密码记入会话并返回；都不对返回 null；无加密条目返回 ''。 */
  unlock(src: Source, candidates: readonly string[]): Promise<string | null>;
  close(): void;
}

interface Session {
  fp: string;
  refs: FileRef[];
  files: File[];
  stamp: string;
  reader: PackReader;
  tree: PackTree;
  release: () => void;
  used: number;
  checked: number;
  /** 正在流式播放的引用计数；大于 0 时不被 LRU 关闭。 */
  pins: number;
  /** 仅存内存，用于未勾选「记住密码」时的同会话复用。 */
  pw?: string;
  closed: boolean;
}

const stampOf = (files: readonly File[]): string => files.map((f) => f.size + ':' + f.lastModified).join('/');
const toBuffer = (u8: Uint8Array): ArrayBuffer =>
  u8.buffer instanceof ArrayBuffer && u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength
    ? u8.buffer
    : u8.slice().buffer;
// 缓存按包身份（摘要 + 大小）存取，忽略文件名以在改名后沿用
const byIdentity = (c: PackCache): PackCache => ({
  get: (p, e, o) => c.get(packIdentity(p), e, o),
  put: (p, e, o, d, signal) => c.put(packIdentity(p), e, o, d, signal),
  guard: (p, e, near) => c.guard(packIdentity(p), e, near),
  hold: (p) => c.hold(packIdentity(p)),
  drop: (p) => c.drop(packIdentity(p)),
  packs: () => c.packs(),
  usage: () => c.usage(),
  clear: () => c.clear(),
});
const once = (fn: () => void): (() => void) => {
  let done = false;
  return () => {
    if (!done) ((done = true), fn());
  };
};

export function createPackProvider(deps: PackDeps): PackProvider {
  const sessions = new Map<string, Session>(),
    alias = new Map<string, string>(),
    opening = new Map<string, Promise<Session>>(),
    slices = createSlices();
  const openPack = deps.open ?? openZip;
  const cacheOf = (): Promise<PackCache | null> =>
    deps
      .cache()
      .then((c) => c && byIdentity(c))
      .catch(() => null);
  const touch = (s: Session): Session => ((s.used = performance.now()), s);
  const filesOf = (refs: readonly FileRef[]): Promise<File[]> =>
    Promise.all(refs.map((r) => timed(r, () => deps.getFile(r))));

  function shut(s: Session): void {
    if (s.closed) return;
    s.closed = true;
    if (sessions.get(s.fp) === s) sessions.delete(s.fp);
    s.release();
    slices.close(s.fp);
    s.reader.close();
  }
  function evict(): void {
    while (sessions.size > PACK_LIMITS.sessions) {
      let old: Session | null = null;
      for (const s of sessions.values()) if (!s.pins && (!old || s.used < old.used)) old = s;
      if (!old) return;
      shut(old);
    }
  }
  async function drop(fp: string): Promise<void> {
    await (await cacheOf())?.drop(fp).catch(() => {});
  }
  async function load(refs: FileRef[], files: File[], fp: string, title: string): Promise<Session> {
    const reader = await openPack(files),
      cache = await cacheOf();
    const s: Session = {
      fp,
      refs,
      files,
      stamp: stampOf(files),
      reader,
      tree: packTree(reader.index, title, fp),
      release: once(cache?.hold(fp) ?? (() => {})),
      used: performance.now(),
      checked: performance.now(),
      pins: 0,
      closed: false,
    };
    sessions.set(fp, s);
    evict();
    return s;
  }
  // 合并同包并发打开
  function dedupe(key: string, run: () => Promise<Session>): Promise<Session> {
    const have = opening.get(key);
    if (have) return have;
    const p = run().finally(() => opening.delete(key));
    opening.set(key, p);
    return p;
  }
  function sessionFor(refs: FileRef[]): Promise<Session> {
    const set = packVolumes(refs.map((r) => r.name))[0];
    return dedupe(refs.map((r) => r.name).join('\n'), async () => {
      const files = await filesOf(refs),
        fp = await packFingerprint(set?.name ?? refs[0].name, joinParts(files)),
        s = sessions.get(fp);
      if (s && s.stamp === stampOf(files)) return touch(s);
      if (s) {
        shut(s);
        await drop(fp);
      }
      return load(refs, files, fp, set?.title ?? refs[0].name);
    });
  }
  function sessionOf(src: Source, report = true): Promise<Session> {
    const refs = src.file,
      stored = src.locator?.fingerprint;
    if (src.locator?.provider !== 'pack' || !refs?.length) return Promise.reject(notFound('not a pack source'));
    const key = stored ? (alias.get(stored) ?? stored) : '',
      s = key ? sessions.get(key) : undefined;
    if (s && performance.now() - s.checked < PACK_LIMITS.recheck) return Promise.resolve(touch(s));
    return dedupe(key || refs.map((r) => r.name).join('\n'), async () => {
      let files: File[];
      try {
        files = await filesOf(refs);
      } catch (e) {
        // 打开着的包再核对时超时（磁盘很忙）：照用打开着的，下次再核对
        if (s && !s.closed && errName(e) === 'TimeoutError') return touch(s);
        if (report && errName(e) === 'NotFoundError') deps.broken?.(src);
        throw e;
      }
      const stamp = stampOf(files);
      if (s && !s.closed && s.stamp === stamp) {
        s.checked = performance.now();
        return touch(s);
      }
      if (s) {
        shut(s);
        await drop(s.fp);
      }
      const set = packVolumes(refs.map((r) => r.name))[0],
        fp = await packFingerprint(set?.name ?? refs[0].name, joinParts(files)),
        have = sessions.get(fp);
      let next: Session;
      try {
        // 先确认包本身能打开，再更新包指纹与别名：原文件半路损坏时不覆写原健康指纹，保留恢复线索。
        next = have && have.stamp === stamp ? touch(have) : await load(refs, files, fp, set?.title ?? refs[0].name);
      } catch (e) {
        const n = errName(e);
        if (report && (n === 'NotReadableError' || n === 'NotFoundError')) deps.broken?.(src);
        throw e;
      }
      if (stored && fp !== stored) {
        if (!s && !samePack(fp, stored)) await drop(stored); // 只是改了名（摘要 + 大小相同）：缓存照用
        alias.set(stored, fp);
        deps.changed?.(src, fp);
      }
      return next;
    });
  }

  async function locate(book: Book, page: Page, name?: string): Promise<{ s: Session; src: Source; f: PackFile }> {
    const src = sourceOf(book, page);
    if (!src) throw notFound();
    const s = await sessionOf(src),
      f = s.tree.file(joinPath(src.locator?.uri ?? '', name ?? fileOf(page)));
    if (!f) throw notFound();
    return { s, src, f };
  }
  async function byteSource(s: Session, src: Source, entry: PackEntry): Promise<ByteSource> {
    if (!entry.encrypted) return s.reader.open(entry);
    const tried = new Set<string>();
    const attempt = async (pw: string | undefined): Promise<ByteSource | null> => {
      if (pw == null || tried.has(pw)) return null;
      tried.add(pw);
      try {
        const b = await s.reader.open(entry, pw);
        s.pw = pw;
        return b;
      } catch (e) {
        if (errName(e) === 'PasswordError') return null;
        throw e;
      }
    };
    for (const pw of [s.pw, src.pass]) {
      const b = await attempt(pw);
      if (b) return b;
    }
    for (const pw of await deps.password(src, s.fp)) {
      const b = await attempt(pw);
      if (b) return b;
    }
    throw passwordError();
  }
  async function inMemory(bs: ByteSource, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    const ac = new AbortController(),
      stop = (): void => ac.abort();
    if (signal?.aborted) throw aborted();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      return await withTimeout(bs.read(0, end, ac.signal), PACK_LIMITS.read);
    } catch (e) {
      ac.abort();
      throw e;
    } finally {
      signal?.removeEventListener('abort', stop);
    }
  }
  function infoOf(s: Session, f: PackFile): ResourceInfo & { size: number; lastModified: number } {
    const lastModified = f.entry.lastModified ?? Math.max(...s.files.map((x) => x.lastModified)),
      mime = mimeOf(f.name);
    return {
      name: f.name,
      stamp: lastModified + ':' + f.entry.size,
      size: f.entry.size,
      lastModified,
      ...(mime ? { mime } : {}),
    };
  }
  const typed = (blob: Blob, mime: string | undefined): Blob => (mime ? blob.slice(0, blob.size, mime) : blob);
  function blobMedia(info: ResourceInfo, blob: Blob): MediaResource {
    let url: string | null = null;
    return {
      ...info,
      url: () => (url ??= URL.createObjectURL(blob)),
      release() {
        if (url === null) return;
        URL.revokeObjectURL(url);
        url = null;
      },
    };
  }
  const driver = packDriver(async (f) => {
    const s = sessions.get(f.tree.fp);
    if (!s || s.closed) throw notFound('pack closed');
    if (f.entry.access !== 'direct') throw notReadable('pack entry is not stored');
    const bs = await s.reader.open(f.entry);
    return new File([bs.blob!], f.name, { lastModified: infoOf(s, f).lastModified, type: mimeOf(f.name) ?? '' });
  });
  async function* groups(s: Session, dir: PackDir, opts?: ScanOptions): AsyncGenerator<ScanGroup> {
    const cut = dir.path.lastIndexOf('/'),
      title = s.tree.root.name,
      base = dir === s.tree.root ? '' : cut < 0 ? title : title + '/' + dir.path.slice(0, cut);
    for await (const g of scan(dir, base, opts?.odd ?? null, driver)) {
      const { dir: d, ...rest } = g;
      yield {
        ...rest,
        locator: { provider: 'pack', uri: isPackDir(d) ? d.path : '', fingerprint: s.fp },
        file: s.refs,
        ...(s.reader.index.encrypted ? { encrypted: true as const } : {}),
      };
    }
  }
  const issue = (opts: ScanOptions | undefined, x: PackIssue): void => {
    opts?.packIssues?.push(x);
  };
  function mediaIssues(s: Session): { big: number; unsupported: number } {
    let big = 0,
      unsupported = 0;
    for (const e of s.reader.index.entries) {
      const kind = kindOf(e.path.slice(e.path.lastIndexOf('/') + 1));
      if (kind !== 'video' && kind !== 'audio') continue;
      if (e.unsupported) unsupported++;
      else if (kind === 'video' && e.access !== 'direct' && e.size > PACK_LIMITS.bigMedia) big++;
    }
    return { big, unsupported };
  }

  return {
    kind: 'pack',
    async *scanEntries(entries, opts) {
      const files = entries.filter((e): e is FileRef => e.kind === 'file' && isPackName(e.name)),
        byName = new Map(files.map((f): [string, FileRef] => [f.name, f]));
      for (const set of packVolumes(files.map((f) => f.name))) {
        if (set.missing.length) {
          issue(opts, { name: set.name, missing: set.missing });
          continue;
        }
        let s: Session;
        try {
          s = await sessionFor(set.parts.map((n) => byName.get(n)!));
        } catch (e) {
          const need = set.kind === 'split' ? 0 : volumesNeeded(e),
            missing = need ? spanMissing(set.name, set.parts, need) : [];
          issue(opts, missing.length ? { name: set.name, missing } : { name: set.name, error: errName(e) ?? 'Error' });
          continue;
        }
        if (opts?.packIssues) {
          const { big, unsupported } = mediaIssues(s);
          if (big || unsupported)
            issue(opts, { name: set.name, ...(big ? { big } : {}), ...(unsupported ? { unsupported } : {}) });
        }
        yield* groups(s, s.tree.root, opts);
      }
    },
    async *scanDir(dir, opts) {
      const s = isPackDir(dir) ? sessions.get(dir.tree.fp) : undefined;
      if (s && !s.closed && isPackDir(dir)) yield* groups(s, dir, opts);
    },
    scanLoose: async () => [], // 压缩包不并入散图图集
    listDir: (dir, ask) => (isPackDir(dir) ? listDir(dir, ask, driver) : Promise.resolve('gone')),
    async listSource(src, ask) {
      for (let tries = 0; ; tries++) {
        try {
          const s = await sessionOf(src, false),
            d = s.tree.dir(src.locator?.uri ?? '');
          return d ? await listDir(d, false, driver) : 'gone';
        } catch (e) {
          const n = errName(e) ?? '';
          if (['NotAllowedError', 'SecurityError'].includes(n)) {
            if (!ask || tries || !deps.permission) return 'denied';
            for (const r of src.file ?? [])
              if ((await deps.permission(r, true).catch((): RefPermission => 'denied')) !== 'granted') return 'denied';
            continue;
          }
          if (['NotFoundError', 'TimeoutError', 'NotReadableError'].includes(n)) return 'gone';
          throw e;
        }
      }
    },
    probe: async () => {},
    isDead: (ref) => !isPackRef(ref) && isDead(ref),
    isStuck: (ref) => !isPackRef(ref) && isStuck(ref),
    async sameEntry(a, b) {
      if (a === b) return true;
      return isPackRef(a) && isPackRef(b) && a.kind === b.kind && a.tree.fp === b.tree.fp && a.path === b.path;
    },
    async queryAccess(ref) {
      if (isPackRef(ref) || ref.kind !== 'file' || !deps.permission) return 'granted';
      const ask = deps.permission;
      return timed(ref, () => ask(ref, false)).catch(() => null);
    },
    async requestAccess(ref) {
      if (isPackRef(ref) || ref.kind !== 'file' || !deps.permission) return 'granted';
      return deps.permission(ref, true).catch((): RefPermission => 'denied');
    },
    async fileIn(dir: DirRef, name: string) {
      return driver.getFile(await driver.child(dir, name));
    },
    async fileNames(dir) {
      return isPackDir(dir) ? dir.kids.filter((k) => k.kind === 'file').map((k) => k.name) : [];
    },

    async openImage(book, page, opts): Promise<ImageBlobResource> {
      const { s, src, f } = await locate(book, page), // 到这里为止的失败是包文件本身读不到：不带 pack
        info = infoOf(s, f);
      // 包文件本身已打开，仅单条目损坏或压缩方式不支持时标注 pack，不触发「找不到源文件」的提示条。
      try {
        const bs = await byteSource(s, src, f.entry);
        const blob = bs.blob
          ? typed(bs.blob, info.mime)
          : new Blob([toBuffer(await inMemory(bs, bs.size, opts?.signal))], info.mime ? { type: info.mime } : {});
        return { ...info, kind: 'blob', blob };
      } catch (e) {
        if (errName(e) === 'NotReadableError' && e && typeof e === 'object')
          Object.assign(e, {
            pack: { size: f.entry.size, ...(f.entry.unsupported ? { unsupported: true as const } : {}) },
          });
        throw e;
      }
    },
    async openText(book, page, sidecar, opts): Promise<TextResource | null> {
      const name = sidecar.kind === 'pbf' ? page.pbf?.file : sidecar.file;
      if (!name) return null;
      const { s, src, f } = await locate(book, page, name),
        bs = await byteSource(s, src, f.entry);
      return {
        ...infoOf(s, f),
        bytes: async () => (bs.blob ? bs.blob.arrayBuffer() : toBuffer(await inMemory(bs, bs.size, opts?.signal))),
      };
    },
    async stat(book, page): Promise<FileStat> {
      const { s, f } = await locate(book, page),
        { size, lastModified } = infoOf(s, f);
      return { size, lastModified };
    },
    async openHead(book, page, bytes, opts): Promise<HeadResource> {
      const { s, src, f } = await locate(book, page),
        bs = await byteSource(s, src, f.entry),
        n = Math.min(bytes, bs.size);
      return {
        ...infoOf(s, f),
        bytes: async () =>
          bs.blob ? bs.blob.slice(0, n).arrayBuffer() : toBuffer(await inMemory(bs, n, opts?.signal)),
      };
    },
    async openRaw(book, page, opts?: OpenOptions): Promise<RawResource> {
      const { s, src, f } = await locate(book, page),
        bs = await byteSource(s, src, f.entry);
      if (opts?.signal?.aborted) throw aborted();
      return {
        name: f.name,
        size: f.entry.size,
        stream: () => bs.stream(0, opts?.signal),
        ...(bs.blob && { blob: bs.blob }),
      };
    },
    async openMedia(book, page, opts?: OpenOptions): Promise<MediaResource> {
      const { s, src, f } = await locate(book, page), // 到这里为止的失败是包文件本身读不到：不带 pack
        info = infoOf(s, f),
        cache = await cacheOf();
      let sliced: Sliced | null = null;
      const pack: PackMediaInfo = {
        size: f.entry.size,
        cache: !!cache,
        ...(f.entry.unsupported ? { unsupported: true as const } : {}),
        unpacked: () => sliced?.reached() ?? 0,
        broken: () => !!sliced?.broken(),
      };
      const tagged = (e: unknown): unknown => (e && typeof e === 'object' ? Object.assign(e, { pack }) : e);
      let bs: ByteSource;
      try {
        bs = await byteSource(s, src, f.entry);
      } catch (e) {
        throw tagged(e);
      }
      if (opts?.signal?.aborted) throw aborted();
      if (bs.blob) return blobMedia(info, typed(bs.blob, info.mime));
      if (!opts?.play && f.entry.size > PACK_LIMITS.peek)
        throw tagged(notReadable('pack entry too big to unpack for a frame'));
      const meta = { name: info.name, ...(info.mime ? { mime: info.mime } : {}) };
      const register = () => {
        sliced = bs.access === 'stream' ? slices.open(s.fp, f.entry.path, bs, cache, !!opts?.play) : null;
        const st = deps.stream.url(sliced?.source ?? bs, meta);
        if (!st) sliced?.release();
        return st;
      };
      let st = register();
      if (!st) throw tagged(notReadable('pack entry needs streaming playback'));
      s.pins++;
      let url = st.url;
      const unpin = once(() => {
        s.pins--;
        evict();
      });
      return {
        ...info,
        pack,
        url() {
          if (!st) {
            st = register(); // release 之后再要：重新登记
            if (st) url = st.url;
          }
          return url;
        },
        release() {
          st?.release();
          st = null;
          sliced?.release();
          unpin();
        },
      };
    },
    async unlock(src, candidates) {
      const s = await sessionOf(src);
      if (!s.reader.index.encrypted) return '';
      if (s.pw != null) return s.pw;
      for (const pw of new Set(candidates))
        if (pw && (await s.reader.checkPassword(pw).catch(() => false))) return (s.pw = pw);
      return null;
    },
    close() {
      for (const s of [...sessions.values()]) shut(s);
    },
  };
}
