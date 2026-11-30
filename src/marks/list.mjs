// 书签列表的纯逻辑（不操作界面，可在 Node 里测试）：排序与区段是否生效、列表里的项（区段书签单独一项）、配对坐标、媒体区段、
// 每页的标记汇总（含区段的嵌套层级）、缩略图键、折叠块（同一本书内 folds；书架书签栏跨书 crossFolds）。
// 书签的数据格式见 bookmarks.mjs 开头的说明。
import { layers } from '../core/sections.mjs';
import { line } from '../core/recent.mjs';
import { orderOf } from '../core/model.mjs';
export const isMedia = (m) => Number.isFinite(m?.t);
const spot = (m) => (isMedia(m) ? m.t : m?.f);
export const key = (book, bm) => book.id + ':bm:' + bm.id,
  endKey = (book, bm) => key(book, bm) + ':end';
// 图片的区段只在文件名正序（book.ordered 为 'nameAsc'）下生效：起点到区段书签是「按页序数过去的一段」，换了排序中间的内容就完全不同，
// 所以不为每种排序各存一套，别的排序下一律暂不生效（数据保留，换回文件名正序原样恢复）；视频、音频的区段按文件内时间，不受排序影响。
export const sectionable = (book) => !!book && orderOf(book) === 'nameAsc';
// 按当前页序排列；文件名已不存在的排在最后，i 为 -1。e：区段书签所在的页（没有或已不存在为 -1）；
// live：区段生效（两头都在、区段书签在起点之后，图片区段另要求 sectionable）；页序改变使区段书签排到前面、或不是文件名正序时暂不生效，数据保留。
export function list(book) {
  const pageIndex = new Map(book.pages.map((p, i) => [p.name, i])),
    images = sectionable(book);
  return (book.bookmarks || [])
    .map((bm) => {
      const i = pageIndex.get(bm.page) ?? -1,
        e = bm.end ? (pageIndex.get(bm.end.page) ?? -1) : -1;
      return {
        bm,
        i,
        e,
        live:
          i >= 0 &&
          e >= 0 &&
          (isMedia(bm)
            ? e === i && isMedia(bm.end) && bm.end.t > bm.t
            : images && !isMedia(bm.end) && coord(e, bm.end) > coord(i, bm)),
      };
    })
    .sort((a, b) => (a.i < 0) - (b.i < 0) || a.i - b.i || spot(a.bm) - spot(b.bm) || a.bm.created - b.bm.created);
}
// 书签列表（书签面板、书架书签、全屏书架书签）里的项：每个书签一项，区段书签另占一项（end 为真），items 为 list 的结果。
// 按位置排序：页序、页内位置（媒体按时间），区段书签范围内的其他书签夹在起点和区段书签之间；暂不生效的区段，区段书签按它自己的位置排（在起点之前）；
// 所在页已不存在的项排在最后。返回 [{x, end}]。
export function entries(items) {
  const out = [];
  for (const x of items) {
    out.push({ x, end: false, i: x.i, v: spot(x.bm), created: x.bm.created });
    if (x.bm.end) out.push({ x, end: true, i: x.e, v: spot(x.bm.end), created: x.bm.end.created ?? x.bm.created });
  }
  return out
    .sort((a, b) => (a.i < 0) - (b.i < 0) || a.i - b.i || a.v - b.v || a.created - b.created || a.end - b.end)
    .map(({ x, end }) => ({ x, end }));
}
// 每本书整理好的书签按书缓存（list、entries 与最近书签用的 line）：页表与书签（含区段书签、位置）没变就沿用，
// 阅读位置跟随（每 200ms）、重画、跳转都不必重新整理。返回 {items: list 的结果, ents: entries 的结果, line: core/recent.mjs 的线}；结果只读。
const cache = new WeakMap();
const sigOf = (bms) =>
  JSON.stringify(bms.map((b) => [b.id, b.page, b.t ?? b.f, b.end ? [b.end.page, b.end.t ?? b.end.f] : 0]));
