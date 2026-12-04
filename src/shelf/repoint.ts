// 导出后启用新文件包的流程（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §8、§8.1；导出对话框 shelf/export.ts 勾选「导出后启用新文件包」后调用 repoint）：
// 同 id 的书目改为指向导出写出的位置，书签、标签、进度、书架位次都保留，原文件不动。
// - 能启用的：导出成功、没有跳过的页、不是散图图集（core/repoint.ts repointCheck）；其余保持原样，结果里列出原因。
// - 新的页表经现有的扫描得到：文件夹形式扫描书文件夹（WriteFolder.ref()，core/scan.ts scan），压缩包形式扫描写出的包
//   （WriteFolder.fileRef(包名)，经 handleGroups 交给 'pack' 数据源，源记下 parent = 目标文件夹）；新书目由 core/repoint.ts rebuildRecord 建出，
//   换到原来的书目对象上（同一个对象：当前书、播放列表等别处持有的引用仍有效）。书的类型随之变化：虚拟书 → 普通书，合并作品 → 以导出的文件夹 / 包为根的合并作品。
// - 页名换算表（旧页名 → 计划的相对路径 → 新页名）应用到：别的虚拟书的 page.ref（含 parked）、mv2:pos:<id>（打开着这本书时按实时位置）、
//   播放列表与收藏列表（ctx.media.queue.remap）、视频的图 :vt:（改键；虚拟书里整文件的视频原来用原书的键，复制一份到新键）。mv2:last 记的是书 id，不变。
//   打开着这本书时按新页表重开在原位置（reader/sort.ts arrange 带上换算后的位置）。
// - 全局操作：先 ctx.hold() 让别的窗口停止写入，写完 ctx.reloadOthers 让它们重新载入（core/windows.ts）。
// - 启用后对这些书开启随书存档（shelf/bookhib.ts enableBookHib）。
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

/** 没有启用的原因：散图图集、有跳过的页、读不了新文件包（扫描不到内容、没有句柄或出错）。 */
export type RepointWhy = 'loose' | 'partial' | 'failed';
export interface RepointReport {
  /** 启用了的书：was 为原位置（core/repoint.ts placesOf），virtual 为原来是虚拟书（已成为普通书）。 */
  done: Array<{ book: Book; was: string[]; virtual: boolean }>;
  /** 保持原样的书与原因。 */
  kept: Array<{ book: Book; why: RepointWhy }>;
}

let ctx: Ctx;
const getPos = (b: Book): ReadingAnchor | null =>
  (ctx.get as unknown as (key: ReadingPosKey) => ReadingAnchor | null)(`pos:${b.id}`);
const putPos = (b: Book, pos: ReadingAnchor | null): void =>
  (ctx.put as unknown as (key: ReadingPosKey, value: ReadingAnchor | null) => void)(`pos:${b.id}`, pos);

// 扫描写出的位置：文件夹形式为书文件夹，压缩包形式为写出的包（交给 'pack' 数据源成组）。没有句柄（非 Web 宿主）为 null。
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

// 换上新记录：同一个对象（删掉新记录里没有的字段，再写入新记录的字段）。
function replace(old: Book, next: Book): void {
  const o = old as unknown as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!(k in next)) delete o[k];
  Object.assign(o, next);
}

// 视频的图换到新键：本书自己的改键（原键删掉），原书的复制一份；读不到的跳过。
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

// 一本书：扫描、建新记录（都可能失败，失败时书目不动），之后换上并改写各处的引用。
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
  await arrange(old, false, cur ? anchor : undefined); // 排序、保存；当前书按新页表重开在原位置
  return true;
}

/** 对导出结果里能启用的书启用新文件包（逐本）；返回启用了的与保持原样的书。 */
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
