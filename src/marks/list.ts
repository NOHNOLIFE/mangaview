// @ts-nocheck
// 书签列表的纯逻辑（不操作界面，可在 Node 里测试）：按位置排序的书签、每页的标记汇总、缩略图键、折叠块
// （同一本书内 folds；书架书签栏与全屏书架书签跨书 crossFolds，折叠块占列表里的一格）。
// 书签的数据格式见 bookmarks.ts 开头的说明。
import { line } from '../core/recent.ts';
export const isMedia = (m) => Number.isFinite(m?.t);
const spot = (m) => (isMedia(m) ? m.t : m?.f);
export const key = (book, bm) => book.id + ':bm:' + bm.id;
// 按当前页序排列的书签 [{bm, i}]：i 为所在页的序号，文件名已不存在的排在最后，i 为 -1；同一页内按位置（媒体按时间）与创建时间。
export function list(book) {
  const pageIndex = new Map(book.pages.map((p, i) => [p.name, i]));
  return (book.bookmarks || [])
    .map((bm) => ({ bm, i: pageIndex.get(bm.page) ?? -1 }))
    .sort((a, b) => (a.i < 0) - (b.i < 0) || a.i - b.i || spot(a.bm) - spot(b.bm) || a.bm.created - b.bm.created);
}
// 每本书整理好的书签按书缓存（list 与最近书签用的 line）：页表与书签（含位置）没变就沿用，
// 阅读位置跟随（每 200ms）、重画、跳转都不必重新整理。返回 {items: list 的结果, line: core/recent.ts 的线}；结果只读。
const cache = new WeakMap();
const sigOf = (bms) => JSON.stringify(bms.map((b) => [b.id, b.page, b.t ?? b.f]));
export function cached(book) {
  const bms = book.bookmarks || [],
    sig = sigOf(bms);
  let c = cache.get(book);
  if (!c || c.pages !== book.pages || c.n !== book.pages.length || c.sig !== sig) {
    const items = list(book);
    cache.set(book, (c = { pages: book.pages, n: book.pages.length, sig, items, line: line(items) }));
  }
  return c;
}
// 折叠块（书签面板、书架书签栏、全屏书架书签）：list 的结果里所在页被折叠的项（hidden(项) 为真），同一本书里连续的一串合成一项 {fold: [项…]}，
// 其余原样。所在页已不存在的项不算被折叠（hidden 由调用方给出，见 tile.ts 的 hides）。折叠块在列表里占一格，与普通的格子一样大。
export function folds(items, hidden) {
  const out = [];
  for (const x of items) {
    if (!hidden(x)) out.push(x);
    else if (out.at(-1)?.fold) out.at(-1).fold.push(x);
    else out.push({ fold: [x] });
  }
  return out;
}
// 跨书折叠（书架书签栏、全屏书架书签）：把阅读列表里各书的项首尾相接当成一条长列表，任何一段连续被折叠的项合成一个折叠块，不分书：
// 一段只在一本书里的，仍是该书分组里的折叠块（与 folds 相同）；跨了书的（前一本书结尾被折叠的 + 中间整本被折叠的若干本 + 后一本书开头被折叠的）
// 合成一个折叠块，独立成组、不属于任何一本书、没有书名小标题，无论多少本只占一格；整本都在这一段里的书不再有自己的分组。
// parts：[{book, items（list 的结果，可以是搜索、筛选之后的）, hid（与 items 等长的真假数组：该项是否被折叠；没有折叠规则为 null）}]，按阅读列表的顺序。
// 返回按顺序排列的组：{book, tiles}（书的分组，tiles 同 folds 的结果）或 {run, books}（跨书折叠块：run 为各项 {bm, i, book}（book 是项所在的书），books 为涉及的书，去重、按顺序）。
export function crossFolds(parts) {
  const flat = [];
  parts.forEach(({ items, hid }, p) => items.forEach((x, j) => flat.push({ p, x, h: !!hid?.[j] })));
  const out = [];
  let group = null;
  const into = (p) => {
    if (group?.p !== p) out.push((group = { p, book: parts[p].book, tiles: [] }));
    return group.tiles;
  };
  for (let i = 0; i < flat.length;) {
    if (!flat[i].h) {
      into(flat[i].p).push(flat[i].x);
      i++;
      continue;
    }
    let j = i;
    while (j < flat.length && flat[j].h) j++;
    const run = flat.slice(i, j);
    if (run[0].p === run[run.length - 1].p) into(run[0].p).push({ fold: run.map((r) => r.x) });
    else {
      const books = [];
      for (const r of run) if (books.at(-1) !== parts[r.p].book) books.push(parts[r.p].book);
      out.push({ run: run.map((r) => ({ ...r.x, book: parts[r.p].book })), books });
      group = null;
    }
    i = j;
  }
  return out;
}
// 每页一份：n 为书签数；ticks 为页内位置的细标记 [{f, kind: 'mark', id}]（只在缩略图栏画，媒体页不画位置标记）。
// mark / start / end 只为还没改的使用方（core/playlist.ts、全屏缩略图）留着：mark 恒为真，start、end 恒为假。
export function pageMarks(book) {
  const out = new Map();
  for (const x of list(book)) {
    if (x.i < 0) continue;
    let m = out.get(x.i);
    if (!m) out.set(x.i, (m = { n: 0, mark: true, start: false, end: false, ticks: [] }));
    m.n++;
    if (!isMedia(x.bm)) m.ticks.push({ f: x.bm.f, kind: 'mark', id: x.bm.id });
  }
  return out;
}
export const sig = (m) => [m.n, ...m.ticks.map((t) => t.kind + t.f + t.id)].join('|');
