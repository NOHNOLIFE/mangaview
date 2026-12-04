// 导出书籍的执行（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §2、§3、§7.1、§11）：按 exportplan.ts 的计划逐本、逐文件串行写到目标文件夹。
// 读经 ResourceReader（openRaw 给页的原始字节，字幕经 openText），写经 types/platform.ts 的 WriteFolder / WriteSink，压缩包经注入的 zip（pack/zipwrite.ts zipWriter）：
// - 文件夹：在目标下建「名字/」，写各文件，最后写 hibako.hib；
// - 压缩包：写「名字.zip」（只存储），再写「名字.zip.hib」（pack 取写出的包头部与大小的 identityOf）。
// 存档是不压缩的 zip 容器（core/hib.ts，同样经注入的 zip 写）：book.json 在前，再是这本书的记忆图（deps.thumb 从缩略图库取，没有的不补截，
// 按内容摘要命名、同一张只放一份；读不到的跳过，不算这本书失败）。
// 重名（目标里已有，或同批已用）经 core/filename.ts uniqueName 加「 (2)」，压缩包与它的 .hib 一起加；建顶层的文件夹 / 包被系统拒绝时，按 windows 规则改写后重试一次。
// 单本失败（读不到、写入被拒）：清掉这本书已写出的部分，记下原因，继续下一本；取消（signal）：中止当前写入并清掉这本书，余下的书记为取消。只删本次自己建的东西。
// 进度按字节：总量先按页记录里的大小估计（没有的按 GUESS_SIZE），打开文件得到实际大小后修正。不碰 DOM。
// 虚拟书里带时间范围的音视频（§5 方案 B、§5.1）：有 deps.slice 时无损剪切成只含范围的新文件（切点为范围起点之前最近的关键帧），配对的字幕经 core/subshift.ts
// 平移后写出，存档里的范围、书签与播放位置减去切点（core/hib.ts cutOf）；剪不了的（格式不支持、带不上的轨道等）退回整文件复制，原因记在 outcome.uncut。
import type { Book, EpochMs, Page, PageName, ReadingAnchor, Seconds } from '../types/model.ts';
import type { WriteFolder, WriteSink } from '../types/platform.ts';
import type { ResourceReader } from '../types/provider.ts';
import type { BookPlan, ExportEntry, ExportForm } from './exportplan.ts';
import type { NameRules } from './filename.ts';
import { PACK_EXT, GUESS_SIZE, planBook, planSize } from './exportplan.ts';
import { fixName, uniqueName } from './filename.ts';
import type { HibFile, HibThumbs } from './hib.ts';
import { buildHib, hibBeside, HIB_BOOK, HIB_NAME, identityOf, keepsOf, noteThumb, thumbPath } from './hib.ts';
import { isAvPage } from './model.ts';
import { shiftSubFile } from './subshift.ts';

