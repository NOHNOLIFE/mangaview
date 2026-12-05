// 恢复配对与媒体文件大小后台补全（无 UI）。
import type { Ctx } from '../types/ctx.ts';
import type { Book, DirRef, FileRef, Page, Source } from '../types/model.ts';
import type { ImageResource, ResourceResolver, ScanGroup } from '../types/provider.ts';
import type { Grade, GradeBook } from '../core/match.ts';
import { fileOf, isAvPage } from '../core/model.ts';
import { scan } from '../core/scan.ts';
import { fileIn, fsOf, isStuck } from '../core/handles.ts';
import { newBook, folderSource } from '../core/normalize.ts';
import { allPages, keyOf, isLoose, down, makePage } from '../core/sources.ts';
import { norm, coverName, grade, assign, overlap, digest, isMedia as mediaName } from '../core/match.ts';
import { idle } from '../core/async.ts';
import { books, persist } from '../core/books.ts';
import { expired } from '../core/status.ts';
import { kindsOf } from './criteria.ts';
import { linkBatch, regain } from './relink.ts';
import { isPackName, packVolumes } from '../pack/volumes.ts';
import { joinParts, packFingerprint, packName, packSize, pickPack, samePack } from '../pack/fingerprint.ts';
import { openZip } from '../pack/zip.ts';
import { errName } from '../pack/errors.ts';
import { slicer, queue, onSweep, wake } from './sweep.ts';
import { packChanged } from './refresh.ts';

export interface Candidate extends ScanGroup {
  names: string[];
  hash?: string | null;
  size?: number | null;
  sizes?: Map<string, number>;
}
export interface RestoreSlot {
  book: Book;
  source: Source;
  merged: boolean;
  t: GradeBook;
}
export interface MatchPair extends Grade {
  book: Book;
  source: Source;
  merged: boolean;
  cand: Candidate;
  box?: HTMLInputElement;
}

const gradeCand = (t: GradeBook, c: Candidate): Grade => grade(t, c);

export async function candidates(dir: DirRef, progress?: (n: number) => void): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for await (const g of scan(dir)) {
    out.push({ ...g, names: g.pages.map((p) => p.name) });
    progress?.(out.length);
  }
  return out;
}
const coverFile = (c: { dir?: DirRef; names: readonly string[] }): Promise<File> =>
  fileIn(c.dir as DirRef, coverName(c.names)!);
