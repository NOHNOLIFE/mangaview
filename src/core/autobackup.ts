// 自动备份的规则与调度（不碰 DOM、不直接碰平台；文件夹与生成备份经参数注入，可在 Node 里单测）。规则见 {HiBako_H}/pwa/docs/guide/engineering/data.md「自动备份」。
// - 文件在存储位置的 backups/auto/ 下（DataDirHost.backups()）：latest.json 持续更新；每天第一次写时另存 day-YYYY-MM-DD.json（保留最近 KEEP_DAYS 份）；
//   升级、导入（restore）、清除全部数据之前与书的数量骤减时各存一份 <kind>-YYYYMMDD-HHmmss.json（每种保留最近 KEEP_EVENTS 份）。只轮换这些名字，别的文件不动。
// - 时机：touch('soon')（书目集合、书签、标签、设置等用户数据）停 QUIET 无改动即写，持续改动时最迟 SOON；
//   touch('late')（阅读 / 播放位置、扫描得到的派生数据）最迟 LATE；flush() 有未写的改动就立刻写（切到后台、关闭时）。
// - 数量骤减：新备份的书比 latest.json 少一半以上（原来至少 10 本）时，先把旧的 latest 另存为 shrink-*，再覆盖，坏数据不会冲掉好备份。
// - 记忆图（core/thumbkeys.ts）：按内容摘要写在 backups/images/<摘要>.webp（已有的不再写），备份文件的 images 里按摘要引用（core/backup.ts）。
//   索引 images/index.json 记下每个键上次的摘要与指纹（大小、宽高、类型）：指纹没变、本会话也没写过（changed）的键不重读、不重算。
//   每写一份备份（latest、每日、事件快照）是一「代」（gen，递增的整数）：索引记下每个备份文件是哪一代、每个摘要被引用的代区间 [a, b]；
//   轮换删掉备份后，没有任何留着的备份文件的代落在区间里的图就删掉（区间是超集：只会多留，不会误删）。索引丢了从各份备份里的 images 重建。
//   不认识的备份文件（本功能之前写的，图内嵌在 thumbs 里）不引用这里的图。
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
/** 自动备份的文件名：latest.json、day-2026-12-03.json、restore-20261203-143200.json（本地时间，按名字排序即按时间排序）。 */
export function fileName(kind: AutoKind, at: number): string {
  const d = new Date(at),
    day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (kind === 'latest') return LATEST;
  if (kind === 'day') return `day-${day}.json`;
  return `${kind}-${day.replace(/-/g, '')}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.json`;
}
const NAME = /^(day|upgrade|restore|clear|shrink)-\d{4}-?\d{2}-?\d{2}(?:-\d{6})?\.json$/;
/** 文件名对应的种类；不是自动备份的文件为 null（不列出、不轮换）。 */
export function kindOf(name: string): AutoKind | null {
  if (name === LATEST) return 'latest';
  const m = NAME.exec(name);
  return m ? (m[1] as AutoKind) : null;
}
/** 轮换：要删掉的文件名（每日的保留最近 KEEP_DAYS 份，其余每种保留最近 KEEP_EVENTS 份）。 */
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
/** 备份文件开头的摘要（core/backup.ts 的 build 把 exported、version、count 写在 storage 之前，读前 2KB 就够）。 */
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
/** 书的数量骤减（原来至少 10 本，现在不到一半）。 */
export const shrunk = (before: number, now: number): boolean => before >= 10 && now < before / 2;

