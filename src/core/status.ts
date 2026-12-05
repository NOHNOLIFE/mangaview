import type { Book, DirRef, FileRef } from '../types/model.ts';
import type { FsDriver } from '../types/provider.ts';
import { down, isLive, isLoose, allPages } from './sources.ts';
import { isDead, probe } from './handles.ts';
import { virtualExpired } from './virtual.ts';
export function expired(b: Book): boolean {
  if (b.virtual) return virtualExpired(b);
  return b.sources?.length
    ? b.sources.every((s) => down(b, s))
    : !b.pages.some((p) => p.handle && !isDead(p.handle)) && !isLive(b);
}
export const looseLost = (b: Book): boolean =>
  isLoose(b) && !isLive(b) && allPages(b).some((p) => !p.handle || isDead(p.handle));
// 整本过期时仅标为过期，不再统计缺卷数
export const lostSources = (b: Book): number =>
  (b.sources?.length ?? 0) > 1 && !expired(b) ? b.sources.filter((s) => down(b, s)).length : 0;
export const handlesOf = (list: readonly Book[]): DirRef[] =>
  list
    .flatMap((b) => [...b.sources.map((s) => s.dir), ...(('roots' in b && b.roots) || [])])
    .filter((h): h is DirRef => !!h);
export const probeAll = (list: readonly Book[], io?: FsDriver): Promise<void> =>
  probe(
    handlesOf(list),
    [
      ...list.flatMap((b) => b.sources.flatMap((s) => s.file ?? [])),
      ...list
        .filter(isLoose)
        .flatMap((b) => allPages(b).map((p) => p.handle))
        .filter((h): h is FileRef => !!h),
    ],
    io,
  );
