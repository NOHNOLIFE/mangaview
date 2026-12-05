// 随书存档（hibako.hib / <包名>.hib）适用范围、路径映射与分级防抖调度（不碰 DOM、不读盘）。
import type { Book, BookId, DirRef, FileRef, PageName, Source } from '../types/model.ts';
import type { HibFile } from './hib.ts';
import type { HibPlan } from './exportrun.ts';
import type { AutoLevel } from './autobackup.ts';
import { HIB_NAME, hibBeside } from './hib.ts';
import { pathMap } from './hibapply.ts';
import { isLoose, isMerged } from './sources.ts';
import { isVirtual } from './virtual.ts';
import { packIdentity, samePack } from './match.ts';
import { QUIET, SOON, LATE } from './autobackup.ts';

export type HibLevel = AutoLevel;

export type HibRoot =
  | { at: 'folder'; dir: DirRef }
  | {
      at: 'pack';
      files: FileRef[];
      name: string;
      pack: string;
      parent?: DirRef;
    };

const isPackSource = (s: Source): boolean => s.locator?.provider === 'pack' && !!s.file?.length;
const packName = (s: Source): string =>
  /^[^:]*:\d+:(.+)$/.exec(s.locator?.fingerprint ?? '')?.[1] ?? s.file?.[0]?.name ?? '';

export function hibRoot(book: Book): HibRoot | null {
  if (isVirtual(book) || isLoose(book)) return null;
  const list = book.sources;
  if (!list.length) return null;
  const merged = isMerged(book);
  const roots = 'roots' in book ? book.roots : undefined;
  if (merged && !list.every(isPackSource)) {
    const base = book.path;
    return roots?.length === 1 && base && list.every((s) => s.path === base || !!s.path?.startsWith(base + '/'))
      ? { at: 'folder', dir: roots[0] }
      : null;
  }
  const first = list[0];
  if (list.every(isPackSource)) {
    const fp = first.locator!.fingerprint;
    if (!fp || !list.every((s) => samePack(s.locator!.fingerprint, fp))) return null;
    const parent = list.find((s) => s.parent)?.parent;
    return {
      at: 'pack',
      files: [...first.file!],
      name: packName(first),
      pack: packIdentity(fp),
      ...(parent && { parent }),
    };
  }
  if (list.length === 1 && !first.key && first.dir && !isPackSource(first)) return { at: 'folder', dir: first.dir };
  return null;
}
export const canHib = (book: Book): boolean => hibRoot(book) !== null;

export function hibTarget(root: HibRoot): { dir: DirRef | null; name: string } {
  return root.at === 'folder'
    ? { dir: root.dir, name: HIB_NAME }
    : { dir: root.parent ?? null, name: hibBeside(root.name) };
}

function dirOf(book: Book, root: HibRoot): (s: Source) => string {
  if (root.at === 'pack') return (s) => (s.locator?.uri ?? '').replace(/^\/+|\/+$/g, '');
  const base = book.path;
  if (!isMerged(book) || !base) return () => '';
  return (s) => (s.path && s.path !== base && s.path.startsWith(base + '/') ? s.path.slice(base.length + 1) : '');
}
export function hibPlan(book: Book, root: HibRoot): HibPlan {
  const paths = new Map<PageName, string>();
  for (const [path, name] of pathMap(book, dirOf(book, root))) paths.set(name, path);
  return { pathOf: (page) => paths.get(page) ?? null, subOf: (_page, sub) => sub };
}

export interface HibSigs {
  user: string;
  pos: string;
}
export function hibSigs(hib: HibFile): HibSigs {
  const { mediaPos, ...rest } = hib.book;
  return {
    user: JSON.stringify([hib.id ?? null, rest, hib.pack ?? null]),
    pos: JSON.stringify([hib.pos ?? null, mediaPos ?? null]),
  };
}
export function levelOf(prev: HibSigs | null | undefined, next: HibSigs): HibLevel | null {
  if (!prev || prev.user !== next.user) return 'soon';
  return prev.pos !== next.pos ? 'late' : null;
}

export type HibWrite = 'done' | 'wait' | 'skip';
export interface HibSyncDeps {
  /** 抛错按 'wait' 处理。 */
  write(id: BookId): Promise<HibWrite>;
  unsaved?(ids: BookId[], failed: BookId[]): void;
  now?: () => number;
}
export interface HibSync {
  touch(id: BookId, level: HibLevel): void;
  now(id: BookId): Promise<HibWrite>;
  flush(): Promise<void>;
  retry(): Promise<void>;
  waiting(): BookId[];
  restore(ids: readonly BookId[], failed?: readonly BookId[]): void;
  drop(id: BookId): void;
  pending(): boolean;
}
interface Dirty {
  level: HibLevel;
  first: number;
  last: number;
}
export function createHibSync(deps: HibSyncDeps): HibSync {
  const now = deps.now ?? Date.now,
    dirty = new Map<BookId, Dirty>(),
    wait = new Set<BookId>(),
    failed = new Set<BookId>();
  let timer: ReturnType<typeof setTimeout> | undefined,
    chain: Promise<unknown> = Promise.resolve(),
    told = '[[],[]]';
  const due = (d: Dirty): number => (d.level === 'soon' ? Math.min(d.last + QUIET, d.first + SOON) : d.first + LATE);
  function report(): void {
    const ids = [...new Set([...dirty.keys(), ...wait])].sort(),
      bad = [...failed].sort(),
      s = JSON.stringify([ids, bad]);
    if (s === told) return;
    told = s;
    deps.unsaved?.(ids, bad);
  }
  function schedule(): void {
    clearTimeout(timer);
    timer = undefined;
    if (!dirty.size) return;
    const at = Math.min(...[...dirty.values()].map(due));
    timer = setTimeout(() => void run(false), Math.max(0, at - now()));
  }
  function write(id: BookId): Promise<HibWrite> {
    const p = chain.then(async (): Promise<HibWrite> => {
      let r: HibWrite;
      try {
        r = await deps.write(id);
      } catch {
        r = 'wait';
      }
      if (r === 'wait') {
        wait.add(id);
        failed.add(id);
      } else {
        wait.delete(id);
        failed.delete(id);
      }
      report();
      return r;
    });
    chain = p.catch(() => {});
    return p;
  }
  async function run(all: boolean): Promise<void> {
    const t = now(),
      ids = [...dirty].filter(([, d]) => all || due(d) <= t).map(([id]) => id);
    for (const id of ids) {
      dirty.delete(id);
      wait.add(id); // 写成之前仍算没写成（写到一半关掉窗口，下次启动补写）
    }
    schedule();
    await Promise.all(ids.map(write));
  }
  return {
    touch(id, level) {
      const t = now(),
        d = dirty.get(id);
      if (d) {
        d.last = t;
        if (level === 'soon') d.level = 'soon';
      } else dirty.set(id, { level, first: t, last: t });
      schedule();
      report();
    },
    now(id) {
      if (dirty.delete(id)) schedule();
      return write(id);
    },
    flush: () => run(true),
    async retry() {
      await Promise.all([...wait].filter((id) => !dirty.has(id)).map(write));
    },
    waiting: () => [...failed],
    restore(ids, bad = []) {
      for (const id of ids) wait.add(id);
      for (const id of bad) {
        wait.add(id);
        failed.add(id);
      }
      report();
    },
    drop(id) {
      if (dirty.delete(id)) schedule();
      wait.delete(id);
      failed.delete(id);
      report();
    },
    pending: () => dirty.size > 0,
  };
}