/** 压缩包写入（pack/zipwrite.ts ZipWriter 的形状；core 不 import pack/）。 */
export interface ZipOut {
  add(path: string, size: number, mtime: number, data: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<void>;
  finish(): Promise<{ size: number; head: Uint8Array }>;
}
/** 无损剪切的结果：data 为剪好的新文件，start 为切点（新文件的 0 对应原文件的这一时刻，秒）。 */
export interface SliceOut {
  data: Blob;
  start: Seconds;
}
/**
 * 要剪的原文件（形状同 types/provider.ts RawResource）：有 blob（磁盘支撑的 File、包里只存储的条目）时按位置随机读，
 * 没有时经 stream() 的顺序流读（往回读时重开一条），都不整份读进内存。
 */
export interface SliceSource {
  readonly size: number;
  readonly blob?: Blob;
  stream(): ReadableStream<Uint8Array>;
}
/**
 * 剪不了、退回整文件复制的原因：'format' 格式不支持；'subtitles' 带内挂字幕轨；'chapters' 带章节；
 * 'tracks' 有带不上的轨道（音轨的编码不认识、时间码轨等）；'error' 读不出或剪切出错。
 */
export type SliceReason = 'format' | 'subtitles' | 'chapters' | 'tracks' | 'error';
/**
 * 无损剪切带时间范围的媒体（提案 §5 方案 B；实现在 media/slice.ts sliceMedia）：src 为原文件，[a, b] 为范围（b 为 null 到结尾）。
 * 剪不了时返回原因（退回整文件复制）；中止时抛 AbortError，其余错误不抛（返回 'error'）。
 */
export type SliceMedia = (
  src: SliceSource,
  name: string,
  a: Seconds,
  b: Seconds | null,
  signal?: AbortSignal,
) => Promise<SliceOut | SliceReason>;
/** 退回整文件复制的媒体：path 为相对书根的路径。 */
export interface Uncut {
  path: string;
  reason: SliceReason;
}
export interface ExportJob {
  book: Book;
  /** 导出名（已按规则判定、改写过，不含扩展名）。 */
  name: string;
}
export interface ExportProgress {
  /** 已写的字节与估计的总量。 */
  done: number;
  total: number;
  /** 当前的书（jobs 里的序号）与文件（相对书根的路径；写存档时为存档名）。 */
  index: number;
  book: Book;
  file: string;
}
export interface ExportDeps {
  dest: WriteFolder;
  form: ExportForm;
  rules: NameRules;
  reader: Pick<ResourceReader, 'openRaw' | 'openText'>;
  /** 压缩包写入器（压缩包与存档容器都用）。 */
  zip(sink: WriteSink): ZipOut;
  /** 从缩略图库取一张记忆图（键见 core/thumbkeys.ts）；没有为 null / undefined。缺省不带图。 */
  thumb?(key: string): Promise<{ blob: Blob; w: number; h: number } | null | undefined>;
  /** 应用版本（__MV_VERSION__）。 */
  version: string;
  /** 书的阅读位置（mv2:pos:<id>）。 */
  pos(book: Book): ReadingAnchor | null;
  now(): EpochMs;
  /** 每个文件开始前等一下（ctx.disk.turn：让位于正文读图）。 */
  turn?(): Promise<void>;
  signal?: AbortSignal;
  progress?(p: ExportProgress): void;
  /** 已算好的计划（对话框第一步算过的），缺省现算。 */
  plan?(book: Book): BookPlan;
  /** 无损剪切（缺省：带时间范围的媒体整文件复制）。 */
  slice?: SliceMedia;
}
export interface ExportOutcome {
  book: Book;
  ok: boolean;
  /** 实际写出的顶层名字（文件夹名，或不带 .zip 的包名）。 */
  name?: string;
  /** 系统拒绝了原来的名字，按 windows 规则改写后重试成功。 */
  retried?: true;
  /** 失败的原因（错误的 name，如 NotFoundError、NotAllowedError、PasswordError）。 */
  error?: string;
  /** 取消时还没写完（已清掉）或还没开始。 */
  cancelled?: true;
  /** 跳过的页数（找不到的）。 */
  skipped: number;
  /**
   * 成功时写出的位置与内容（启用新文件包用）：folder 为书的文件夹（文件夹形式）或包所在的目标文件夹（压缩包形式），
   * pack 为写出的包文件名（含 .zip，仅压缩包形式）；plan 为这本书的计划（pathOf：旧页名 → 导出后的相对路径）；hib 为写进存档的内容。
   */
  folder?: WriteFolder;
  pack?: string;
  plan?: BookPlan;
  hib?: HibFile;
  /** 有 deps.slice 时，带时间范围却退回整文件复制的媒体与原因（结果里说明；没有这类文件时不出现）。 */
  uncut?: Uncut[];
}
export interface ExportResult {
  outcomes: ExportOutcome[];
  cancelled: boolean;
}

const abortError = (): DOMException => new DOMException('', 'AbortError');
const nameOf = (e: unknown): string => (e instanceof Error || e instanceof DOMException ? e.name : 'Error') || 'Error';
const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

/** 逐本导出。不抛错（除了调用方传错参数）：每本的结果在 outcomes 里。 */
export async function exportBooks(jobs: readonly ExportJob[], deps: ExportDeps): Promise<ExportResult> {
  const { signal } = deps,
    plans = jobs.map((j) => deps.plan?.(j.book) ?? planBook(j.book, { rules: deps.rules })),
    used = new Set<string>(), // 本批已用的顶层名字（不分大小写，含扩展名）
    outcomes: ExportOutcome[] = [];
  let total = plans.reduce((n, p) => n + planSize(p), 0),
    done = 0;
  const aborted = (): boolean => !!signal?.aborted;
  for (let index = 0; index < jobs.length; index++) {
    const { book } = jobs[index],
      plan = plans[index],
      skipped = plan.skipped,
      base = done;
    let share = planSize(plan); // 这本书的份额：随实际大小修正
    if (aborted()) {
      outcomes.push({ book, ok: false, cancelled: true, skipped });
      continue;
    }
    let file = '';
    const tell = (): void => deps.progress?.({ done, total, index, book, file });
    const step = {
      file(path: string, entry?: ExportEntry, size?: number): void {
        file = path;
        // 估计换成实际大小：总量与这本书的份额随之修正（字幕的估计为 0）。
        if (entry && size != null) {
          const fix = size - (entry.sub != null ? 0 : (entry.size ?? GUESS_SIZE));
          total += fix;
          share += fix;
        }
        tell();
      },
      bytes(n: number): void {
        done += n;
        tell();
      },
    };
    try {
      const out = await writeBook(jobs[index], plan, deps, used, step);
      outcomes.push({
        book,
        ok: true,
        name: out.name,
        ...(out.retried && { retried: true as const }),
        skipped,
        folder: out.folder,
        ...(out.pack && { pack: out.pack }),
        plan,
        hib: out.hib,
        ...(out.uncut.length && { uncut: out.uncut }),
      });
    } catch (e) {
      const cancelled = aborted() || nameOf(e) === 'AbortError';
      outcomes.push({ book, ok: false, skipped, ...(cancelled ? { cancelled: true as const } : { error: nameOf(e) }) });
    }
    // 这本书的进度按它的份额结清（失败、取消时跳过余下的部分）。
    if (done < base + share) {
      done = base + share;
      tell();
    }
  }
  return { outcomes, cancelled: aborted() };
}

interface Step {
  file(path: string, entry?: ExportEntry, size?: number): void;
  bytes(n: number): void;
}

// 不被占用的顶层名字：同批已用的与目标里已有的都跳过；压缩包与它的 .hib 一起看。按 uniqueName 的顺序逐个试（每轮只问一个新的候选）。
async function freeName(name: string, form: ExportForm, dest: WriteFolder, used: ReadonlySet<string>): Promise<string> {
  const ext = form === 'cbz' ? PACK_EXT : '',
    known = new Map<string, boolean>();
  const busy = async (full: string): Promise<boolean> =>
    used.has(full.toLowerCase()) ||
    (await dest.has(full)) ||
    (form === 'cbz' && (used.has(hibBeside(full).toLowerCase()) || (await dest.has(hibBeside(full)))));
  for (;;) {
    let ask: string | null = null;
    const pick = uniqueName(
      name,
      (n) => {
        if (known.has(n)) return known.get(n)!;
        ask ??= n;
        return ask === n; // 只问第一个没问过的候选；之后的先当作空闲，让 uniqueName 结束
      },
      ext,
    );
    if (ask == null) return pick.slice(0, pick.length - ext.length);
    known.set(ask, await busy(ask));
  }
}

async function writeBook(
  job: ExportJob,
  plan: BookPlan,
  deps: ExportDeps,
  used: Set<string>,
  step: Step,
): Promise<{ name: string; retried: boolean; folder: WriteFolder; pack?: string; hib: HibFile; uncut: Uncut[] }> {
  const { dest, form } = deps,
    cuts: Cuts = { at: new Map(), uncut: [] },
    hibPlan: HibPlan = { pathOf: plan.pathOf, subOf: plan.subOf, cutOf: (p) => cuts.at.get(p) };
  let name = await freeName(job.name, form, dest, used),
    retried = false;
  // 建顶层：被系统拒绝（名字不合法）时按 windows 规则改写后重试一次。
  const top = async <T>(make: (n: string) => Promise<T>): Promise<T> => {
    try {
      return await make(name);
    } catch (e) {
      const fixed = fixName(job.name, 'windows').name;
      if (deps.signal?.aborted || nameOf(e) === 'AbortError' || fixed === job.name) throw e;
      name = await freeName(fixed, form, dest, used);
      retried = true;
      return make(name);
    }
  };
  if (form === 'folder') {
    const root = await top((n) => dest.folder(n));
    used.add(name.toLowerCase());
    try {
      const hib = await writeFolder(job.book, plan, hibPlan, root, deps, step, cuts);
      return { name, retried, folder: root, hib, uncut: cuts.uncut };
    } catch (e) {
      await dest.remove(name).catch(() => {});
      throw e;
    }
  } else {
    const sink = await top((n) => dest.create(n + PACK_EXT)),
      full = name + PACK_EXT;
    used.add(full.toLowerCase()).add(hibBeside(full).toLowerCase());
    let closed = false,
      hib = false;
    try {
      const zip = deps.zip(sink);
      for (const e of plan.entries) {
        const got = await open(job.book, e, deps, step, cuts);
        if (got) await zip.add(e.path, got.size, got.mtime, count(got.data, step), deps.signal);
      }
      checkAbort(deps.signal);
      const out = await zip.finish();
      closed = true;
      const pack = await identityOf(out.head, out.size);
      step.file(hibBeside(full));
      hib = true;
      const written = await writeHib(dest, hibBeside(full), job.book, hibPlan, deps, pack);
      return { name, retried, folder: dest, pack: full, hib: written, uncut: cuts.uncut };
    } catch (e) {
      if (!closed) await sink.abort().catch(() => {});
      else await dest.remove(full).catch(() => {});
      if (hib) await dest.remove(hibBeside(full)).catch(() => {});
      throw e;
    }
  }
}

const checkAbort = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw abortError();
};

