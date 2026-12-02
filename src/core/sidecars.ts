// @ts-nocheck
// 同目录的附属文件：PotPlayer 书签（.pbf）与外挂字幕按文件名与媒体页配对、记在页上，以及读它们用的 File（pbfFile / subFile）。
// 虚拟书的页（page.ref）转到原页配对的 .pbf 与字幕（origin）。
import { fileOf, natural, pairPbf, pairSubs } from './model.ts';
import { timed } from './handles.ts';
import { pbfLive, subLive } from './live.ts';
import { allPages, keyOf, sourceOf } from './sources.ts';
import { origin } from './virtual.ts';
// PotPlayer 书签（.pbf，pbf.ts）：列目录时顺带看到，按文件名与同一目录（散图为同一批拖入）的媒体页配对（model.ts pairPbf），不为此多读盘。
// 配上的记在页上：文件夹里的页为 page.pbf.file（文件名，经源文件夹读取），散图为 page.pbf.handle；文件选择器回退只在本次会话持有 File（pbfLive）。
// page.pbf 另记读过时的 size、mtime 和已处理过的条目 done（pbf.ts），配对消失时只去掉文件名 / 句柄，done 保留。
export function bindPbf(p, key, value) {
  if (value == null) {
    if (p.pbf?.[key] == null) return;
    const { [key]: _, ...rest } = p.pbf;
    if (Object.keys(rest).length) p.pbf = rest;
    else delete p.pbf;
  } else if (p.pbf?.[key] !== value) p.pbf = { ...p.pbf, [key]: value };
}
// pages：同一目录（或同一批）的页；pbfs：.pbf 的文件名或句柄 / File；put(页, 配上的 .pbf)。
export function attachPbf(pages, pbfs, put) {
  if (!pbfs.length) return;
  const byName = new Map(pbfs.map((x) => [typeof x === 'string' ? x : x.name, x])),
    map = pairPbf(pages.map(fileOf), [...byName.keys()]);
  for (const p of pages) {
    const f = map.get(fileOf(p));
    if (f) put(p, byName.get(f));
  }
}
// 按某个源的最新目录内容（Map(媒体文件名 → .pbf 文件名)）更新它各页的配对。
export function pairSource(book, s, map) {
  for (const p of allPages(book)) if (keyOf(p) === s.key) bindPbf(p, 'file', map.get(fileOf(p)) ?? null);
}
// 读 .pbf 用的 File（只取元数据，内容由调用方按需读取）；没有配对时为 null。经源文件夹或句柄读取的都限时（timed）。
export async function pbfFile(book, page) {
  const o = page.ref && origin(page);
  if (o) return pbfFile(o.book, o.page);
  const f = pbfLive.get(page);
  if (f) return f;
  const h = page.pbf?.handle;
  if (h?.getFile) return timed(h, () => h.getFile());
  const name = page.pbf?.file,
    dir = name && sourceOf(book, page)?.dir;
  if (!dir) return null;
  const fh = await timed(dir, () => dir.getFileHandle(name));
  return timed(dir, () => fh.getFile());
}
// 用扫描结果（页上已配好的 .pbf、字幕）更新某个源的配对。
export function pairFrom(book, s, pages) {
  pairSource(
    book,
    s,
    new Map(pages.filter((p) => typeof p.pbf?.file === 'string').map((p) => [fileOf(p), p.pbf.file])),
  );
  pairSubsSource(book, s, new Map(pages.map((p) => [fileOf(p), subEntries(p).map((e) => e.file)])));
}
// 外挂字幕（model.ts pairSubs）：与 .pbf 一样在列目录时顺带看到，按文件名配对，不为此多读盘；字幕文件不是页，不计数、不提示。
// 配上的记在页上：page.subs=[{file}]（按文件名顺序；文件夹里的页经源文件夹按文件名读取），散图另记句柄 {file,handle}
// （与散图页的 handle、page.pbf.handle 同一做法，备份里只留文件名）；文件选择器回退只在本次会话持有 File（subLive）。
export const subEntries = (p) => (Array.isArray(p?.subs) ? p.subs.filter((e) => typeof e?.file === 'string') : []);
// 文件夹里的页：字幕换成这些文件名。返回是否有变化。
export function setSubs(p, files) {
  const old = subEntries(p).map((e) => e.file),
    next = [...new Set(files)].sort(natural);
  if (old.length === next.length && old.every((x, i) => x === next[i])) return false;
  if (next.length) p.subs = next.map((file) => ({ file }));
  else delete p.subs;
  return true;
}
// 散图：补上这些字幕（[{file,handle?}]），同名的换成新句柄，已有的不去掉。返回是否有变化。
export function addSubs(p, entries) {
  const list = subEntries(p);
  let changed = list.length !== (p.subs?.length ?? 0);
  for (const e of entries) {
    const i = list.findIndex((x) => x.file === e.file),
      next = { file: e.file, ...(e.handle && { handle: e.handle }) };
    if (i < 0) list.push(next);
    else if (e.handle && list[i].handle !== e.handle) list[i] = next;
    else continue;
    changed = true;
  }
  if (changed) p.subs = list.sort((a, b) => natural(a.file, b.file));
  return changed;
}
export function liveSubs(p, files) {
  const m = subLive.get(p) ?? new Map();
  for (const f of files) m.set(f.name, f);
  subLive.set(p, m);
}
export const subOf = (h) => ({ file: h.name, handle: h });
// pages：同一目录（或同一批）的页；subs：字幕的文件名或句柄 / File；put(页, [配上的字幕])。返回没配上的字幕。
export function attachSubs(pages, subs, put) {
  if (!subs.length) return [];
  const byName = new Map(subs.map((x) => [typeof x === 'string' ? x : x.name, x])),
    map = pairSubs(pages.map(fileOf), [...byName.keys()]),
    used = new Set();
  for (const p of pages) {
    const list = map.get(fileOf(p));
    if (!list) continue;
    put(
      p,
      list.map((n) => byName.get(n)),
    );
    for (const n of list) used.add(n);
  }
  return [...byName.values()].filter((x) => !used.has(typeof x === 'string' ? x : x.name));
}
// 按某个源的最新目录内容（Map(媒体文件名 → [字幕文件名])）更新它各页的字幕。返回是否有变化。
export function pairSubsSource(book, s, map) {
  let changed = false;
  for (const p of allPages(book)) if (keyOf(p) === s.key && setSubs(p, map.get(fileOf(p)) ?? [])) changed = true;
  return changed;
}
// 页上配对的字幕文件名（按文件名顺序）；虚拟书的页沿用原页配对的字幕。
export function subsOf(page) {
  const o = page.ref && origin(page);
  if (o) return subsOf(o.page);
  const set = new Set(subEntries(page).map((e) => e.file));
  for (const f of subLive.get(page)?.keys() ?? []) set.add(f);
  return [...set].sort(natural);
}
// 读字幕用的 File（只取元数据，内容由调用方按需读取）：本次会话的 File、散图的句柄，或经源文件夹按文件名取；经句柄的都限时（timed）。
export async function subFile(book, page, file) {
  const o = page.ref && origin(page);
  if (o) return subFile(o.book, o.page, file);
  const live = subLive.get(page)?.get(file);
  if (live) return live;
  const e = subEntries(page).find((x) => x.file === file),
    h = e?.handle;
  if (h?.getFile) return timed(h, () => h.getFile());
  const dir = e && sourceOf(book, page)?.dir;
  if (!dir) throw new DOMException('', 'NotFoundError');
  const fh = await timed(dir, () => dir.getFileHandle(file));
  return timed(dir, () => fh.getFile());
}
export const hasPbf = (page) => pbfLive.has(page) || !!page.pbf?.handle?.getFile || typeof page.pbf?.file === 'string';