// 造只含该源的临时书以复用 resolver（不入库）。
export function candCover(
  resolver: ResourceResolver,
  c: { dir?: DirRef; names: readonly string[] },
): Promise<ImageResource> {
  const page = makePage('', coverName(c.names)!);
  return resolver.openImage(newBook({ title: '', sources: [folderSource(c)], pages: [page] }), page);
}
export async function candHash(c: Candidate): Promise<string | null> {
  if (c.hash === undefined)
    try {
      const f = await coverFile(c);
      c.size = f.size;
      c.hash = await digest(f);
    } catch {
      c.hash = null;
    }
  return c.hash;
}
async function candSize(c: Candidate): Promise<number | null> {
  if (c.size === undefined)
    try {
      c.size = (await coverFile(c)).size;
    } catch {
      c.size = null;
    }
  return c.size;
}
export async function candSizes(c: Candidate): Promise<Map<string, number>> {
  if (c.sizes === undefined) {
    const m = new Map<string, number>();
    for (const n of c.names)
      if (mediaName(n))
        try {
          m.set(n, (await fileIn(c.dir as DirRef, n)).size);
        } catch {}
    c.sizes = m;
  }
  return c.sizes;
}
export const sized = (t: GradeBook): boolean => t.pages.some((p) => Number.isFinite(p.size) && mediaName(p.name));
export async function prepare(c: Candidate, t: GradeBook): Promise<void> {
  if (t.fp?.cover?.hash) await candHash(c);
  if (sized(t)) await candSizes(c);
}
export function slotsOf(b: Book, want?: ((title: string | null) => boolean) | null, all = false): RestoreSlot[] {
  // 散图图集无源，恢复时按相对路径逐页找回（pick.ts relocate），不走文件夹配对。
  if (isLoose(b)) return [];
  let ex: boolean | undefined = all;
  // 压缩包源改走 packsBack；先按 want 过滤再算 expired，避免遍历无关书的全部源。
  return b.sources
    .filter(
      (s) =>
        s.locator?.provider !== 'pack' &&
        (!want || want(s.key ? s.title : b.title)) &&
        ((ex ??= expired(b)) || down(b, s)),
    )
    .map((s): RestoreSlot =>
      s.key
        ? {
            book: b,
            source: s,
            merged: true,
            t: {
              title: s.title,
              pages: allPages(b)
                .filter((p) => keyOf(p) === s.key)
                .map((p) => ({ name: fileOf(p), size: p.size })),
              fp: s.fp && { cover: s.fp },
            },
          }
        : { book: b, source: s, merged: false, t: b },
    );
}
export const allSlots = (): RestoreSlot[] => [...books.values()].flatMap((b) => slotsOf(b));
export async function pairs(slots: readonly RestoreSlot[], cands: readonly Candidate[]): Promise<MatchPair[]> {
  const byName = new Map<string, Candidate[]>();
  for (const c of cands) {
    const k = norm(c.title);
    let list = byName.get(k);
    if (!list) byName.set(k, (list = []));
    list.push(c);
  }
  const out: MatchPair[] = [];
  for (const x of slots) {
    const t = x.t,
      named = byName.get(norm(t.title)) || [],
      fp = t.fp?.cover,
      pair = (c: Candidate, g: Grade): MatchPair => ({
        book: x.book,
        source: x.source,
        merged: x.merged,
        cand: c,
        ...g,
      }),
      media = sized(t),
      seen = new Set<Candidate>(named);
    for (const c of named) {
      await prepare(c, t);
      out.push(pair(c, gradeCand(t, c)));
    }
    if (named.some((c) => fp?.hash && c.hash === fp.hash)) continue;
    if (fp?.hash)
      for (const c of cands) {
        if (seen.has(c) || Math.abs(c.names.length - t.pages.length) > Math.max(2, t.pages.length * 0.1)) continue;
        if ((await candSize(c)) !== fp.size) continue;
        await prepare(c, t);
        const g = gradeCand(t, c);
        if (g.level) {
          seen.add(c);
          out.push(pair(c, g));
        }
      }
    // 先按媒体文件名粗筛重合度，命中后再读文件大小。
    if (media) {
      const mine = t.pages.filter((p) => mediaName(p.name)).map((p) => p.name);
      for (const c of cands) {
        if (seen.has(c) || overlap(mine, c.names.filter(mediaName)) < 0.5) continue;
        await prepare(c, t);
        const g = gradeCand(t, c);
        if (g.level) {
          seen.add(c);
          out.push(pair(c, g));
        }
      }
    }
  }
  return out;
}
const isPackSource = (s: Source): boolean => s.locator?.provider === 'pack' && !!s.locator.fingerprint;
export const lostPacks = (list: Iterable<Book> = books.values()): Array<{ book: Book; source: Source }> =>
  [...list].flatMap((b) =>
    b.sources
      .filter((s) => isPackSource(s) && (!s.file?.length || !!s.missing || s.file.some(isStuck)))
      .map((source) => ({ book: b, source })),
  );