// 一本书里剪了的页（页名 → 切点）与退回整文件复制的媒体。
interface Cuts {
  at: Map<PageName, Seconds>;
  uncut: Uncut[];
}
/** 要剪的页：虚拟书里带时间范围的音视频。 */
export const isRanged = (p: Page): boolean => !!p.ref && (p.a != null || p.b != null) && isAvPage(p);

// 打开一条：页给原始字节的流（带时间范围的音视频先试无损剪切），字幕读成字节（小文件；页剪了时平移）。找不到的字幕为 null（跳过，不算这本书失败）。
async function open(
  book: Book,
  e: ExportEntry,
  deps: ExportDeps,
  step: Step,
  cuts: Cuts,
): Promise<{ data: ReadableStream<Uint8Array>; size: number; mtime: number } | null> {
  checkAbort(deps.signal);
  await deps.turn?.();
  checkAbort(deps.signal);
  const mtime = e.page.lastModified ?? deps.now();
  if (e.sub != null) {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      const text = await deps.reader.openText(book, e.page, { kind: 'sub', file: e.sub }, { signal: deps.signal });
      if (!text) return null;
      bytes = new Uint8Array(await text.bytes());
    } catch (err) {
      if (nameOf(err) === 'NotFoundError') return null;
      throw err;
    }
    const cut = cuts.at.get(e.page.name);
    if (cut != null) bytes = shiftSubFile(bytes, e.sub, { start: cut, end: e.page.b ?? null }) ?? bytes;
    step.file(e.path, e, bytes.byteLength);
    return { data: new Blob([bytes]).stream(), size: bytes.byteLength, mtime };
  }
  const raw = await deps.reader.openRaw(book, e.page, { signal: deps.signal });
  if (deps.slice && isRanged(e.page)) {
    step.file(e.path);
    const got = await deps.slice(raw, raw.name, e.page.a ?? 0, e.page.b ?? null, deps.signal);
    checkAbort(deps.signal);
    if (typeof got !== 'string') {
      cuts.at.set(e.page.name, got.start);
      step.file(e.path, e, got.data.size);
      return { data: got.data.stream(), size: got.data.size, mtime };
    }
    cuts.uncut.push({ path: e.path, reason: got });
  }
  step.file(e.path, e, raw.size);
  return { data: raw.stream(), size: raw.size, mtime };
}

