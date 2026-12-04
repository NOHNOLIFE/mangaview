// 恢复的配对：扫描所选文件夹得到候选，与待恢复的槽（过期书的源、暂时找不到的卷）按名称、封面摘要、媒体文件大小配对，
// 并把配对接回原记录；普通「添加文件夹」时的自动接回（autoMatch）；含媒体的书在后台记下各媒体文件的精确大小（installSizes）。
// 压缩包源不按名称与封面配对：恢复时在所选文件夹里按包的身份（头部 64KB 摘要 + 大小，不看文件名）找回包文件，接回 source.file（packsBack）。
// 不含界面，流程与对话框见 restore.ts。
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
// 候选文件夹（还不是书）的封面图片：造一本只含这个文件夹一个源的临时书（不入库），好经 resolver 读取（resolver 只看源的 dir 与页名）。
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
// 候选文件夹里媒体文件的大小（只读文件元数据），供按「文件名 + 大小」比较；只在记录里有已知大小的媒体文件时才读。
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
// 比较前备好候选的数据：t 有封面摘要就算候选的摘要，有已知大小的媒体文件就读候选的媒体大小。
export async function prepare(c: Candidate, t: GradeBook): Promise<void> {
  if (t.fp?.cover?.hash) await candHash(c);
  if (sized(t)) await candSizes(c);
}
// 槽：{book,source,merged,t}，t 是供 grade 比较的 {title,pages,fp}。
// want(title)：只要名称相符的槽（普通导入时用，避免为大量无关的书构造比较对象）；all：不论是否缺失（定位原文件）。
export function slotsOf(b: Book, want?: ((title: string | null) => boolean) | null, all = false): RestoreSlot[] {
  // 散图图集没有源，不按文件夹匹配：它的恢复是按相对目录 + 文件名逐页找回（restore.ts → pick.ts relocate）。
  if (isLoose(b)) return [];
  let ex: boolean | undefined = all;
  // 压缩包源只按包指纹找回（packsBack），不与文件夹配对。 // 名称不符的先剔除，过期与否（遍历全部源）只在有名称相符的源时才算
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
    // 含媒体的书：文件夹改名且首个文件对不上时，按媒体的「文件名 + 大小」重合度找（先按文件名粗筛，再读候选的媒体文件大小）。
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
// ---- 压缩包：按包指纹找回包文件 ----
const isPackSource = (s: Source): boolean => s.locator?.provider === 'pack' && !!s.locator.fingerprint;
/** 找不到包文件的压缩包源：没有包文件句柄（备份导入后）、刷新时找不到，或句柄失效 / 卡住。 */
export const lostPacks = (list: Iterable<Book> = books.values()): Array<{ book: Book; source: Source }> =>
  [...list].flatMap((b) =>
    b.sources
      .filter((s) => isPackSource(s) && (!s.file?.length || !!s.missing || s.file.some(isStuck)))
      .map((source) => ({ book: b, source })),
  );
/**
 * 在所选文件夹里（递归）按包的身份（摘要 + 大小，src/pack/fingerprint.ts samePack）找回失效的压缩包源（全部书，不只当前这本），接回 source.file（分卷按卷序）；
 * 同一文件夹里的分卷成组（名称取 volumes.ts 的逻辑名），缺卷的不算。只读文件元数据，大小对上的才读头部 64KB 算摘要，命中后经 openZip 校验包结构完好再接回；
 * 改了名的包同样找回，多个都对上时取文件名相同的（pickPack）。找回的包指纹与记的不同（改了名）时经 packChanged 写回新指纹。
 * 遇到损坏的候选包（身份匹配但校验失败，或与失效包同名但校验失败）不接回，并把包名记入 broken。返回接回了的书（已整理保存）。
 */
export async function packsBack(dir: DirRef, broken?: string[]): Promise<Set<Book>> {
  const lost = lostPacks(),
    done = new Set<Book>();
  if (!lost.length) return done;
  const want = new Set<number>(), // 大小
    wantNames = new Set<string>(); // 失效包的文件名（小写），用于识别同名的损坏包并给出提示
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
  const found: Array<{ fp: string; refs: FileRef[] }> = []; // 包指纹与包文件（按卷序）
  const io = fsOf();
  async function walk(d: DirRef): Promise<void> {
    const files: FileRef[] = [],
      kids: DirRef[] = [];
    try {
      for await (const h of io.values(d))
        if (h.kind === 'directory') kids.push(h);
        else if (isPackName(h.name)) files.push(h);
    } catch {
      return; // 读不了的文件夹跳过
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
      } catch {
        // 读不了的包跳过
      }
    }
    for (const k of kids) await walk(k);
  }
  await walk(dir);
  for (const { book, source } of lost) {
    const hit = pickPack(source.locator!.fingerprint!, found, (f) => f.fp);
    if (!hit) continue;
    source.file = [...hit.refs];
    delete source.missing;
    if (hit.fp !== source.locator!.fingerprint) packChanged(source, hit.fp); // 改了名：写回新指纹（含新文件名）
    done.add(book);
  }
  for (const b of done) if (books.has(b.id)) await regain(b);
  return done;
}
// 把配对按书分组接回，每本书只排序保存一次。返回恢复的书数。
export async function apply(list: readonly MatchPair[]): Promise<number> {
  const batch = linkBatch();
  for (const p of list) batch.add(p.book, p.cand, p.source);
  return batch.flush();
}
// 普通“添加文件夹”时：同名且封面摘要一致的过期书或缺失的卷直接接回原记录，避免产生重复条目。返回可自动接回的配对。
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
// ---- 媒体文件的大小：含媒体的书记下各媒体文件的精确大小（page.size，只读文件元数据，不读内容），恢复时按「文件名 + 大小」比较。
// 后台空闲时逐个读取，不阻塞导入；读不到的本次会话不再重试。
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
