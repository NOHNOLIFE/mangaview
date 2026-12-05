import type { DirRef, FileRef } from '../types/model.ts';
import type { FsDriver, RefPermission } from '../types/provider.ts';
import { withTimeout } from './async.ts';

type Ref = DirRef | FileRef;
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
export const errName = (e: unknown): string | undefined => (e as { name?: string } | null | undefined)?.name;

// 已保存句柄操作可能无限挂起；首次超时留足机械硬盘唤醒时间，出现过卡住后缩短等待
export const limits = { first: 20000, next: 3000, retry: 60000, probe: 3000 };
const stuck = new WeakMap<object, number>(),
  dead = new WeakSet<object>();
let stalled = false;
// queryPermission 不碰磁盘，它超时则视作本次会话彻底失效 (dead)；读文件/列目录超时仅限时跳过 (stuck)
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
  // 散图句柄可能上千个：先抽样几个，全失效才整批标记，避免无谓阻塞
  const step = Math.max(1, Math.floor(files.length / 8)),
    sample = files.filter((_, i) => i % step === 0).slice(0, 8);
  await ask([...hs, ...sample]);
  if (sample.length && sample.every(isDead)) await ask(files);
}
export const queryAccess = (ref: Ref, io?: FsDriver): Promise<RefPermission | null> =>
  timed(ref, () => fsOf(io).queryPermission(ref)).catch(() => null);
export const requestAccess = (ref: Ref, io?: FsDriver): Promise<RefPermission> =>
  fsOf(io)
    .requestPermission(ref)
    .catch((): RefPermission => 'denied');
/** 仅取元数据（不读内容），故意不限时。 */
export const fileIn = async (dir: DirRef, name: string, io?: FsDriver): Promise<File> => {
  const d = fsOf(io);
  return d.getFile(await d.child(dir, name));
};
export async function fileNames(dir: DirRef, io?: FsDriver): Promise<string[]> {
  const names: string[] = [];
  for await (const h of fsOf(io).values(dir)) if (h.kind === 'file') names.push(h.name);
  return names;
}
export const sameEntry = async (a: Ref, b: Ref, io?: FsDriver): Promise<boolean> =>
  a === b || (await timed(a, () => fsOf(io).isSameEntry(a, b)).catch(() => false));