// 数着流过的字节（进度）。
const count = (data: ReadableStream<Uint8Array>, step: Step): ReadableStream<Uint8Array> =>
  data.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, c) {
        step.bytes(chunk.byteLength);
        c.enqueue(chunk);
      },
    }),
  );

// 把流写进 sink：中止或出错时 abort sink（不留半截文件）并取消读取；全部写完才 close。
async function pump(data: ReadableStream<Uint8Array>, sink: WriteSink, signal?: AbortSignal): Promise<void> {
  const reader = data.getReader();
  const stop = (): void => void reader.cancel().catch(() => {});
  signal?.addEventListener('abort', stop);
  try {
    for (;;) {
      checkAbort(signal);
      const { done, value } = await reader.read();
      checkAbort(signal); // 中止时 cancel 让 read 以 done 结束：不能当作写完
      if (done) break;
      await sink.write(value);
    }
  } catch (e) {
    await sink.abort().catch(() => {});
    stop();
    throw e;
  } finally {
    signal?.removeEventListener('abort', stop);
  }
  await sink.close();
}

function hibOf(book: Book, plan: HibPlan, deps: HibDeps, thumbs: HibThumbs, pack?: string): HibFile {
  const hib = buildHib(book, {
    pathOf: plan.pathOf,
    subOf: plan.subOf,
    ...(plan.cutOf && { cutOf: plan.cutOf }),
    pos: deps.pos(book),
    version: deps.version,
    now: deps.now(),
    thumbs,
    ...(pack && { pack }),
  });
  return hib;
}