export function cached(book) {
  const bms = book.bookmarks || [],
    sig = sigOf(bms);
  let c = cache.get(book);
  if (!c || c.pages !== book.pages || c.n !== book.pages.length || c.sig !== sig) {
    const items = list(book);
    cache.set(
      book,
      (c = { pages: book.pages, n: book.pages.length, sig, items, ents: entries(items), line: line(items) }),
    );
  }
  return c;
}
// 折叠块（书签面板、书架书签栏、全屏书架书签）：entries 的结果里所在页被折叠的项（hidden(项) 为真），同一本书里连续的一串合成一项 {fold: [项…]}，
// 其余原样。所在页已不存在的项不算被折叠（hidden 由调用方给出，见 tile.mjs 的 hides）。
export function folds(ents, hidden) {
  const out = [];
  for (const e of ents) {
    if (!hidden(e)) out.push(e);
    else if (out.at(-1)?.fold) out.at(-1).fold.push(e);
    else out.push({ fold: [e] });
  }
  return out;
}
// 跨书折叠（书架书签栏）：把阅读列表里各书的项首尾相接当成一条长列表，任何一段连续被折叠的项合成一个折叠块，不分书：
// 一段只在一本书里的，仍是该书分组里的折叠块（与 folds 相同）；跨了书的（前一本书结尾被折叠的 + 中间整本被折叠的若干本 + 后一本书开头被折叠的）
// 合成一个折叠块，独立成组、不属于任何一本书，整本都在这一段里的书不再有自己的分组。
// parts：[{book, ents（entries 的结果）, hid（与 ents 等长的真假数组：该项是否被折叠；没有折叠规则为 null）}]，按阅读列表的顺序。
// 返回按顺序排列的组：{book, tiles}（书的分组，tiles 同 folds 的结果）或 {run, books}（跨书折叠块：run 为各项 {x, end, book}（book 是项所在的书），books 为涉及的书，去重、按顺序）。
export function crossFolds(parts) {
  const flat = [];
  parts.forEach(({ ents, hid }, p) => ents.forEach((e, j) => flat.push({ p, e, h: !!hid?.[j] })));
  const out = [];
  let group = null;
  const into = (p) => {
    if (group?.p !== p) out.push((group = { p, book: parts[p].book, tiles: [] }));
    return group.tiles;
  };
  for (let i = 0; i < flat.length;) {
    if (!flat[i].h) {
      into(flat[i].p).push(flat[i].e);
      i++;
      continue;
    }
    let j = i;
    while (j < flat.length && flat[j].h) j++;
    const run = flat.slice(i, j);
    if (run[0].p === run[run.length - 1].p) into(run[0].p).push({ fold: run.map((r) => r.e) });
    else {
      const books = [];
      for (const r of run) if (books.at(-1) !== parts[r.p].book) books.push(parts[r.p].book);
      out.push({ run: run.map((r) => ({ ...r.e, book: parts[r.p].book })), books });
      group = null;
    }
    i = j;
  }
  return out;
}
// 折叠块在列表里的高度（独占一行的横条，core/tilegrid.mjs 的 band）：书签面板、书架书签栏；全屏书架书签（多一行「已折叠」字样）。
export const FOLD_TILE = 64,
  FOLD_TILE_FULL = 92;
// 列表里的一项所在的页序（区段书签那一项是区段书签所在的页）。
export const pageOf = (e) => (e.end ? e.x.e : e.x.i);
// 配对用的一维坐标（sections.mjs）：图片为页序 + 页内位置，全书一个坐标系（page 为 -1）；媒体按所在文件分组（page 为它的页序），以时间为坐标。
// 图片书签与媒体书签互不配对。
export const coord = (i, m) => i + m.f;
export const coords = (items, page = -1) =>
  items
    .filter((x) => x.i >= 0 && (page < 0 ? !isMedia(x.bm) : x.i === page && isMedia(x.bm)))
    .map((x) => ({
      id: x.bm.id,
      at: page < 0 ? coord(x.i, x.bm) : x.bm.t,
      end: x.bm.end ? (x.live ? (page < 0 ? coord(x.e, x.bm.end) : x.bm.end.t) : null) : undefined,
    }));
