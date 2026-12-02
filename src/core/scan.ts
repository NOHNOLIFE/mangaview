// @ts-nocheck
// 导入时的扫描：文件夹（scan）、拖入的句柄（handleGroups、looseImages）、文件选择器回退的 File（fileGroups、looseFiles）整理成 group，
// 刷新时只列目录（listDir）。group：{title, dir?, path?, pages, subs?}，title 为 null 的是散图（归入散图图集，见 loose.ts）。
import { isContent, unplayable, extOf, nameOrder, isPbf, isSub } from './model.ts';
import { timed } from './handles.ts';
import { live, pbfLive } from './live.ts';
import { attachPbf, attachSubs, setSubs, addSubs, liveSubs, subOf, bindPbf } from './sidecars.ts';

function pageFor(file) {
  const p = { name: file.name, lastModified: file.lastModified };
  live.set(p, file);
  return p;
}
const ordered = (pages) => pages.sort(nameOrder());
const loosePage = (path, file, extra) =>
  path ? { name: path + '/' + file, path, file, ...extra } : { name: file, ...extra };
// 导入时浏览器播不了的媒体文件（按扩展名）不建记录，只计数，导入结果里提示：odd 为 skipped() 返回的计数器，省略则不计。
// 只看文件名：非内容文件和不支持的文件除了列目录本身不产生任何读盘。
export const skipped = () => ({ n: 0, exts: new Set() });
const skip = (odd, name) => {
  if (odd && unplayable(name)) {
    odd.n++;
    odd.exts.add(extOf(name));
  }
};
// path：从所选根目录起的相对路径，用于区分同名文件夹和恢复过期书（浏览器拿不到磁盘绝对路径）。
export async function* scan(dir, base = '', odd = null) {
  const path = base ? base + '/' + dir.name : dir.name;
  const pages = [],
    children = [],
    pbfs = [],
    subs = [];
  for await (const h of dir.values()) {
    if (h.kind === 'directory') children.push(h);
    else if (isContent(h.name)) pages.push({ name: h.name });
    else if (isPbf(h.name)) pbfs.push(h.name);
    else if (isSub(h.name)) subs.push(h.name);
    else skip(odd, h.name);
  }
  attachPbf(pages, pbfs, (p, f) => {
    p.pbf = { file: f };
  });
  attachSubs(pages, subs, setSubs);
  if (pages.length) yield { title: dir.name, dir, path, pages: ordered(pages) };
  for (const child of children) yield* scan(child, path, odd);
}
// 刷新用：只列目录，返回内容文件名（另带 .pbf 文件名 names.pbf、字幕文件名 names.subs，见 applyNames）；找不到、句柄卡住或没有内容时为 'gone'，没有权限为 'denied'。不支持的文件不提示、不读取。
export async function listDir(dir, ask) {
  try {
    let state = dir.queryPermission ? await timed(dir, () => dir.queryPermission({ mode: 'read' })) : 'granted';
    if (state === 'prompt' && ask) state = await dir.requestPermission({ mode: 'read' }).catch(() => 'prompt');
    if (state !== 'granted') return 'denied';
    const names = [],
      pbf = [],
      subs = [],
      it = dir.values();
    for (;;) {
      const r = await timed(dir, () => it.next());
      if (r.done) break;
      if (r.value.kind === 'file') {
        if (isContent(r.value.name)) names.push(r.value.name);
        else if (isPbf(r.value.name)) pbf.push(r.value.name);
        else if (isSub(r.value.name)) subs.push(r.value.name);
      }
    }
    Object.defineProperty(names, 'pbf', { value: pbf });
    Object.defineProperty(names, 'subs', { value: subs });
    return names.length ? names : 'gone';
  } catch (e) {
    if (['NotFoundError', 'TimeoutError'].includes(e.name)) return 'gone';
    if (['NotAllowedError', 'SecurityError'].includes(e.name)) return 'denied';
    throw e;
  }
}
// 扩展名认不出的图片（type 为 image/*）照旧收下；媒体只认扩展名（不支持的格式也有 video/* 之类的 type）。
const accepted = (f) => isContent(f.name) || (!unplayable(f.name) && f.type.startsWith('image/'));
export function fileGroups(files, odd = null) {
  const groups = new Map(),
    pbfs = new Map(),
    subs = new Map(),
    dirOfFile = (f) => f.webkitRelativePath?.split('/').slice(0, -1).join('/') || '';
  for (const f of files) {
    const side = isPbf(f.name) ? pbfs : isSub(f.name) ? subs : null;
    if (side) {
      const path = dirOfFile(f);
      if (!side.has(path)) side.set(path, []);
      side.get(path).push(f);
      continue;
    }
    if (!accepted(f)) {
      skip(odd, f.name);
      continue;
    }
    const path = dirOfFile(f);
    if (!groups.has(path)) groups.set(path, []);
    groups.get(path).push(pageFor(f));
  }
  for (const [path, list] of groups) {
    attachPbf(list, pbfs.get(path) ?? [], (p, f) => pbfLive.set(p, f));
    attachSubs(list, subs.get(path) ?? [], liveSubs);
  }
  return Array.from(groups, ([path, pages]) => ({
    title: path.split('/').pop() || null,
    ...(path && { path }),
    pages: ordered(pages),
  }));
}
export async function* handleGroups(handles, odd = null) {
  const loose = [],
    pbfs = handles.filter((h) => h.kind !== 'directory' && isPbf(h.name)),
    subs = handles.filter((h) => h.kind !== 'directory' && isSub(h.name));
  for (const h of handles) {
    if (h.kind === 'directory') yield* scan(h, '', odd);
    else if (isContent(h.name)) loose.push({ name: h.name, handle: h });
    else if (!isPbf(h.name) && !isSub(h.name)) skip(odd, h.name);
  }
  attachPbf(loose, pbfs, (p, h) => bindPbf(p, 'handle', h));
  // 没配上同一批媒体的字幕（group.subs）：并入散图图集时与图集里已有的媒体配对（addLooseSubs）。
  const rest = attachSubs(loose, subs, (p, hs) => addSubs(p, hs.map(subOf)));
  if (loose.length || rest.length)
    yield { title: null, pages: ordered(loose), ...(rest.length && { subs: rest.map(subOf) }) };
}
// 拖到「添加到散图图集」：所有图片、视频、音频（包括文件夹里的，递归）合成一组散图（title 为 null，归入散图图集）。
// 来自文件夹的图记下相对目录（如“卷1”），页名为“卷1/001.jpg”，按名称排序时按文件夹聚在一起。
export async function looseImages(handles, odd = null) {
  const pages = [],
    orphans = [];
  const pair = (list, pbfs, subs, path) => {
    attachPbf(list, pbfs, (p, h) => bindPbf(p, 'handle', h));
    for (const h of attachSubs(list, subs, (p, hs) => addSubs(p, hs.map(subOf))))
      orphans.push({ ...subOf(h), ...(path && { path }) });
    pages.push(...list);
  };
  async function walk(dir, base) {
    const list = [],
      pbfs = [],
      subs = [];
    for await (const h of dir.values()) {
      if (h.kind === 'directory') await walk(h, base + '/' + h.name);
      else if (isContent(h.name)) list.push(loosePage(base, h.name, { handle: h }));
      else if (isPbf(h.name)) pbfs.push(h);
      else if (isSub(h.name)) subs.push(h);
      else skip(odd, h.name);
    }
    pair(list, pbfs, subs, base);
  }
  const top = [],
    pbfs = [],
    subs = [];
  for (const h of handles) {
    if (h.kind === 'directory') await walk(h, h.name);
    else if (isContent(h.name)) top.push({ name: h.name, handle: h });
    else if (isPbf(h.name)) pbfs.push(h);
    else if (isSub(h.name)) subs.push(h);
    else skip(odd, h.name);
  }
  pair(top, pbfs, subs, '');
  // 没配上同一批媒体的字幕（group.subs，带相对目录）：并入时与图集里已有的媒体配对（addLooseSubs）。
  return pages.length || orphans.length
    ? [{ title: null, pages: ordered(pages), ...(orphans.length && { subs: orphans }) }]
    : [];
}
// 同上，用于不支持文件句柄的浏览器（只有本次会话的 File）。记下大小，供去重时比较。
export function looseFiles(files, odd = null) {
  const pages = fileGroups(files, odd).flatMap((g) =>
    g.pages.map((p) => {
      if (g.path) Object.assign(p, loosePage(g.path, p.name));
      p.size = live.get(p).size;
      return p;
    }),
  );
  return pages.length ? [{ title: null, pages: ordered(pages) }] : [];
}
