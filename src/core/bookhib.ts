// 随书存档的纯逻辑（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §7.4、§7.5、§12；接线与界面在 shelf/bookhib.ts）：
// - 适用范围（hibRoot）：单文件夹书、单压缩包书；以一个根（文件夹或包）为根、各卷都在它下面的合并作品（导出的合并作品、添加为单个作品的文件夹）。
//   有多个根文件夹、根上直接有文件（根本身也是一卷）的合并作品，以及虚拟书、散图图集不提供（null）。
// - 写到哪里（hibTarget）：文件夹书写在书根的 hibako.hib，压缩包书写在包旁的 <包名>.hib（带包的内容身份 pack，§12），要包所在文件夹的句柄（source.parent）。
// - 页名 → 相对书根的路径（hibPlan）：与读回时（core/hibapply.ts pathMap、core/scan.ts hibDir）同一套目录规则，写出的存档添加回来能对上；
//   字幕在原处、原名（subOf 原样）。暂时找不到的页（parked）照样有路径，书签不因盘没连而丢。
// - 写入时机（createHibSync）：同自动备份（core/autobackup.ts 的 QUIET / SOON / LATE）：用户数据改动（'soon'）停 1 分钟写、持续改动最迟 5 分钟，
//   位置类（'late'：阅读位置、播放位置）最迟 30 分钟；flush 立刻写有改动的。写不了（没有写权限、盘没连、找不到）的记为待写（waiting），retry 时补写。
//   每本书各自排定，写入一个接一个。
// - 改动的级别（hibSigs / levelOf）：按存档内容比较——除位置以外的部分变了为 'soon'，只有阅读 / 播放位置变了为 'late'，都没变（派生数据）不写。
// 不碰 DOM、不读盘。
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

/** 存档所在：文件夹书为书根的文件夹；压缩包书为包（写在包旁，parent 为包所在文件夹的句柄，没有时要用户选一次）。 */
export type HibRoot =
  | { at: 'folder'; dir: DirRef }
  | {
      at: 'pack';
      /** 包文件的句柄（按卷序，单卷一项）。 */
      files: FileRef[];
      /** 包的文件名（分卷为逻辑名 X.zip）。 */
      name: string;
      /** 包的内容身份「摘要:大小」（写进包旁存档的 pack）。 */
      pack: string;
      parent?: DirRef;
    };

const isPackSource = (s: Source): boolean => s.locator?.provider === 'pack' && !!s.file?.length;
// 包指纹「摘要:大小:文件名」里的文件名（同 core/scan.ts packFileName；分卷为逻辑名）。
const packName = (s: Source): string =>
  /^[^:]*:\d+:(.+)$/.exec(s.locator?.fingerprint ?? '')?.[1] ?? s.file?.[0]?.name ?? '';

/** 这本书的存档写在哪里；不提供随书存档的书为 null。 */
export function hibRoot(book: Book): HibRoot | null {
  if (isVirtual(book) || isLoose(book)) return null;
  const list = book.sources;
  if (!list.length) return null;
  const merged = isMerged(book);
  // 合并作品：只有一个根文件夹、各卷都在它下面（根上不能直接有文件，即没有一卷就是根本身）。
  const roots = 'roots' in book ? book.roots : undefined;
  if (merged && !list.every(isPackSource)) {
    const base = book.path;
    return roots?.length === 1 && base && list.every((s) => !!s.path?.startsWith(base + '/'))
      ? { at: 'folder', dir: roots[0] }
      : null;
  }
  // 单压缩包书；包里多个目录成的合并作品同样要求包根上没有文件（没有 uri 为包根的卷）。
  const first = list[0];
  if (list.every(isPackSource)) {
    const fp = first.locator!.fingerprint;
    if (!fp || !list.every((s) => samePack(s.locator!.fingerprint, fp))) return null;
    if (merged && list.some((s) => !(s.locator?.uri ?? '').replace(/^\/+|\/+$/g, ''))) return null;
    const parent = list.find((s) => s.parent)?.parent;
    return {
      at: 'pack',
      files: [...first.file!],
      name: packName(first),
      pack: packIdentity(fp),
      ...(parent && { parent }),
    };
  }
  // 单文件夹书。
  if (list.length === 1 && !first.key && first.dir && !isPackSource(first)) return { at: 'folder', dir: first.dir };
  return null;
}
/** 提供随书存档（书的菜单、批量菜单里出现开关）。 */
export const canHib = (book: Book): boolean => hibRoot(book) !== null;

