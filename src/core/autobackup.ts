// 自动备份调度与代际图索引管理（不碰 DOM 与平台，可在 Node 单测）。
import type { BackupImageEntry, ThumbRecord } from '../types/model.ts';
import type { BackupFolder } from '../types/platform.ts';
import { idle } from './async.ts';
import { imageName, imageSum } from './backup.ts';
import { isKeepsake } from './thumbkeys.ts';

export type AutoKind = 'latest' | 'day' | 'upgrade' | 'restore' | 'clear' | 'shrink';
export type AutoLevel = 'soon' | 'late';
export const LATEST = 'latest.json',
  KEEP_DAYS = 14,
  KEEP_EVENTS = 5,
  QUIET = 60_000,
  SOON = 5 * 60_000,
  LATE = 30 * 60_000;

const pad = (n: number) => String(n).padStart(2, '0');
export function fileName(kind: AutoKind, at: number): string {
  const d = new Date(at),
    day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (kind === 'latest') return LATEST;
  if (kind === 'day') return `day-${day}.json`;
  return `${kind}-${day.replace(/-/g, '')}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.json`;
}
const NAME = /^(day|upgrade|restore|clear|shrink)-\d{4}-?\d{2}-?\d{2}(?:-\d{6})?\.json$/;
export function kindOf(name: string): AutoKind | null {
  if (name === LATEST) return 'latest';
  const m = NAME.exec(name);
  return m ? (m[1] as AutoKind) : null;
}
export function prune(names: readonly string[]): string[] {
  const by = new Map<AutoKind, string[]>();
  for (const n of names) {
    const k = kindOf(n);
    if (k && k !== 'latest') by.set(k, [...(by.get(k) ?? []), n]);
  }
  return [...by].flatMap(([k, list]) =>
    list
      .sort()
      .reverse()
      .slice(k === 'day' ? KEEP_DAYS : KEEP_EVENTS),
  );
}
/** build 把 exported、version、count 写在 storage 之前，列备份时只需读前 2KB。 */
export interface Peek {
  exported: number;
  count: number | null;
  version: string | null;
}
export const HEAD = 2048;
export function peek(head: string): Peek | null {
  if (!/^\{"app":"MangaView"/.test(head)) return null;
  const exported = Date.parse(/"exported":"([^"]+)"/.exec(head)?.[1] ?? ''),
    count = /"count":(\d+)/.exec(head)?.[1],
    version = /"version":"([^"]+)"/.exec(head)?.[1];
  return {
    exported: Number.isFinite(exported) ? exported : NaN,
    count: count ? Number(count) : null,
    version: version ?? null,
  };
}
export const shrunk = (before: number, now: number): boolean => before >= 10 && now < before / 2;

export const INDEX = 'index.json';
interface KeyEntry {
  s: string;
  n: number;
  w: number;
  h: number;
  t: string;
}
interface SumEntry {
  a: number;
  b: number;
  f: string;
}
export interface ImageIndex {
  v: 1;
  gen: number;
  keys: Record<string, KeyEntry>;
  sums: Record<string, SumEntry>;
  files: Record<string, number>;
}
const SUM_RE = /^[0-9a-f]{32}$/;
const fresh = (): ImageIndex => ({ v: 1, gen: 0, keys: {}, sums: {}, files: {} });
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function readIndex(text: string): ImageIndex | null {
  try {
    const v = JSON.parse(text) as ImageIndex;
    return isRec(v) &&
      v.v === 1 &&
      Number.isInteger(v.gen) &&
      isRec(v.keys) &&
      isRec(v.sums) &&
      isRec(v.files) &&
      Object.values(v.keys).every((e) => isRec(e) && typeof e.s === 'string' && SUM_RE.test(e.s)) &&
      Object.values(v.sums).every(
        (s) => isRec(s) && Number.isInteger(s.a) && Number.isInteger(s.b) && typeof s.f === 'string',
      )
      ? v
      : null;
  } catch {
    return null;
  }
}
export interface ThumbSource {
  getAllKeys(): Promise<string[]>;
  get(key: string): Promise<ThumbRecord | undefined>;
}
export function unused(idx: ImageIndex, names: readonly string[]): string[] {
  const gens = names.flatMap((n) => (Number.isInteger(idx.files[n]) ? [idx.files[n]] : []));
  return Object.entries(idx.sums)
    .filter(([, s]) => !gens.some((g) => g >= s.a && g <= s.b))
    .map(([sum]) => sum);
}

export interface AutoEntry {
  name: string;
  kind: AutoKind;
  at: number;
  size: number;
}

