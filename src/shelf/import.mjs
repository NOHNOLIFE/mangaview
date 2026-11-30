// 导入：把扫描到的文件夹建成书或并入引用它的书（add），添加为单个作品（addMerged），导入结果的提示。
// 选择入口见 pick.mjs、添加对话框见 add.mjs、拖放见 drop.mjs；把源接到文件夹上的做法见 relink.mjs。
import { natural, clipEnd } from '../core/model.mjs';
import { mergeKeys, isLoose } from '../core/sources.mjs';
import { addLooseSubs } from '../core/loose.mjs';
import { skipped, handleGroups, fileGroups, looseImages, looseFiles } from '../core/scan.mjs';
import { t, fmt, title } from '../core/locale.mjs';
import { emit } from '../core/events.mjs';
import { books, persist } from '../core/books.mjs';
import { newBook, folderSource } from '../core/normalize.mjs';
import { $, shelf, notice } from '../ui/dom.mjs';
import { current, select } from '../reader/session.mjs';
import { toolsState } from '../reader/shell.mjs';
import { sourceMatches, relink, linkBatch, findMerged, rebuild } from './relink.mjs';
import { autoMatch } from './pairing.mjs';
import { split } from './addlist.mjs';
import { topRank } from './order.mjs';
import { extend } from '../core/lang.mjs';

extend({
  mergedDone: [
    'Imported as one book: {name} ({n} folders)',
    '已合成一本：{name}（{n} 个文件夹）',
    '1 冊にまとめました：{name}（{n} フォルダー）',
    '한 권으로 가져왔습니다: {name} (폴더 {n}개)',
  ],
  addedShelfN: ['{n} added to the shelf', '已添加 {n} 本到书架', '{n} 冊を本棚に追加', '{n}권을 책장에 추가'],
  addedLibraryN: ['{n} added to the library', '已添加 {n} 本到书库', '{n} 冊をライブラリに追加', '{n}권을 서고에 추가'],
  unsupportedN: [
    '{n} media files in unsupported formats were not imported ({exts})',
    '有 {n} 个媒体文件的格式不受支持，未导入（{exts}）',
    '{n} 個のメディアファイルは対応していない形式のため読み込みませんでした（{exts}）',
    '지원하지 않는 형식의 미디어 파일 {n}개는 가져오지 않았습니다 ({exts})',
  ],
  scanning: ['Indexing local files…', '正在索引本地文件…', 'ファイルを確認中…', '로컬 파일 목록을 읽는 중…'],
});
let ctx;
// 新添加和重复添加（已有记录、再次导入）的书都排到列表最前：位次（order.mjs）取比所有书都靠前的值，随这次保存一起写入。
const front = () => topRank(books.values());
// 不对未打开的书读取原图；目录本身的只读句柄可跨启动保存。
// 同一个文件夹（句柄相同）对应同一本单文件夹书；同名但位置不同的文件夹是不同的书。
// 同一个文件夹还可以是任意多本合并作品中的一卷：导入它时，这些书里的这一卷也按最新内容更新。
// 找不到时再看过期书或缺失的卷：文件夹名和封面摘要都一致时接回原记录，标签、书签和进度随之恢复。
// 句柄卡住（见 sources.mjs timed）时按不同处理：卡住的旧源随之算作缺失，可被新文件夹接回。
async function refsTo(group) {
  const out = [];
  for (const b of books.values())
    for (const s of b.sources) {
      const same = sourceMatches(s, group); // 标题不同时同步得到 false，不为每本书的每个源都 await 一次
      if (same && (await same)) out.push({ book: b, source: s });
    }
  return out;
}
// 这个文件夹对应的已有记录：hits 是 { book, source, merged }（引用它的源，再加过期书、缺失的卷里同名同封面的）；
// single 是其中要并入的那本单文件夹书（一个文件夹只接回一本单文件夹书；引用它的书优先）。
async function matchGroup(group) {
  const refs = await refsTo(group),
    auto = await autoMatch(group),
    hits = [
      ...refs.map((r) => ({ book: r.book, source: r.source, merged: !!r.source.key })),
      ...auto.map((p) => ({ book: p.book, source: p.source, merged: p.merged })),
    ],
    single = hits.findLast((h, i) => !h.merged && i < refs.length) ?? hits.find((h) => !h.merged);
  return { hits, single: single?.book };
}
// later：合并作品中的卷先记下（linkBatch），整批导入完后每本书只排序保存一次（一次导入很多卷时不反复写整本书的记录）。
async function addGroup(group, place = 'shelf', later = null) {
  let book;
  // 只有字幕（之后单独加入散图图集的）：与图集里已有的媒体配对，不新建图集；一个也没配上时不算添加。
  if (!group.title && !group.pages.length) {
    book = [...books.values()].find(isLoose);
    if (!book || !addLooseSubs(book, group.subs)) return null;
    await persist(book);
    return book;
  }
  if (group.dir) {
    // 引用它的书，以及过期书或合并作品中缺失的卷（同名同封面的接回）：一个文件夹只接回一本单文件夹书，但可同时接回多本合并作品中的卷。
    const { hits, single } = await matchGroup(group);
    book = single;
    for (const h of hits)
      if (h.merged) {
        if (later) later.add(h.book, group, h.source);
        else await relink(h.book, group, h.source);
      }
  }
  // 散图（title 为 null）一律加入唯一的散图图集，没有时新建。
  if (!group.title && !(book = [...books.values()].find(isLoose))) {
    book = newBook({ title: null, place });
    books.set(book.id, book);
  }
  if (book) {
    book.place = place;
    book.rank = front();
    await relink(book, group);
  } else {
    book = newBook({
      title: group.title,
      ...(group.path && { path: group.path }),
      sources: [folderSource(group)],
      pages: group.pages,
      place,
      rank: front(),
    });
    books.set(book.id, book);
    await persist(book);
  }
  return book;
}
// 书架页正显示「书库」时导入到书库，其他情况导入到书架。书架页开着时不切换正在读的书，只提示导入结果。
export const importPlace = () => (shelf.open && ctx.shelfView() === 'library' ? 'library' : 'shelf');
// odd：导入时跳过的、浏览器播不了的媒体文件（sources.mjs skipped），在导入结果里说明数量和扩展名；刷新不提示。
const oddText = (odd) =>
  odd?.n
    ? fmt('unsupportedN', {
        n: odd.n,
        exts: [...odd.exts]
          .sort()
          .map((x) => '.' + x)
          .join(' '),
      })
    : '';
