// 已保存的文件夹 / 文件引用（句柄）的限时访问（timed）、失效探测（probe）与卡住判定（isStuck / isDead）。不依赖书目记录。
// 对引用的底层读写经 FsDriver（types/provider.ts）；当前驱动由 app.ts 装配时 useFs 注入（Web：platform/web/fsaProvider.ts），也可逐次传入 io（provider、测试）。
import type { DirRef, FileRef } from '../types/model.ts';
import type { FsDriver, RefPermission } from '../types/provider.ts';
import { withTimeout } from './async.ts';

type Ref = DirRef | FileRef;
// 当前驱动：app.ts 装配时注入一次（现状一个应用只有一种句柄）；各函数末尾的 io 参数省略时用它，provider 与测试可显式传入自己的驱动。
let active: FsDriver | null = null;
export function useFs(driver: FsDriver | null): void {
  active = driver;
}
export function fsOf(io?: FsDriver): FsDriver {
  const d = io ?? active;
  if (!d)
    throw new Error('FsDriver not installed: call useFs() at startup (platform/web/fsaProvider.ts createFsaDriver)');
  return d;
}
// 错误的 name（DOMException / Error）；调用方按它分支。
export const errName = (e: unknown): string | undefined => (e as { name?: string } | null | undefined)?.name;

// 已保存的句柄可能整体失效：浏览器对它的操作挂起，既不返回也不报错（重新选择同一个文件夹得到的新句柄却正常）。
// 对已保存句柄的操作一律限时；超时的句柄记为卡住，一段时间内直接按“找不到”处理、不再等待（刷新时记为缺失，可用恢复或重新拖入接回原记录）。
// 第一次超时前留足机械硬盘唤醒的时间；出现过卡住之后，其余句柄多半同因，缩短等待。
export const limits = { first: 20000, next: 3000, retry: 60000, probe: 3000 };
const stuck = new WeakMap<object, number>(),
  dead = new WeakSet<object>();
let stalled = false;
// 失效（dead）与读得慢要分开：queryPermission 不碰磁盘，正常时立即返回，它都不返回才算句柄失效，本次会话内不再重试；
// 读文件、列目录超时可能只是硬盘慢或没唤醒，只在一段时间内按找不到处理（stuck）。
export const isDead = (h: object | null | undefined): boolean => !!h && dead.has(h);
export const isStuck = (h: object | null | undefined): boolean =>
  !!h && (dead.has(h) || performance.now() - (stuck.get(h) ?? -Infinity) < limits.retry);
export function timed<T>(h: object, fn: () => PromiseLike<T>): Promise<T> {
  if (isStuck(h)) return Promise.reject(new DOMException('', 'TimeoutError'));
  return withTimeout(fn(), stalled ? limits.next : limits.first).catch((e: unknown) => {
    if (errName(e) === 'TimeoutError') {
      stuck.set(h, performance.now());
      stalled = true;
    }
    throw e;
  });
}
// queryPermission 不碰磁盘：并行探测一批已保存的句柄，把卡住的一次标出，之后的刷新、读图不必逐个等待。
export async function probe(
  hs: Iterable<DirRef | null | undefined>,
  files: readonly FileRef[] = [],
  io?: FsDriver,
): Promise<void> {
  const ask = (list: Iterable<Ref | null | undefined>): Promise<unknown> =>
    Promise.all(
      [...new Set(list)]
        .filter((h): h is Ref => !!h && !dead.has(h))
        .map((h) =>
          withTimeout(fsOf(io).queryPermission(h), limits.probe).catch((e: unknown) => {
            if (errName(e) !== 'TimeoutError') return;
            dead.add(h);
            stalled = true;
          }),
        ),
    );
  // 散图的文件句柄可能有上千个：先抽查几个，全部失效才逐个标记（同因，一起超时，不多花时间）。
  const step = Math.max(1, Math.floor(files.length / 8)),
    sample = files.filter((_, i) => i % step === 0).slice(0, 8);
  await ask([...hs, ...sample]);
  if (sample.length && sample.every(isDead)) await ask(files);
}
// 权限：查询不碰磁盘、限时，查不出来（卡住、出错）为 null；请求需要用户手势，失败按 'denied'。
export const queryAccess = (ref: Ref, io?: FsDriver): Promise<RefPermission | null> =>
  timed(ref, () => fsOf(io).queryPermission(ref)).catch(() => null);
export const requestAccess = (ref: Ref, io?: FsDriver): Promise<RefPermission> =>
  fsOf(io)
    .requestPermission(ref)
    .catch((): RefPermission => 'denied');
// 文件夹里按名称取文件（File 只有元数据，内容由消费者按需读）；不限时，同旧代码里恢复时的直接取用。
export const fileIn = async (dir: DirRef, name: string, io?: FsDriver): Promise<File> => {
  const d = fsOf(io);
  return d.getFile(await d.child(dir, name));
};
// 文件夹里直接的文件名（惰性遍历，每步访问一次磁盘）。
export async function fileNames(dir: DirRef, io?: FsDriver): Promise<string[]> {
  const names: string[] = [];
  for await (const h of fsOf(io).values(dir)) if (h.kind === 'file') names.push(h.name);
  return names;
}
// 文件夹里有没有子文件夹（找到第一个即停）：随书存档只对没有子文件夹的文件夹书开放（shelf/bookhib.ts）。
export async function hasSubdir(dir: DirRef, io?: FsDriver): Promise<boolean> {
  for await (const h of fsOf(io).values(dir)) if (h.kind === 'directory') return true;
  return false;
}
// 是否同一个文件夹 / 文件：驱动的 isSameEntry（经 timed 限时，卡住按不同处理）。
export const sameEntry = async (a: Ref, b: Ref, io?: FsDriver): Promise<boolean> =>
  a === b || (await timed(a, () => fsOf(io).isSameEntry(a, b)).catch(() => false));