/** 存档写进的文件夹与文件名：文件夹书为书根与 hibako.hib；压缩包书为包所在的文件夹（没有句柄时为 null）与 <包名>.hib。 */
export function hibTarget(root: HibRoot): { dir: DirRef | null; name: string } {
  return root.at === 'folder'
    ? { dir: root.dir, name: HIB_NAME }
    : { dir: root.parent ?? null, name: hibBeside(root.name) };
}

// 每个源的目录相对书根的路径（书根本身为 ''）：压缩包为包内目录（locator.uri），以文件夹为根的合并作品为源的 path 去掉书的 path。
function dirOf(book: Book, root: HibRoot): (s: Source) => string {
  if (root.at === 'pack') return (s) => (s.locator?.uri ?? '').replace(/^\/+|\/+$/g, '');
  const base = book.path;
  if (!isMerged(book) || !base) return () => '';
  return (s) => (s.path && s.path !== base && s.path.startsWith(base + '/') ? s.path.slice(base.length + 1) : '');
}
/** 写存档用的计划：页名 → 相对书根的路径（没有的为 null），字幕原名。 */
export function hibPlan(book: Book, root: HibRoot): HibPlan {
  const paths = new Map<PageName, string>();
  for (const [path, name] of pathMap(book, dirOf(book, root))) paths.set(name, path);
  return { pathOf: (page) => paths.get(page) ?? null, subOf: (_page, sub) => sub };
}

/** 存档内容的两部分指纹：user 为除位置以外的部分（书名、评分、标签、书签、字幕选择、时间范围、自定义封面……），pos 为阅读 / 播放位置。 */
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
/** 与上次写出的相比，这次的改动是什么级别：除位置以外的变了为 'soon'，只有位置变了为 'late'，都没变为 null。没写过（prev 为空）为 'soon'。 */
export function levelOf(prev: HibSigs | null | undefined, next: HibSigs): HibLevel | null {
  if (!prev || prev.user !== next.user) return 'soon';
  return prev.pos !== next.pos ? 'late' : null;
}

// ---- 调度 ----------------------------------------------------------------------------------------------
/** 写一本书的结果：'done' 写好了；'wait' 暂时写不了（没有写权限、盘没连、找不到），记为待写；'skip' 不必写（书已删除、已关闭、不适用）。 */
export type HibWrite = 'done' | 'wait' | 'skip';
export interface HibSyncDeps {
  /** 写这本书的存档；抛错按 'wait' 处理。 */
  write(id: BookId): Promise<HibWrite>;
  /** 还没写成的书（排着的与待写的，ids）或其中上次写不了的（failed）变了：调用方记下，下次启动时补写。 */
  unsaved?(ids: BookId[], failed: BookId[]): void;
  now?: () => number;
}
export interface HibSync {
  /** 这本书有改动：按级别排定。 */
  touch(id: BookId, level: HibLevel): void;
  /** 立刻写这本书（开启后的第一次、用户要求补写）。 */
  now(id: BookId): Promise<HibWrite>;
  /** 有排着的就立刻写（切到后台、关闭时）。 */
  flush(): Promise<void>;
  /** 补写待写的书（权限恢复、回到前台、启动时）。 */
  retry(): Promise<void>;
  /** 上次写不了、待补写的书。 */
  waiting(): BookId[];
  /** 记下上次没写成、要补写的书（启动时从调用方的记录恢复；failed 为其中上次写不了的）。 */
  restore(ids: readonly BookId[], failed?: readonly BookId[]): void;
  /** 不再管这本书（关掉了、删掉了）：排着的取消，待写的去掉。 */
  drop(id: BookId): void;
  /** 有没有排着的写入。 */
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
    wait = new Set<BookId>(), // 还没写成（写不了的，与正在写的）
    failed = new Set<BookId>(); // 上次写不了
  let timer: ReturnType<typeof setTimeout> | undefined,
    chain: Promise<unknown> = Promise.resolve(),
    told = '[[],[]]';
  const due = (d: Dirty): number => (d.level === 'soon' ? Math.min(d.last + QUIET, d.first + SOON) : d.first + LATE);
  // 还没写成的（排着的与待写的）有变化时告诉调用方。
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
  // 写入一个接一个；写之前已从 dirty 里拿掉，写不了的进 wait。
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
  // all：不看时间，全部写（flush）；否则只写到时候的。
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
