// 导出后将同 id 书目改指新导出的文件包（保留书签/标签/进度/位次，不动原文件）。
import type { Ctx } from '../types/ctx.ts';
import type { Book, ReadingAnchor } from '../types/model.ts';
import type { ReadingPosKey } from '../types/prefs.ts';
import type { ScanGroup } from '../types/provider.ts';
import type { ExportOutcome } from '../core/exportrun.ts';
import type { RepointRoot } from '../core/repoint.ts';
import { frameMoves, placesOf, rebuildRecord, remapAnchor, remapRefs, repointCheck } from '../core/repoint.ts';
import { handleGroups, scan } from '../core/scan.ts';
import { books, persist } from '../core/books.ts';
import { storage } from '../core/store.ts';
import { emit } from '../core/events.ts';
import { settle } from '../core/sources.ts';
import { isVirtual } from '../core/virtual.ts';
import { vtKey } from '../core/hib.ts';
import { current, here } from '../reader/session.ts';
import { arrange } from '../reader/sort.ts';
import { forgetPages } from '../reader/thumbs.ts';
import { packTitle } from '../pack/volumes.ts';
import { enableBookHib } from './bookhib.ts';

export type RepointWhy = 'loose' | 'partial' | 'failed';
export interface RepointReport {
  done: Array<{ book: Book; was: string[]; virtual: boolean }>;
  kept: Array<{ book: Book; why: RepointWhy }>;
}

let ctx: Ctx;
const getPos = (b: Book): ReadingAnchor | null =>
  (ctx.get as unknown as (key: ReadingPosKey) => ReadingAnchor | null)(`pos:${b.id}`);
const putPos = (b: Book, pos: ReadingAnchor | null): void =>
  (ctx.put as unknown as (key: ReadingPosKey, value: ReadingAnchor | null) => void)(`pos:${b.id}`, pos);

async function scanOut(o: ExportOutcome): Promise<{ groups: ScanGroup[]; root: RepointRoot } | null> {
  const f = o.folder!,
    groups: ScanGroup[] = [];
  if (!f.ref) return null;
  if (o.pack) {
    if (!f.fileRef) return null;
    const ref = await f.fileRef(o.pack);
    for await (const g of handleGroups([ref], null, undefined, { issues: [] })) groups.push(g);
    const root = groups[0]?.path?.split('/')[0] ?? packTitle(o.pack);
    return { groups, root: { at: 'pack', root, title: packTitle(o.pack), parent: f.ref() } };
  }
  const dir = f.ref();
  for await (const g of scan(dir, '', null, undefined, null)) groups.push(g);
  return { groups, root: { at: 'folder', root: dir.name, title: dir.name, dir } };
}

// 原地替换字段，保持别处持有的 Book 对象引用有效。
function replace(old: Book, next: Book): void {
  const o = old as unknown as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!(k in next)) delete o[k];
  Object.assign(o, next);
}

// 所属视频帧改键，原书引用的视频帧复制保留，避免破坏原书缓存。
async function moveFrames(moves: ReturnType<typeof frameMoves>): Promise<void> {
  if (!moves.length) return;
  const store = storage().thumbs,
    items: Array<{ key: string; value: NonNullable<Awaited<ReturnType<typeof store.get>>> }> = [],
    drop = new Set<string>();
  for (const m of moves) {
    const rec = await store.get(m.from).catch(() => undefined);
    if (!rec?.blob) continue;
    items.push({ key: m.to, value: rec });
    if (m.move) drop.add(m.from);
  }
  for (const x of items) drop.delete(x.key);
  if (items.length) await store.putMany(items);
  for (const k of drop) await store.delete(k);
  ctx.emit('thumbs', [...items.map((x) => x.key), ...drop]);
}

async function one(o: ExportOutcome): Promise<boolean> {
  const old = o.book;
  if (books.get(old.id) !== old) return false;
  const got = await scanOut(o).catch(() => null);
  if (!got?.groups.length) return false;
  const r = rebuildRecord(old, got.groups, got.root, o.plan!, o.hib!),
    cur = current === old,
    anchor = remapAnchor(cur ? (here() ?? getPos(old)) : getPos(old), r.table) ?? r.pos,
    moves = frameMoves(old, r.table, vtKey); // 换上之前算：虚拟书的键要经原页
  replace(old, r.book);
  forgetPages(old.id + ':');
  settle(old);
  putPos(old, anchor);
  ctx.media.queue.remap(old.id, r.table);
  const refs = remapRefs(ctx.virtual.list(), old.id, r.table);
  await moveFrames(moves).catch(() => {});
  for (const v of refs) await persist(v);
  await arrange(old, false, cur ? anchor : undefined);
  return true;
}

export async function repoint(outs: readonly ExportOutcome[]): Promise<RepointReport> {
  const report: RepointReport = { done: [], kept: [] },
    todo: ExportOutcome[] = [];
  for (const o of outs) {
    const c = repointCheck(o);
    if (c === 'ok') todo.push(o);
    else if (c) report.kept.push({ book: o.book, why: c });
  }
  if (!todo.length) return report;
  await ctx.hold();
  try {
    for (const o of todo) {
      const was = placesOf(o.book),
        virtual = isVirtual(o.book);
      const ok = await one(o).catch((e) => {
        console.warn(e);
        return false;
      });
      if (ok) report.done.push({ book: o.book, was, virtual });
      else report.kept.push({ book: o.book, why: 'failed' });
    }
    if (report.done.length) {
      emit('books');
      ctx.redrawShelf();
      await enableBookHib(report.done.map((d) => d.book)).catch(() => {});
    }
  } finally {
    ctx.reloadOthers('repoint');
  }
  return report;
}

export function install(c: Ctx): void {
  ctx = c;
}