export async function packsBack(dir: DirRef, broken?: string[]): Promise<Set<Book>> {
  const lost = lostPacks(),
    done = new Set<Book>();
  if (!lost.length) return done;
  const want = new Set<number>(),
    wantNames = new Set<string>(); // 用于识别同名但损坏的候选包并报错
  for (const x of lost) {
    const fp = x.source.locator!.fingerprint!,
      n = packSize(fp),
      name = packName(fp) ?? x.source.file?.[0]?.name;
    if (n != null) want.add(n);
    if (name) wantNames.add(name.toLowerCase());
  }
  const verify = async (parts: readonly File[], name: string): Promise<boolean> => {
    try {
      const r = await openZip(parts);
      r.close();
      return true;
    } catch (e) {
      const en = errName(e);
      if (en === 'NotReadableError' || en === 'NotFoundError') broken?.push(name);
      return false;
    }
  };
  const found: Array<{ fp: string; refs: FileRef[] }> = [];
  const io = fsOf();
  async function walk(d: DirRef): Promise<void> {
    const files: FileRef[] = [],
      kids: DirRef[] = [];
    try {
      for await (const h of io.values(d))
        if (h.kind === 'directory') kids.push(h);
        else if (isPackName(h.name)) files.push(h);
    } catch {
      return;
    }
    const byName = new Map(files.map((f): [string, FileRef] => [f.name, f]));
    for (const set of packVolumes(files.map((f) => f.name))) {
      if (set.missing.length) continue;
      try {
        const refs = set.parts.map((n) => byName.get(n)!),
          parts = await Promise.all(refs.map((r) => io.getFile(r))),
          size = parts.reduce((n, f) => n + f.size, 0),
          named = wantNames.has(set.name.toLowerCase());
        if (want.has(size)) {
          const fp = await packFingerprint(set.name, joinParts(parts));
          if (lost.some((x) => samePack(fp, x.source.locator!.fingerprint!))) {
            if (await verify(parts, set.name)) found.push({ fp, refs });
            continue;
          }
        }
        if (named) await verify(parts, set.name);
      } catch {}
    }
    for (const k of kids) await walk(k);
  }
  await walk(dir);
  for (const { book, source } of lost) {
    const hit = pickPack(source.locator!.fingerprint!, found, (f) => f.fp);
    if (!hit) continue;
    source.file = [...hit.refs];
    delete source.missing;
    if (hit.fp !== source.locator!.fingerprint) packChanged(source, hit.fp);
    done.add(book);
  }
  for (const b of done) if (books.has(b.id)) await regain(b);
  return done;
}
export async function apply(list: readonly MatchPair[]): Promise<number> {
  const batch = linkBatch();
  for (const p of list) batch.add(p.book, p.cand, p.source);
  return batch.flush();
}
// 导入时自动接回同名同封面的过期书或缺失卷，避免产生重复条目。
export async function autoMatch(group: ScanGroup): Promise<MatchPair[]> {
  const k = norm(group.title),
    slots = [...books.values()].flatMap((b) => slotsOf(b, (x) => norm(x) === k));
  if (!slots.length) return [];
  const c: Candidate = { ...group, names: group.pages.map((p) => p.name) },
    ps: MatchPair[] = [];
  for (const x of slots) {
    if (x.t.fp?.cover?.hash) await candHash(c);
    else if (sized(x.t)) await candSizes(c);
    ps.push({ book: x.book, source: x.source, merged: x.merged, cand: c, ...gradeCand(x.t, c) });
  }
  return assign(ps).filter((p) => p.level === 2);
}
// 后台空闲时补全媒体文件大小；读不到的本次会话不再重试。
export function installSizes(ctx: Pick<Ctx, 'disk' | 'on' | 'resolver'>): void {
  const tried = new WeakSet<Page>(),
    hasMedia = (b: Book): boolean => {
      const k = kindsOf(b); // 按页表缓存：纯图片书不必逐页判断
      return k.has('video') || k.has('audio');
    },
    unsized = (b: Book): boolean =>
      hasMedia(b) && !expired(b) && b.pages.some((p) => isAvPage(p) && !Number.isFinite(p.size) && !tried.has(p));
  let sizing = false,
    resize = false;
  async function sweepSizes(): Promise<void> {
    if (sizing) {
      resize = true;
      return;
    }
    sizing = true;
    resize = false;
    const slice = slicer();
    try {
      for (const b of [...books.values()]) {
        await slice.tick();
        if (!books.has(b.id) || !unsized(b)) continue;
        await ctx.disk.turn();
        if (!books.has(b.id) || !unsized(b)) continue;
        await queue(async () => {
          let n = 0;
          for (const p of b.pages) {
            if (!isAvPage(p) || Number.isFinite(p.size) || tried.has(p)) continue;
            await idle(2000, 50);
            if (!books.has(b.id)) return;
            tried.add(p);
            try {
              p.size = (await ctx.resolver.stat(b, p)).size;
              n++;
            } catch (e) {
              const name = (e as { name?: string } | null)?.name;
              if (name === 'TimeoutError' || name === 'NotAllowedError') break;
            }
          }
          if (n && books.has(b.id)) await persist(b);
        });
        slice.rest();
      }
    } finally {
      sizing = false;
      if (resize) setTimeout(sweepSizes, 800);
    }
  }
  onSweep('sizes', sweepSizes);
  setTimeout(sweepSizes, 4000);
  ctx.on('books', () => wake('sizes'));
}