// ---- 按摘要存的记忆图
export const INDEX = 'index.json';
/** 一个键上次写入时的图：摘要 s、指纹（大小 n、宽高、类型 t）。 */
interface KeyEntry {
  s: string;
  n: number;
  w: number;
  h: number;
  t: string;
}
/** 一张图（按摘要）：被第 a 到第 b 代备份引用，文件名 f。 */
interface SumEntry {
  a: number;
  b: number;
  f: string;
}
/** images/index.json。 */
export interface ImageIndex {
  v: 1;
  gen: number;
  keys: Record<string, KeyEntry>;
  sums: Record<string, SumEntry>;
  /** 备份文件名 → 它的内容是第几代。 */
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
/** 缩略图库里读记忆图要用的部分（StorageAdapter 的 thumbs）。 */
export interface ThumbSource {
  getAllKeys(): Promise<string[]>;
  get(key: string): Promise<ThumbRecord | undefined>;
}
/** 留着的备份文件都不引用的图（摘要）：没有哪个文件的代落在它的区间里。 */
export function unused(idx: ImageIndex, names: readonly string[]): string[] {
  const gens = names.flatMap((n) => (Number.isInteger(idx.files[n]) ? [idx.files[n]] : []));
  return Object.entries(idx.sums)
    .filter(([, s]) => !gens.some((g) => g >= s.a && g <= s.b))
    .map(([sum]) => sum);
}

/** 列出的一份自动备份。at：文件的修改时间（写入的时候；每日的快照是当天第一次写的时候）。 */
export interface AutoEntry {
  name: string;
  kind: AutoKind;
  at: number;
  size: number;
}

export interface AutoDeps {
  /** 当前存储位置的 backups/auto/；不可用（未授权、浏览器不支持）为 null。 */
  folder(): Promise<BackupFolder | null>;
  /** 当前存储位置的 backups/images/（按摘要存的记忆图与索引）；不给或不可用时备份不带图。 */
  images?(): Promise<BackupFolder | null>;
  /** 缩略图库（取记忆图）；不给时备份不带图。 */
  thumbs?: ThumbSource;
  /** 生成一份备份（不内嵌缩略图，记忆图按 images 引用；不含记住的密码）。images：本代引用的图，不带图时为 undefined。 */
  build(images?: BackupImageEntry[]): Promise<{ blob: Blob; count: number }>;
  /** 自动备份开着。 */
  enabled(): boolean;
  /** 写入前等空闲（默认 core/async.ts 的 idle）；测试传立即完成的。 */
  idle?: () => Promise<void>;
  now?: () => number;
  /** 写完一份之后（界面刷新「最近一次」）。 */
  written?: () => void;
}
export interface AutoBackup {
  /** 有改动：按级别排定写入。 */
  touch(level: AutoLevel): void;
  /** 这个缩略图键写过了（图可能变了）：下次备份时重读、重算摘要，不看指纹。 */
  changed(key: string): void;
  /** 有未写的改动就立刻写。 */
  flush(): Promise<void>;
  /** 立刻写一份 latest（与当天的快照），不管有没有改动；位置不可用时为 false。 */
  run(): Promise<boolean>;
  /** 危险操作之前另存一份（restore：导入备份之前；clear：清除全部数据之前）。 */
  snapshot(kind: 'restore' | 'clear'): Promise<void>;
  /** 启动时：latest 来自别的版本就先另存为 upgrade-*，再写一份新的 latest。 */
  upgrade(version: string): Promise<void>;
  list(): Promise<AutoEntry[]>;
  /** 读一份的摘要。 */
  peek(name: string): Promise<Peek | null>;
  read(name: string): Promise<File | null>;
  /** 有没有排着的写入。 */
  pending(): boolean;
  /** 不再排定（关掉自动备份时）。 */
  cancel(): void;
}

export function createAutoBackup(deps: AutoDeps): AutoBackup {
  const now = deps.now ?? Date.now,
    wait = deps.idle ?? (() => idle());
  let dirty: AutoLevel | null = null,
    first = 0,
    timer: ReturnType<typeof setTimeout> | undefined,
    chain: Promise<unknown> = Promise.resolve();
  const touched = new Set<string>(); // 本会话写过的记忆图键
  // 写入一个接一个（定时、flush、snapshot 可能同时到）。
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
  // ---- 记忆图：索引的读写、本代的图、清理
  interface Images {
    dir: BackupFolder;
    idx: ImageIndex;
  }
  // 读索引；没有或坏了就从 auto/ 里各份备份的 images 重建（只在索引丢了时发生一次）。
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
  // 新的一代：把全部记忆图对上摘要（新增或改过的才读图、算摘要、写文件），返回本代的引用。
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
  // 生成一份：有图的位置先对上本代的图，再生成备份文件。
  async function generate(dir: BackupFolder): Promise<{ blob: Blob; count: number; im: Images | null }> {
    const im = await images(dir);
    const refs = im && deps.thumbs ? await sync(im, deps.thumbs) : undefined;
    return { ...(await deps.build(refs)), im };
  }
  // 轮换之后：去掉已不在的备份文件，删掉留着的备份都不引用的图。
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
  // 删掉轮换出去的备份，再清理图。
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
          im.idx.files[name] = im.idx.files[LATEST]; // 旧 latest 的那一代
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