// 这本书的记忆图：容器内路径 → 图，以及 book.json 里的引用。
async function keepsakes(
  book: Book,
  plan: HibPlan,
  deps: HibDeps,
): Promise<{ thumbs: HibThumbs; files: Map<string, Blob> }> {
  const thumbs: HibThumbs = {},
    files = new Map<string, Blob>();
  if (!deps.thumb) return { thumbs, files };
  for (const ref of keepsOf(book, plan.pathOf)) {
    checkAbort(deps.signal);
    const rec = await deps.thumb(ref.key).catch(() => null);
    if (!rec?.blob || !(rec.w > 0) || !(rec.h > 0)) continue;
    const img = await thumbPath(rec.blob);
    if (!files.has(img)) files.set(img, rec.blob);
    noteThumb(thumbs, ref, { img, w: rec.w, h: rec.h }, book, plan.pathOf);
  }
  return { thumbs, files };
}

/** writeHib 用到的计划部分：页名 → 相对书根的路径，字幕改名；导出时剪了的页的切点（core/hib.ts BuildHibOptions.cutOf，缺省都没剪）。 */
export type HibPlan = Pick<BookPlan, 'pathOf' | 'subOf'> & { cutOf?(page: PageName): Seconds | null | undefined };
/** writeHib 用到的依赖。 */
export type HibDeps = Pick<ExportDeps, 'zip' | 'thumb' | 'pos' | 'version' | 'now' | 'signal'>;
/**
 * 写存档容器（book.json 在前，记忆图在后）到 dir 下的 name，返回写进去的内容；出错或中止时 abort sink，不留半截文件。
 * 导出与随书存档（shelf/bookhib.ts）共用；pack 仅包旁的存档。
 */
export async function writeHib(
  dir: WriteFolder,
  name: string,
  book: Book,
  plan: HibPlan,
  deps: HibDeps,
  pack?: string,
): Promise<HibFile> {
  const { thumbs, files } = await keepsakes(book, plan, deps);
  checkAbort(deps.signal);
  const sink = await dir.create(name);
  try {
    const zip = deps.zip(sink),
      now = deps.now(),
      hib = hibOf(book, plan, deps, thumbs, pack),
      json = encode(JSON.stringify(hib, null, 2));
    await zip.add(HIB_BOOK, json.byteLength, now, new Blob([json]).stream(), deps.signal);
    for (const [path, blob] of files) await zip.add(path, blob.size, now, blob.stream(), deps.signal);
    checkAbort(deps.signal);
    await zip.finish();
    return hib;
  } catch (e) {
    await sink.abort().catch(() => {});
    throw e;
  }
}

async function writeFolder(
  book: Book,
  plan: BookPlan,
  hibPlan: HibPlan,
  root: WriteFolder,
  deps: ExportDeps,
  step: Step,
  cuts: Cuts,
): Promise<HibFile> {
  const dirs = new Map<string, Promise<WriteFolder>>([['', Promise.resolve(root)]]);
  const dirOf = (path: string): Promise<WriteFolder> => {
    let d = dirs.get(path);
    if (!d) {
      const i = path.lastIndexOf('/');
      d = dirOf(i < 0 ? '' : path.slice(0, i)).then((up) => up.folder(i < 0 ? path : path.slice(i + 1)));
      dirs.set(path, d);
    }
    return d;
  };
  for (const e of plan.entries) {
    const i = e.path.lastIndexOf('/'),
      dir = await dirOf(i < 0 ? '' : e.path.slice(0, i)),
      got = await open(book, e, deps, step, cuts);
    if (!got) continue;
    const sink = await dir.create(i < 0 ? e.path : e.path.slice(i + 1));
    await pump(count(got.data, step), sink, deps.signal);
  }
  step.file(HIB_NAME);
  return writeHib(root, HIB_NAME, book, hibPlan, deps);
}