// 一个媒体内生效的区段 [{id,a,b}]（秒，按起点排序）；mediaRanges：全书各媒体的区段（页名 → 区段），供影音折叠模式的媒体一侧（media/sections.mjs）使用。
export function mediaRanges(book) {
  const out = new Map();
  for (const x of list(book))
    if (x.live && isMedia(x.bm)) {
      const name = book.pages[x.i].name;
      let r = out.get(name);
      if (!r) out.set(name, (r = []));
      r.push({ id: x.bm.id, a: x.bm.t, b: x.bm.end.t });
    }
  for (const r of out.values()) r.sort((a, b) => a.a - b.a);
  return out;
}
// 生效的图片区段的嵌套层级（core/sections.mjs 的 layers，按「页序 + 页内位置」）与媒体区段的层级（每个文件按时间各自分层）：起点书签 id → 层（0 起，最多 3 层）。
function levels(items) {
  const out = new Map(),
    groups = new Map();
  for (const x of items)
    if (x.live) {
      const g = isMedia(x.bm) ? x.i : -1;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(x);
    }
  for (const [g, xs] of groups) {
    const lv = layers(
      xs.map((x) => (g < 0 ? { a: coord(x.i, x.bm), b: coord(x.e, x.bm.end) } : { a: x.bm.t, b: x.bm.end.t })),
    );
    xs.forEach((x, k) => out.set(x.bm.id, lv[k]));
  }
  return out;
}
// 每页一份：n 为书签数（起点和普通书签，区段书签不计数）；mark / start / end 表示这一页出现的标记种类；
// ticks 为页内位置的细标记 [{f,kind,id,lv}]（只在缩略图栏画，媒体页不画位置标记；lv 为区段的嵌套层级，嵌套的向内缩进）。
// 暂不生效的区段，起点按普通书签显示，区段书签不画。
export function pageMarks(book) {
  const items = list(book),
    lvs = levels(items),
    out = new Map(),
    at = (i) => {
      let m = out.get(i);
      if (!m) out.set(i, (m = { n: 0, mark: false, start: false, end: false, ticks: [] }));
      return m;
    };
  for (const x of items) {
    if (x.i < 0) continue;
    const m = at(x.i);
    m.n++;
    const media = isMedia(x.bm);
    if (x.live) {
      m.start = true;
      const lv = lvs.get(x.bm.id) ?? 0;
      if (!media) m.ticks.push({ f: x.bm.f, kind: 'start', id: x.bm.id, lv });
      const e = at(x.e);
      e.end = true;
      if (!media) e.ticks.push({ f: x.bm.end.f, kind: 'end', id: x.bm.id, lv });
    } else {
      m.mark = true;
      if (!media) m.ticks.push({ f: x.bm.f, kind: 'mark', id: x.bm.id });
    }
  }
  return out;
}
export const sig = (m) =>
  [m.n, m.mark, m.start, m.end, ...m.ticks.map((t) => t.kind + t.f + t.id + ':' + (t.lv ?? ''))].join('|');
// 生效的区段覆盖的页：[{id,a,b,lv}]（a 起点页，b 区段书签所在页，lv 嵌套层级），全屏缩略图悬停 / 聚焦时标出范围，嵌套的向内缩进。
export function spans(book) {
  const items = list(book),
    lvs = levels(items);
  return items.filter((x) => x.live).map((x) => ({ id: x.bm.id, a: x.i, b: x.e, lv: lvs.get(x.bm.id) ?? 0 }));
}
