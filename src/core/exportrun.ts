// 导出书籍执行（串行写盘、单本失败仅清理本次自建文件并继续下一本，不碰 DOM）。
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

/** core 不 import pack/，由调用方注入 zipWriter。 */
export interface ZipOut {
  add(path: string, size: number, mtime: number, data: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<void>;
  finish(): Promise<{ size: number; head: Uint8Array }>;
}
export interface SliceOut {
  data: Blob;
  start: Seconds;
}
export interface SliceSource {
  readonly size: number;
  readonly blob?: Blob;
  stream(): ReadableStream<Uint8Array>;
}
export type SliceReason = 'format' | 'subtitles' | 'chapters' | 'tracks' | 'error';
export type SliceMedia = (
  src: SliceSource,
  name: string,
  a: Seconds,
  b: Seconds | null,
  signal?: AbortSignal,
) => Promise<SliceOut | SliceReason>;
export interface Uncut {
  path: string;
  reason: SliceReason;
}
export interface ExportJob {
  book: Book;
  name: string;
}
export interface ExportProgress {
  done: number;
  total: number;
  index: number;
  book: Book;
  file: string;
}
export interface ExportDeps {
  dest: WriteFolder;
  form: ExportForm;
  rules: NameRules;
  reader: Pick<ResourceReader, 'openRaw' | 'openText'>;
  zip(sink: WriteSink): ZipOut;
  thumb?(key: string): Promise<{ blob: Blob; w: number; h: number } | null | undefined>;
  version: string;
  pos(book: Book): ReadingAnchor | null;
  now(): EpochMs;
  turn?(): Promise<void>;
  signal?: AbortSignal;
  progress?(p: ExportProgress): void;
  plan?(book: Book): BookPlan;
  slice?: SliceMedia;
}
export interface ExportOutcome {
  book: Book;
  ok: boolean;
  name?: string;
  retried?: true;
  error?: string;
  cancelled?: true;
  skipped: number;
  folder?: WriteFolder;
  pack?: string;
  plan?: BookPlan;
  hib?: HibFile;
  uncut?: Uncut[];
}
export interface ExportResult {
  outcomes: ExportOutcome[];
  cancelled: boolean;
}

const abortError = (): DOMException => new DOMException('', 'AbortError');
const nameOf = (e: unknown): string => (e instanceof Error || e instanceof DOMException ? e.name : 'Error') || 'Error';
const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

export async function exportBooks(jobs: readonly ExportJob[], deps: ExportDeps): Promise<ExportResult> {
  const { signal } = deps,
    plans = jobs.map((j) => deps.plan?.(j.book) ?? planBook(j.book, { rules: deps.rules })),
    used = new Set<string>(),
    outcomes: ExportOutcome[] = [];
  let total = plans.reduce((n, p) => n + planSize(p), 0),
    done = 0;
  const aborted = (): boolean => !!signal?.aborted;
  for (let index = 0; index < jobs.length; index++) {
    const { book } = jobs[index],
      plan = plans[index],
      skipped = plan.skipped,
      base = done;
    let share = planSize(plan);
    if (aborted()) {
      outcomes.push({ book, ok: false, cancelled: true, skipped });
      continue;
    }
    let file = '';
    const tell = (): void => deps.progress?.({ done, total, index, book, file });
    const step = {
      file(path: string, entry?: ExportEntry, size?: number): void {
        file = path;
        // 估计字节替换为实际字节（字幕估计为 0）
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
    // 失败或取消时将本书剩余估计进度结清，避免后续书进度条偏移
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
        return ask === n; // 仅拦截第一个未知候选并异步探测，其余先视为可用使 uniqueName 立即返回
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
  // 顶层创建被系统拒绝时按最严的 windows 规则改写后重试一次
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

interface Cuts {
  at: Map<PageName, Seconds>;
  uncut: Uncut[];
}
export const isRanged = (p: Page): boolean => !!p.ref && (p.a != null || p.b != null) && isAvPage(p);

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

const count = (data: ReadableStream<Uint8Array>, step: Step): ReadableStream<Uint8Array> =>
  data.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, c) {
        step.bytes(chunk.byteLength);
        c.enqueue(chunk);
      },
    }),
  );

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

export type HibPlan = Pick<BookPlan, 'pathOf' | 'subOf'> & { cutOf?(page: PageName): Seconds | null | undefined };
export type HibDeps = Pick<ExportDeps, 'zip' | 'thumb' | 'pos' | 'version' | 'now' | 'signal'>;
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