export interface AutoDeps {
  folder(): Promise<BackupFolder | null>;
  images?(): Promise<BackupFolder | null>;
  thumbs?: ThumbSource;
  build(images?: BackupImageEntry[]): Promise<{ blob: Blob; count: number }>;
  enabled(): boolean;
  idle?: () => Promise<void>;
  now?: () => number;
  written?: () => void;
}
export interface AutoBackup {
  touch(level: AutoLevel): void;
  changed(key: string): void;
  flush(): Promise<void>;
  run(): Promise<boolean>;
  snapshot(kind: 'restore' | 'clear'): Promise<void>;
  upgrade(version: string): Promise<void>;
  list(): Promise<AutoEntry[]>;
  peek(name: string): Promise<Peek | null>;
  read(name: string): Promise<File | null>;
  pending(): boolean;
  cancel(): void;
}

export function createAutoBackup(deps: AutoDeps): AutoBackup {
  const now = deps.now ?? Date.now,
    wait = deps.idle ?? (() => idle());
  let dirty: AutoLevel | null = null,
    first = 0,
    timer: ReturnType<typeof setTimeout> | undefined,
    chain: Promise<unknown> = Promise.resolve();
  const touched = new Set<string>();
  // 定时、flush 与 snapshot 共用串行链，防止并发写互相覆盖
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn, fn);
    chain = p.catch(() => {});
    return p;
  };
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  function schedule(): void {
    if (!dirty) return;
    const t = now(),
      at = dirty === 'soon' ? Math.min(t + QUIET, first + SOON) : first + LATE;
    cancel();
    timer = setTimeout(() => void api.flush(), Math.max(0, at - t));
  }
  async function peekFile(f: File | null): Promise<Peek | null> {
    return f ? peek(await f.slice(0, HEAD).text()) : null;
  }
  interface Images {
    dir: BackupFolder;
    idx: ImageIndex;
  }
  async function loadIndex(imgs: BackupFolder, dir: BackupFolder): Promise<ImageIndex> {
    const f = await imgs.read(INDEX);
    const idx = f && readIndex(await f.text());
    if (idx) return idx;
    const out = fresh(),
      list = (await dir.list()).filter((e) => kindOf(e.name)).sort((a, b) => a.modified - b.modified);
    for (const e of list) {
      let refs: unknown;
      try {
        refs = (JSON.parse(await ((await dir.read(e.name)) as File).text()) as { images?: unknown }).images;
      } catch {}
      if (!Array.isArray(refs)) continue;
      const g = ++out.gen;
      out.files[e.name] = g;
      for (const r of refs as Array<Partial<BackupImageEntry>>) {
        if (typeof r?.sum !== 'string') continue;
        const s = out.sums[r.sum];
        if (s) s.b = g;
        else out.sums[r.sum] = { a: g, b: g, f: imageName(r.sum, r.type ?? 'image/webp') };
      }
      await wait();
    }
    return out;
  }
  async function images(dir: BackupFolder): Promise<Images | null> {
    const imgs = deps.thumbs && (await deps.images?.());
    return imgs ? { dir: imgs, idx: await loadIndex(imgs, dir) } : null;
  }
  async function sync(im: Images, src: ThumbSource): Promise<BackupImageEntry[]> {
    const { idx, dir: imgs } = im,
      g = ++idx.gen,
      seen = new Set(touched),
      keys = (await src.getAllKeys()).filter(isKeepsake).sort(),
      live = new Set(keys),
      refs: BackupImageEntry[] = [];
    touched.clear();
    try {
      for (const k of Object.keys(idx.keys)) if (!live.has(k)) delete idx.keys[k];
      for (let i = 0; i < keys.length; i += 32) {
        const batch = keys.slice(i, i + 32),
          recs = await Promise.all(batch.map((k) => src.get(k)));
        let work = false;
        for (let j = 0; j < batch.length; j++) {
          const key = batch[j],
            rec = recs[j];
          if (!(rec?.blob instanceof Blob)) {
            delete idx.keys[key];
            continue;
          }
          const type = rec.blob.type || 'image/webp';
          let e = idx.keys[key];
          if (
            !e ||
            !idx.sums[e.s] ||
            seen.has(key) ||
            e.n !== rec.blob.size ||
            e.w !== rec.w ||
            e.h !== rec.h ||
            e.t !== type
          ) {
            const sum = await imageSum(rec.blob),
              name = imageName(sum, type);
            if (!idx.sums[sum] && !(await imgs.read(name))) await imgs.write(name, rec.blob);
            e = idx.keys[key] = { s: sum, n: rec.blob.size, w: rec.w, h: rec.h, t: type };
            work = true;
          }
          const s = idx.sums[e.s];
          if (s) s.b = g;
          else idx.sums[e.s] = { a: g, b: g, f: imageName(e.s, e.t) };
          refs.push({ key, sum: e.s, w: e.w, h: e.h, type: e.t });
        }
        if (work) await wait(); // 读过图、算过摘要：让一让
      }
    } catch (err) {
      for (const k of seen) touched.add(k);
      throw err;
    }
    return refs;
  }
  const saveIndex = (im: Images) =>
    im.dir.write(INDEX, new Blob([JSON.stringify(im.idx)], { type: 'application/json' }));
  async function generate(dir: BackupFolder): Promise<{ blob: Blob; count: number; im: Images | null }> {
    const im = await images(dir);
    const refs = im && deps.thumbs ? await sync(im, deps.thumbs) : undefined;
    return { ...(await deps.build(refs)), im };
  }
  async function sweep(dir: BackupFolder, im: Images | null): Promise<void> {
    if (!im) return;
    const names = (await dir.list()).map((e) => e.name),
      { idx } = im;
    let edits = false;
    for (const n of Object.keys(idx.files))
      if (!names.includes(n)) {
        delete idx.files[n];
        edits = true;
      }
    for (const sum of unused(idx, names)) {
      await im.dir.remove(idx.sums[sum].f).catch(() => {});
      delete idx.sums[sum];
      edits = true;
    }
    if (edits) await saveIndex(im);
  }
  async function rotate(dir: BackupFolder, im: Images | null, names?: string[]): Promise<void> {
    for (const n of prune(names ?? (await dir.list()).map((e) => e.name))) await dir.remove(n).catch(() => {});
    await sweep(dir, im);
  }

  async function write(): Promise<boolean> {
    const dir = await deps.folder();
    if (!dir) return false;
    await wait();
    const { blob, count, im } = await generate(dir),
      old = await dir.read(LATEST),
      before = await peekFile(old).catch(() => null),
      t = now();
    if (!old && !count) return true; // 还没有书，也没有旧备份：不必写空的
    const names = (await dir.list()).map((e) => e.name),
      day = fileName('day', t),
      shrink = old && before?.count != null && shrunk(before.count, count) ? fileName('shrink', t) : null;
    // 先记下各文件是哪一代再写（写到一半中断时，索引只会多认引用、不会让图被误删）。
    if (im) {
      const files = im.idx.files;
      if (shrink && files[LATEST] != null) files[shrink] = files[LATEST];
      files[LATEST] = im.idx.gen;
      if (!names.includes(day)) files[day] = im.idx.gen;
      await saveIndex(im);
    }
    if (shrink && old) {
      await dir.write(shrink, old);
      names.push(shrink);
    }
    await dir.write(LATEST, blob);
    if (!names.includes(day)) {
      await dir.write(day, blob);
      names.push(day);
    }
    if (!names.includes(LATEST)) names.push(LATEST);
    await rotate(dir, im, names);
    deps.written?.();
    return true;
  }
  const api: AutoBackup = {
    touch(level) {
      if (!deps.enabled()) return;
      if (!dirty) first = now();
      if (dirty !== 'soon') dirty = level;
      schedule();
    },
    flush() {
      if (!dirty) return Promise.resolve();
      cancel();
      return api.run().then(
        () => {},
        () => {},
      );
    },
    run() {
      const level = dirty;
      dirty = null;
      cancel();
      return serial(write).then(
        (ok) => {
          if (!ok && level) api.touch(level); // 位置暂不可用：留着，下次有改动或 flush 时再试
          return ok;
        },
        (e) => {
          if (level) api.touch(level);
          throw e;
        },
      );
    },
    changed(key) {
      if (isKeepsake(key)) touched.add(key);
    },
    snapshot(kind) {
      return serial(async () => {
        const dir = await deps.folder();
        if (!dir) return;
        const { blob, count, im } = await generate(dir);
        if (!count) return;
        const name = fileName(kind, now());
        if (im) {
          im.idx.files[name] = im.idx.gen;
          await saveIndex(im);
        }
        await dir.write(name, blob);
        await rotate(dir, im);
        deps.written?.();
      });
    },
    async upgrade(version) {
      const dir = await deps.folder();
      if (!dir) return;
      const old = await dir.read(LATEST),
        p = await peekFile(old).catch(() => null);
      if (!old || !p || p.version === version) return;
      await serial(async () => {
        const name = fileName('upgrade', now()),
          im = await images(dir);
        if (im && im.idx.files[LATEST] != null) {
          im.idx.files[name] = im.idx.files[LATEST]; // 继承旧 latest 的代际，避免误删引用图
          await saveIndex(im);
        }
        await dir.write(name, old);
      });
      await api.run();
    },
    async list() {
      const dir = await deps.folder();
      if (!dir) return [];
      return (await dir.list())
        .flatMap((e) => {
          const kind = kindOf(e.name);
          return kind ? [{ name: e.name, kind, at: e.modified, size: e.size }] : [];
        })
        .sort((a, b) => (a.kind === 'latest' ? -1 : b.kind === 'latest' ? 1 : b.at - a.at));
    },
    async peek(name) {
      return peekFile(await api.read(name)).catch(() => null);
    },
    async read(name) {
      return (await deps.folder())?.read(name) ?? null;
    },
    pending: () => !!dirty,
    cancel() {
      dirty = null;
      cancel();
    },
  };
  return api;
}