function imported(list, place, odd) {
  const bad = oddText(odd);
  if (!list.length) {
    notice(null, [t('noImages'), bad].filter(Boolean).join(' · '), bad ? 8000 : undefined);
    return;
  }
  if ($('notice').textContent === t('scanning')) $('notice').textContent = '';
  if (shelf.open && current)
    notice(
      null,
      [fmt(place === 'library' ? 'addedLibraryN' : 'addedShelfN', { n: list.length }), bad].filter(Boolean).join(' · '),
      bad ? 8000 : undefined,
    );
  else if (bad) notice(null, bad, 8000);
  ctx.pbf.check(list); // 后台读取配对的 PotPlayer 书签（pbf.mjs）
  ctx.redrawShelf();
  emit('books');
}
export async function add(groups, place = importPlace(), odd = null) {
  const list = [],
    quiet = shelf.open && !!current,
    later = linkBatch();
  notice('scanning');
  for await (const group of groups) {
    const book = await addGroup(group, place, later);
    if (!book) continue;
    if (!list.includes(book)) list.push(book);
    if (list.length === 1 && !quiet && current !== book) select(book);
  }
  await later.flush();
  imported(list, place, odd);
  return list;
}
async function* joined(...parts) {
  for (const p of parts) if (p) yield* p;
}
// 三种导入方式的共同入口：how 为 'many'（文件夹各自成书、零散文件进散图图集）、'one'（并成一本，addMerged）、'loose'（全部并入散图图集）；
// items 是待添加项（addlist.mjs：添加对话框的列表，或拖放事件里的 itemsOfDrop）。
export async function importAs(how, items, place = importPlace(), odd = skipped()) {
  const { handles, files, dirs } = split(items);
  if (how === 'loose') {
    notice('scanning');
    const groups = [
      ...(handles.length ? await looseImages(handles, odd) : []),
      ...(files.length ? looseFiles(files, odd) : []),
    ];
    return add(groups, place, odd);
  }
  const groups = joined(handles.length && handleGroups(handles, odd), files.length && fileGroups(files, odd));
  return how === 'one' ? addMerged(dirs.length ? dirs : null, groups, place, odd) : add(groups, place, odd);
}
// 添加为单个作品：所选的一个或多个文件夹（含其下所有带图片的子文件夹）合成一本书，每个文件夹是一个源。
// 同一组所选文件夹（或同一组源）再次导入时更新已有的那本；只有一个带图片的文件夹时按普通导入处理。散图仍单独导入。
// 作品名用所选（拖入）的根文件夹名，多个时取按文件名顺序的第一个。只有一个带图片的文件夹且它在根文件夹之下时，
// 书仍以它为源（识别、恢复照旧），根文件夹名作为显示名（name），搜索原文件夹名仍能找到；书名已编辑过的不覆盖。
export async function addMerged(roots, groups, place = importPlace(), odd = null) {
  const folders = [],
    loose = [];
  notice('scanning');
  for await (const g of groups) {
    (g.path ? folders : loose).push(g);
    if (folders.length % 50 === 0 && folders.length) notice(null, fmt('scanningN', { n: folders.length }), 120000);
  }
  if (folders.length < 2) {
    const list = await add(folders.concat(loose), place, odd),
      root = folders[0]?.path?.split('/')[0],
      book = folders.length ? list[0] : null;
    if (book && root && root !== folders[0].title && !book.name) {
      book.name = root;
      await persist(book);
      ctx.redrawShelf();
      toolsState();
      emit('books');
    }
    return;
  }
  const order = mergeKeys(folders);
  // 先按普通导入的规则更新引用这些文件夹的书、接回缺失的卷（单文件夹书与合并作品可以共用一个源）；每本书只排序保存一次。
  const links = linkBatch();
  for (const { group } of order)
    if (group.dir) for (const h of (await matchGroup(group)).hits) links.add(h.book, group, h.source);
  await links.flush();
  let book = await findMerged(roots, folders);
  if (book) {
    book.place = place;
    book.rank = front();
    if (roots?.length) book.roots = roots;
    await rebuild(book, order);
  } else {
    const names = roots?.length ? roots.map((r) => r.name) : [...new Set(folders.map((g) => g.path.split('/')[0]))];
    const first = names.sort(natural)[0];
    const pages = order.flatMap(({ group, key }) =>
      group.pages.map((p) => {
        p.src = key;
        p.name = key + '/' + p.name;
        return p;
      }),
    ); // 保持页对象本身（回退模式下与本次会话的 File 绑定）
    book = newBook({
      title: first,
      ...(names.length === 1 && { path: names[0] }),
      ...(roots?.length && { roots }),
      place,
      rank: front(),
      sources: order.map(({ group, key }) => folderSource(group, key)),
      pages,
    });
    books.set(book.id, book);
    await persist(book);
  }
  const list = [book];
  for (const g of loose) {
    const b = await addGroup(g, place);
    if (b) list.push(b);
  }
  if (!(shelf.open && current) && current !== book) select(book);
  imported(list, place);
  notice(
    null,
    [fmt('mergedDone', { name: clipEnd(title(book)), n: book.sources.length }), oddText(odd)]
      .filter(Boolean)
      .join(' · '),
    odd?.n ? 8000 : undefined,
  );
}
export function install(c) {
  ctx = c;
}
