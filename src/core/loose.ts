// @ts-nocheck
// 散图图集（全应用只有一本，没有源）：加入（addLoose，去重、重名加序号）、字幕配对（addLooseSubs）、按“相对目录 + 文件名”重新定位（looseMatch、mediaSizes）。
import { fileOf, kindOf, pairSubs } from './model.ts';
import { timed, sameEntry } from './handles.ts';
import { live, pbfLive, subLive } from './live.ts';
import { allPages } from './sources.ts';
import { bindPbf, addSubs, subEntries, liveSubs } from './sidecars.ts';

// 之后单独加入散图图集的字幕（[{file,handle?,path?}]）：按主文件名与图集里已有的媒体配对，相对目录相同的优先，
// 其次是一个为另一个末尾几段的（同 addLoose）。返回配上的字幕数。
export function addLooseSubs(book, subs = []) {
  let n = 0;
  const media = allPages(book).filter((p) => isMediaName(fileOf(p)));
  for (const e of subs) {
    const pick = (list) => {
      const map = pairSubs(list.map(fileOf), [e.file]);
      return list.filter((p) => map.has(fileOf(p)));
    };
    let hit = pick(media.filter((p) => (p.path ?? '') === (e.path ?? '')));
    if (!hit.length) hit = pick(media.filter((p) => related(p.path, e.path)));
    for (const p of hit) addSubs(p, [e]);
    if (hit.length) n++;
  }
  return n;
}
// 加入散图图集。同一个文件只保留一份：都有句柄时用 isSameEntry 判断（只比较同名、且相对目录一个是另一个末尾几段的页，
// 同一个文件经由不同的上级文件夹拖入时就是这样）；否则要求相对目录、文件名、修改时间相同（大小已知时也要相同）。
// 已有的那页接上新的句柄或本次会话的文件（这也是备份导入后重新拖入散图即可恢复的方式）；只是同名的不同图片两张都保留，页名加序号区分。
// 只比较句柄和元数据，不读图片内容。传入的页对象本身放进图集（回退模式下与本次会话的 File 绑定）。返回 Map(原页名 → 图集中的页名)。
const related = (a = '', b = '') => !a || !b || a === b || a.endsWith('/' + b) || b.endsWith('/' + a);
async function meta(p) {
  const f = live.get(p) ?? (p.handle ? await timed(p.handle, () => p.handle.getFile()).catch(() => null) : null);
  return f ? { size: f.size, lastModified: f.lastModified } : p;
}
// subs：没配上这批媒体的字幕（looseImages / handleGroups 的 group.subs），与图集里已有的媒体配对（addLooseSubs）。
export async function addLoose(book, pages, subs = []) {
  const byFile = new Map(),
    names = new Set(),
    out = new Map();
  const index = (p) => {
    const k = fileOf(p);
    if (!byFile.has(k)) byFile.set(k, []);
    byFile.get(k).push(p);
    names.add(p.name);
  };
  for (const p of allPages(book)) index(p);
  for (const p of pages) {
    const old = p.name,
      file = fileOf(p);
    let same = null,
      mine = null;
    for (const q of byFile.get(file) ?? []) {
      if (!related(q.path, p.path)) continue;
      if (q.handle && p.handle) {
        if (await sameEntry(q.handle, p.handle)) {
          same = q;
          break;
        }
        continue;
      }
      if ((q.path ?? '') !== (p.path ?? '')) continue;
      mine ??= await meta(p);
      const theirs = await meta(q);
      if (
        Number.isFinite(mine.lastModified) &&
        mine.lastModified === theirs.lastModified &&
        (mine.size == null || theirs.size == null || mine.size === theirs.size)
      ) {
        same = q;
        break;
      }
    }
    if (same) {
      if (p.handle) same.handle = p.handle;
      if (live.has(p)) live.set(same, live.get(p));
      if (p.pbf?.handle) bindPbf(same, 'handle', p.pbf.handle);
      if (pbfLive.has(p)) pbfLive.set(same, pbfLive.get(p));
      if (p.subs) addSubs(same, subEntries(p));
      if (subLive.has(p)) liveSubs(same, subLive.get(p).values());
      out.set(old, same.name);
      continue;
    }
    const base = (p.path ? p.path + '/' : '') + file;
    let name = base;
    for (let n = 2; names.has(name); n++) name = base + ' (' + n + ')';
    if (name !== file) p.file = file;
    p.name = name;
    index(p);
    book.pages.push(p);
    out.set(old, name);
  }
  addLooseSubs(book, subs);
  return out;
}
// 散图按“相对目录 + 文件名”重新定位。候选来自用户选的文件夹（looseImages，目录从所选文件夹的名称算起）：
// 目录相同最优先；其次是选了原文件夹的上级（原目录是候选目录的末尾几段），或选了原文件夹里的子文件夹（反过来）；
// 没有目录的散图只认所选文件夹里直接放着的图；在子目录里的，要修改时间也相同、或整个所选文件夹里只有这一个同名文件才认。重合越多越优先，同分时优先修改时间相同的；每个文件只配一页，配不上的不动。
// 媒体文件（视频、音频）记下了大小（page.size）的，还要求大小一致（候选的大小见 mediaSizes）。
const isMediaName = (name) => {
  const k = kindOf(name);
  return k === 'video' || k === 'audio';
};
export function looseMatch(pages, cands) {
  const byFile = new Map();
  for (const c of cands) {
    const k = fileOf(c);
    if (!byFile.has(k)) byFile.set(k, []);
    byFile.get(k).push(c);
  }
  const fit = (a = '', b = '') =>
      a === b ? 3 : !a ? (b.includes('/') ? 0 : 1) : b.endsWith('/' + a) ? 2 : b && a.endsWith('/' + b) ? 1 : 0,
    pairs = [];
  for (const p of pages) {
    const same = byFile.get(fileOf(p)) ?? [],
      sized = Number.isFinite(p.size) && isMediaName(fileOf(p));
    for (const c of same) {
      if (sized && c.size !== p.size) continue;
      const time = Number.isFinite(p.lastModified) && p.lastModified === c.lastModified,
        s = fit(p.path, c.path) || (!p.path && (time || same.length === 1) ? 0.25 : 0);
      if (s) pairs.push({ p, c, s: s * 2 + time });
    }
  }
  pairs.sort((x, y) => y.s - x.s);
  const usedP = new Set(),
    usedC = new Set(),
    out = [];
  for (const { p, c } of pairs)
    if (!usedP.has(p) && !usedC.has(c)) {
      usedP.add(p);
      usedC.add(c);
      out.push([p, c]);
    }
  return out;
}
// 散图图集定位前：给与记录里已知大小的媒体页同名的候选补上大小（只读文件元数据，不读内容），looseMatch 据此要求大小一致。
export async function mediaSizes(book, group) {
  const want = new Set(
    allPages(book)
      .filter((p) => Number.isFinite(p.size) && isMediaName(fileOf(p)))
      .map(fileOf),
  );
  for (const c of group?.pages ?? [])
    if (c.size == null && want.has(fileOf(c))) {
      const f = live.get(c) ?? (c.handle ? await timed(c.handle, () => c.handle.getFile()).catch(() => null) : null);
      if (f) c.size = f.size;
    }
}
