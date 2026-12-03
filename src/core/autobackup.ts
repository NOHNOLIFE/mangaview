// 自动备份的规则与调度（不碰 DOM、不直接碰平台；文件夹与生成备份经参数注入，可在 Node 里单测）。规则见 {HiBako_H}/pwa/docs/guide/engineering/data.md「自动备份」。
// - 文件在存储位置的 backups/auto/ 下（DataDirHost.backups()）：latest.json 持续更新；每天第一次写时另存 day-YYYY-MM-DD.json（保留最近 KEEP_DAYS 份）；
//   升级、导入（restore）、清除全部数据之前与书的数量骤减时各存一份 <kind>-YYYYMMDD-HHmmss.json（每种保留最近 KEEP_EVENTS 份）。只轮换这些名字，别的文件不动。
// - 时机：touch('soon')（书目集合、书签、标签、设置等用户数据）停 QUIET 无改动即写，持续改动时最迟 SOON；
//   touch('late')（阅读 / 播放位置、扫描得到的派生数据）最迟 LATE；flush() 有未写的改动就立刻写（切到后台、关闭时）。
// - 数量骤减：新备份的书比 latest.json 少一半以上（原来至少 10 本）时，先把旧的 latest 另存为 shrink-*，再覆盖，坏数据不会冲掉好备份。
import type { BackupFolder } from '../types/platform.ts';
import { idle } from './async.ts';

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
  /** 生成一份备份（不含缩略图，自定义封面除外；不含记住的密码）。 */
  build(): Promise<{ blob: Blob; count: number }>;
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
  async function write(): Promise<boolean> {
    const dir = await deps.folder();
    if (!dir) return false;
    await wait();
    const { blob, count } = await deps.build(),
      old = await dir.read(LATEST),
      before = await peekFile(old).catch(() => null),
      t = now();
    if (!old && !count) return true; // 还没有书，也没有旧备份：不必写空的
    if (old && before?.count != null && shrunk(before.count, count)) await dir.write(fileName('shrink', t), old);
    await dir.write(LATEST, blob);
    const names = (await dir.list()).map((e) => e.name),
      day = fileName('day', t);
    if (!names.includes(day)) {
      await dir.write(day, blob);
      names.push(day);
    }
    for (const n of prune(names)) await dir.remove(n).catch(() => {});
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
    snapshot(kind) {
      return serial(async () => {
        const dir = await deps.folder();
        if (!dir) return;
        const { blob, count } = await deps.build();
        if (!count) return;
        await dir.write(fileName(kind, now()), blob);
        for (const n of prune((await dir.list()).map((e) => e.name))) await dir.remove(n).catch(() => {});
        deps.written?.();
      });
    },
    async upgrade(version) {
      const dir = await deps.folder();
      if (!dir) return;
      const old = await dir.read(LATEST),
        p = await peekFile(old).catch(() => null);
      if (!old || !p || p.version === version) return;
      await serial(() => dir.write(fileName('upgrade', now()), old));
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
