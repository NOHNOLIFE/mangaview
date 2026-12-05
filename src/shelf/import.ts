// 书籍导入（普通建书、合并作品、散图图集）及随书存档（.hib）与记忆图读回。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Bookmark, DirRef, FolderBook, FolderPage, Place, ReadingAnchor, Source } from '../types/model.ts';
import type { HibImage } from '../core/hib.ts';
import type { KeepKind } from '../core/thumbkeys.ts';
import type { PackIssue, ScanGroup, SkippedCounter } from '../types/provider.ts';
import type { ReadingPosKey } from '../types/prefs.ts';
import type { AddItem } from './addlist.ts';
import { natural, clipEnd, fileOf } from '../core/model.ts';
import { mergeKeys, isLoose, isMerged, allPages } from '../core/sources.ts';
import { addLooseSubs } from '../core/loose.ts';
import {
  skipped,
  handleGroups,
  fileGroups,
  looseImages,
  looseFiles,
  isPackFile,
  hibOf,
  hibDir,
  useHibOpen,
} from '../core/scan.ts';
import type { ScanHib } from '../core/scan.ts';
import { hibWins, isHib, readHib } from '../core/hib.ts';
import { applyHib, copyKeys, copyMarks, pathMap, thumbsFor } from '../core/hibapply.ts';
import { planBook } from '../core/exportplan.ts';
import { fixName, rulesFor } from '../core/filename.ts';
import { storage } from '../core/store.ts';
import type { NameRules } from '../core/filename.ts';
import { expired } from '../core/status.ts';
import { isVirtual } from '../core/virtual.ts';
import { t, fmt, title } from '../core/locale.ts';
import { emit } from '../core/events.ts';
import { books, persist } from '../core/books.ts';
import { newBook, folderSource } from '../core/normalize.ts';
import { $, shelf, say, sayKey } from '../ui/dom.ts';
import { current, select } from '../reader/session.ts';
import { toolsState } from '../reader/shell.ts';
import { sourceMatches, relink, linkBatch, findMerged, rebuild, isPackGroup } from './relink.ts';
import { samePack } from '../pack/fingerprint.ts';
import { openZip } from '../pack/zip.ts';
import { packTitle } from '../pack/volumes.ts';
import { recoverCover } from './cover.ts';
import { customKey, defaultKey } from './bookcover.ts';
import { autoMatch } from './pairing.ts';
import { split } from './addlist.ts';
import { topRank } from './order.ts';
import { extend } from '../core/lang.ts';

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
  packImportFailed: [
    "{n} archives couldn't be imported: {list}",
    '有 {n} 个压缩包未能导入：{list}',
    '{n} 個の圧縮ファイルを読み込めませんでした：{list}',
    '압축 파일 {n}개를 가져오지 못했습니다: {list}',
  ],
  packImportItem: ['{name} ({why})', '{name}（{why}）', '{name}（{why}）', '{name} ({why})'],
  packImportSep: [', ', '、', '、', ', '],
  packImportMore: [' and {n} more', ' 等 {n} 个', ' ほか {n} 個', ' 외 {n}개'],
  packImportMissing: [
    'Missing volumes: {names}',
    '缺少分卷：{names}',
    '見つからない分割ファイル：{names}',
    '빠진 분할 파일: {names}',
  ],
  packImportBroken: [
    'volumes may be missing, or the file is damaged',
    '可能缺卷或已损坏',
    '分割ファイルが足りないか、壊れている可能性があります',
    '분할 파일이 빠졌거나 손상되었을 수 있습니다',
  ],
  packImportTimeout: ['reading timed out', '读取超时', '読み込みがタイムアウトしました', '읽기 시간이 초과되었습니다'],
  packImportDenied: ['no permission to read it', '没有读取权限', '読み取りの権限がありません', '읽기 권한이 없습니다'],
  packImportBig: [
    '{names}: {n} large videos are stored compressed and will play very slowly. Unpack them before adding.',
    '{names} 里有 {n} 个大视频是压缩存储的，播放会很卡，建议先解压再添加',
    '{names} には圧縮して格納された大きな動画が {n} 個あり、再生がかなり重くなります。展開してから追加してください',
    '{names}에 압축 저장된 큰 동영상이 {n}개 있어 재생이 매우 느립니다. 압축을 푼 뒤 추가하세요',
  ],
  hibSameBook: [
    'Added as a new book: it comes from the same book as {name}',
    '已作为新书添加：与《{name}》来自同一本书',
    '新しい本として追加しました：「{name}」と同じ本から書き出されたものです',
    '새 책으로 추가했습니다: 「{name}」와 같은 책에서 내보낸 것입니다',
  ],
  hibUpdated: [
    'Updated {name} from the archive saved with the book',
    '已按随书存档更新《{name}》',
    '本と一緒に保存されたデータで「{name}」を更新しました',
    '책과 함께 저장된 데이터로 「{name}」을(를) 업데이트했습니다',
  ],
  packImportUnsupported: [
    "{names}: {n} videos or audio files use a compression method that is not supported and can't be played. Unpack them before adding.",
    '{names} 里有 {n} 个音视频用了不支持的压缩方式，无法播放，请先解压再添加',
    '{names} には対応していない圧縮方式の動画・音声が {n} 個あり、再生できません。展開してから追加してください',
    '{names}에 지원하지 않는 압축 방식의 동영상·오디오가 {n}개 있어 재생할 수 없습니다. 압축을 푼 뒤 추가하세요',
  ],
});
export type ImportHow = 'many' | 'one' | 'loose';
interface SourceHit {
  book: Book;
  source: Source;
  merged: boolean;
}
interface LinkBatch {
  add(book: Book, cand: ScanGroup, source: Source): void;
  flush(): Promise<number>;
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
let ctx: Ctx;
const front = (): number => topRank(books.values());
// 句柄卡住（timed 超时）时按不匹配处理，让缺失源可由新文件夹接回。
async function refsTo(group: ScanGroup): Promise<Array<{ book: Book; source: Source }>> {
  const out: Array<{ book: Book; source: Source }> = [];
  for (const b of books.values())
    for (const s of b.sources) {
      const same = sourceMatches(s, group); // 标题不同时同步得到 false，不为每本书的每个源都 await 一次
      if (same && (await same)) out.push({ book: b, source: s });
    }
  // 压缩包按「摘要 + 大小」认同一个包（改了名的也算）：有包指纹完全相同（文件名也相同）的，就不再接只是内容相同、文件名不同的
  const fp = group.locator?.fingerprint,
    exact = (r: { source: Source }): boolean => !!fp && r.source.locator?.fingerprint === fp;
  if (isPackGroup(group) && out.some(exact))
    return out.filter((r) => exact(r) || !samePack(r.source.locator?.fingerprint, fp));
  return out;
}
// auto 为 false 时不按名称与封面接回过期书（带随书存档的组按存档 id 认书）。
async function matchGroup(group: ScanGroup, auto = true): Promise<{ hits: SourceHit[]; single: Book | undefined }> {
  const refs = await refsTo(group),
    // 压缩包只认同一个包（包指纹或句柄），不按名称与封面接到过期的文件夹书上
    autos = (isPackGroup(group) || !auto ? [] : await autoMatch(group)) as Array<{
      book: Book;
      source: Source;
      merged: boolean;
    }>,
    hits: SourceHit[] = [
      ...refs.map((r) => ({ book: r.book, source: r.source, merged: !!r.source.key })),
      ...autos.map((p) => ({ book: p.book, source: p.source, merged: p.merged })),
    ],
    single = hits.findLast((h, i) => !h.merged && i < refs.length) ?? hits.find((h) => !h.merged);
  return { hits, single: single?.book };
}
// later：合并作品中的卷先记下（linkBatch），整批导入完后每本书只排序保存一次（一次导入很多卷时不反复写整本书的记录）。
async function addGroup(
  group: ScanGroup,
  place: Place = 'shelf',
  later: LinkBatch | null = null,
): Promise<Book | null> {
  let book: Book | undefined;
  // 只有字幕（之后单独加入散图图集的）：与图集里已有的媒体配对，不新建图集；一个也没配上时不算添加。
  if (!group.title && !group.pages.length) {
    book = [...books.values()].find(isLoose);
    if (!book || !addLooseSubs(book, group.subs)) return null;
    await persist(book);
    return book;
  }
  if (group.dir || isPackGroup(group)) {
    const { hits, single } = await matchGroup(group);
    book = single;
    for (const h of hits)
      if (h.merged) {
        if (later) later.add(h.book, group, h.source);
        else await relink(h.book, group, h.source);
      }
  }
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
      title: group.title!,
      ...(group.path && { path: group.path }),
      sources: [folderSource(group)],
      pages: group.pages as FolderPage[],
      place,
      rank: front(),
    });
    books.set(book.id, book);
    await persist(book);
  }
  return book;
}
// shelf 是书架的 <dialog>（ui/dom.ts 里宽松推断为 HTMLElement | null）。
const shelfOpen = (): boolean => !!(shelf as HTMLDialogElement | null)?.open;
// 书架开着时不打断当前阅读。
export const importPlace = (): Place => (shelfOpen() && ctx.shelfView() === 'library' ? 'library' : 'shelf');
const LIST = 5;
const listOf = (items: readonly string[]): string =>
  items.slice(0, LIST).join(t('packImportSep')) +
  (items.length > LIST ? fmt('packImportMore', { n: items.length - LIST }) : '');
const whyOf = (x: PackIssue): string =>
  x.missing?.length
    ? fmt('packImportMissing', { names: listOf(x.missing) })
    : t(
        x.error === 'TimeoutError'
          ? 'packImportTimeout'
          : x.error === 'NotAllowedError' || x.error === 'SecurityError'
            ? 'packImportDenied'
            : 'packImportBroken',
      );
const packText = (issues: readonly PackIssue[] | null | undefined): string => {
  const bad = issues?.filter((x) => x.missing?.length || x.error) ?? [],
    big = issues?.filter((x) => x.big) ?? [],
    odd = issues?.filter((x) => x.unsupported) ?? [];
  return [
    bad.length
      ? fmt('packImportFailed', {
          n: bad.length,
          list: listOf(bad.map((x) => fmt('packImportItem', { name: x.name, why: whyOf(x) }))),
        })
      : '',
    big.length
      ? fmt('packImportBig', { names: listOf(big.map((x) => x.name)), n: big.reduce((n, x) => n + (x.big ?? 0), 0) })
      : '',
    odd.length
      ? fmt('packImportUnsupported', {
          names: listOf(odd.map((x) => x.name)),
          n: odd.reduce((n, x) => n + (x.unsupported ?? 0), 0),
        })
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
};
const oddText = (odd: SkippedCounter | null | undefined): string =>
  odd?.n
    ? fmt('unsupportedN', {
        n: odd.n,
        exts: [...odd.exts]
          .sort()
          .map((x) => '.' + x)
          .join(' '),
      })
    : '';
function imported(
  list: Book[],
  place: Place,
  odd?: SkippedCounter | null,
  issues?: readonly PackIssue[] | null,
  notes: readonly string[] = [],
): void {
  const bad = [...notes, oddText(odd), packText(issues)].filter(Boolean).join(' · ');
  if (!list.length) {
    say([t('noImages'), bad].filter(Boolean).join(' · '), bad ? 8000 : undefined);
    return;
  }
  if (byId('notice').textContent === t('scanning')) byId('notice').textContent = '';
  if (shelfOpen() && current)
    say(
      [fmt(place === 'library' ? 'addedLibraryN' : 'addedShelfN', { n: list.length }), bad].filter(Boolean).join(' · '),
      bad ? 8000 : undefined,
    );
  else if (bad) say(bad, 8000);
  ctx.pbf.check(list);
  ctx.redrawShelf();
  emit('books');
}
export async function add(
  groups: Iterable<ScanGroup> | AsyncIterable<ScanGroup>,
  place: Place = importPlace(),
  odd: SkippedCounter | null = null,
  issues: readonly PackIssue[] | null = null,
): Promise<Book[]> {
  const list: Book[] = [],
    notes: string[] = [],
    quiet = shelfOpen() && !!current,
    later = linkBatch() as LinkBatch,
    covers: Book[] = [];
  const took = (book: Book | null): void => {
    if (!book) return;
    if (!list.includes(book)) list.push(book);
    if (list.length === 1 && !quiet && current !== book) select(book, { quiet: true });
  };
  // 同一个随书存档的组（扫描时连续产出）攒齐后作为一本书添加。
  let pend = null as { found: ScanHib; groups: ScanGroup[] } | null;
  const flush = async (): Promise<void> => {
    if (!pend) return;
    const { found, groups: gs } = pend;
    pend = null;
    took(await addBundle(gs, found, place, later, notes, covers));
  };
  sayKey('scanning', undefined);
  for await (const group of groups) {
    const found = hibOf(group);
    if (found && pend?.found === found) {
      pend.groups.push(group);
      continue;
    }
    await flush();
    if (found) pend = { found, groups: [group] };
    else took(await addGroup(group, place, later));
  }
  await flush();
  await later.flush();
  imported(list, place, odd, issues, notes);
  if (covers.length) void regrab(covers);
  return list;
}
// 读回的自定义封面逐本截取（不挡住添加的结果）。
async function regrab(list: readonly Book[]): Promise<void> {
  for (const b of list) await recoverCover(b).catch(() => false);
}
function adopt(book: Book, found: ScanHib, keepCover: boolean): boolean {
  const paths = pathMap(book, (s) => hibDir(s, found)),
    had = book.customCover,
    pos = applyHib(book, found.hib, { pageOf: (f) => paths.get(f) ?? null, keepCover });
  if (pos) (ctx.put as (key: ReadingPosKey, value: ReadingAnchor) => void)(`pos:${book.id}`, pos);
  return !!book.customCover && book.customCover !== had;
}
// 读写缩略图库出错不阻断导入（由调用方 keepOr 兜底）。
interface ThumbRec {
  blob: Blob;
  w: number;
  h: number;
}
async function keepsakes(
  book: Book,
  found: ScanHib,
  opts: { fresh: boolean; custom?: boolean; twin?: Book },
): Promise<boolean> {
  const store = storage().thumbs,
    paths = pathMap(book, (s) => hibDir(s, found)),
    pageOf = (f: string) => paths.get(f) ?? null,
    items: Array<{ key: string; value: ThumbRec }> = [],
    done = new Set<string>();
  let pic: { name: string; src?: string; r: number } | null = null;
  const free = async (key: string, kind: KeepKind): Promise<boolean> =>
    opts.fresh || (kind === 'custom' && !!opts.custom) || !(await store.get(key));
  for (const t of thumbsFor(book, found.hib, pageOf)) {
    if (!(await free(t.key, t.kind))) {
      done.add(t.key);
      continue;
    }
    const blob = await found.image(t.img.img);
    if (!blob) continue;
    items.push({ key: t.key, value: { blob, w: t.img.w, h: t.img.h } });
    done.add(t.key);
    const c = found.hib.thumbs?.cover,
      name = t.kind === 'cover' && c?.pic != null ? pageOf(c.pic) : null;
    if (name != null) pic = { name, ...(c?.src && { src: c.src }), r: t.img.h / t.img.w };
  }
  const tw = opts.fresh ? opts.twin : undefined;
  if (tw) {
    const plan = planBook(tw, { rules: rulesFor(ctx.host.system.platform()) });
    for (const c of copyKeys(tw, book, { pathOf: plan.pathOf, pageOf })) {
      if (done.has(c.to)) continue;
      const rec = await store.get(c.from);
      if (!rec?.blob) continue;
      items.push({ key: c.to, value: { blob: rec.blob, w: rec.w, h: rec.h } });
      done.add(c.to);
      const f = c.kind === 'cover' && tw.fp?.thumb && tw.fp.pic != null ? plan.pathOf(tw.fp.pic) : null,
        name = f != null ? pageOf(f) : null;
      if (name != null) pic = { name, ...(tw.fp?.src && { src: tw.fp.src }), r: rec.h / rec.w };
    }
  }
  if (items.length) await store.putMany(items);
  // 新书的默认封面：记下画面取自哪页（同 covercache.ts），封面缓存只补指纹、不重做这张图。
  if (opts.fresh && pic && done.has(defaultKey(book.id))) {
    book.fp = { cover: book.fp?.cover, thumb: true, pic: pic.name, ...(pic.src && { src: pic.src }) };
    book.coverRatio = pic.r;
  }
  if (items.some((x) => x.key === defaultKey(book.id) || x.key === customKey(book.id))) ctx.coverChanged(book.id);
  return done.has(customKey(book.id));
}
const keepOr = (p: Promise<boolean>): Promise<boolean> => p.catch(() => false);
const RULES: NameRules[] = ['windows', 'mac', 'linux'];
// 接回过期的合并作品：导出时每卷一个子文件夹，名取卷的 title（可能经 fixName 改写、重名加序号）。按名字认回原来的卷、沿用它的 key，
// 页名因此不变（rebuild 按 key 接回），书签等即使不采用存档也仍对得上；认不出的卷按新卷处理。
function keysFor(
  book: Book,
  order: ReadonlyArray<{ group: ScanGroup; key: string }>,
): Array<{ group: ScanGroup; key: string }> {
  const left = [...book.sources],
    used = new Set<string>(),
    named = (s: Source, t: string | null) =>
      s.title === t || (!!s.title && RULES.some((r) => fixName(s.title!, r).name === t));
  const out = order.map(({ group, key }) => {
    const i = left.findIndex((s) => named(s, group.title));
    if (i < 0) return { group, key, hit: false };
    const k = left.splice(i, 1)[0].key;
    used.add(k);
    return { group, key: k, hit: true };
  });
  // 没认出的卷用 mergeKeys 的 key，与认回的卷重名时加序号让开。
  return out.map(({ group, key, hit }) => {
    let k = key;
    for (let n = 2; !hit && used.has(k); n++) k = key + ' (' + n + ')';
    used.add(k);
    return { group, key: k };
  });
}
function bundleKeys(groups: readonly ScanGroup[], found: ScanHib): Array<{ group: ScanGroup; key: string }> {
  const seen = new Set<string>();
  return mergeKeys(groups).map(({ group, key }) => {
    const base = hibDir(group, found) || key;
    let k = base;
    for (let n = 2; seen.has(k); n++) k = base + ' (' + n + ')';
    seen.add(k);
    return { group, key: k };
  });
}
async function addBundle(
  groups: ScanGroup[],
  found: ScanHib,
  place: Place,
  later: LinkBatch,
  notes: string[],
  covers: Book[],
): Promise<Book | null> {
  const { hib } = found,
    twin = hib.id ? books.get(hib.id) : undefined,
    name = (b: Book) => clipEnd(title(b)),
    order = groups.length > 1 ? bundleKeys(groups, found) : null;
  let book: Book | undefined;
  const hits: Array<[ScanGroup, SourceHit]> = [];
  for (const g of groups) {
    const m = await matchGroup(g, false);
    for (const h of m.hits) hits.push([g, h]);
    if (!order) book = m.single;
  }
  if (order) book = (await findMerged(found.dir ? [found.dir] : null, groups)) ?? undefined;
  for (const [g, h] of hits) if (h.book !== book && (h.merged || order)) later.add(h.book, g, h.source);
  if (book) {
    book.place = place;
    book.rank = front();
    if (order) {
      if (found.dir) (book as FolderBook).roots = [found.dir];
      await rebuild(book, order);
    } else await relink(book, groups[0]);
    if (book.id === hib.id && hibWins(book.updatedAt, hib.updatedAt)) {
      const same = book.updatedAt === hib.updatedAt, // 同一份（重复添加同一个文件夹）不提示
        changed = adopt(book, found, true);
      if (!(await keepOr(keepsakes(book, found, { fresh: false, custom: changed }))) && changed) covers.push(book);
      await persist(book);
      if (!same) notes.push(fmt('hibUpdated', { name: name(book) }));
    }
    return book;
  }
  // 虚拟书、散图图集或结构形态（单本/合并）不匹配的不接回过期记录，改作新书添加。
  if (twin && !isVirtual(twin) && !isLoose(twin) && expired(twin) && isMerged(twin) === !!order) {
    twin.place = place;
    twin.rank = front();
    if (order) {
      if (found.dir) (twin as FolderBook).roots = [found.dir];
      await rebuild(twin, keysFor(twin, order));
    } else await relink(twin, groups[0]);
    if (hibWins(twin.updatedAt, hib.updatedAt)) {
      const changed = adopt(twin, found, true);
      if (!(await keepOr(keepsakes(twin, found, { fresh: false, custom: changed }))) && changed) covers.push(twin);
      notes.push(fmt('hibUpdated', { name: name(twin) }));
    }
    await persist(twin);
    return twin;
  }
  // 库里无同 id 活跃记录时沿用存档 id 以便日后识别；已有活跃同 id 记录则生成新 id。
  if (order) {
    const t = found.at === 'pack' ? packTitle(found.name) : found.name;
    book = newMerged(order, t, found.root, found.dir ? [found.dir] : null, place, !twin ? hib.id : undefined);
  } else {
    const g = groups[0];
    book = newBook({
      title: g.title!,
      ...(g.path && { path: g.path }),
      sources: [folderSource(g)],
      pages: g.pages as FolderPage[],
      place,
      rank: front(),
    });
    if (!twin && hib.id) book.id = hib.id;
  }
  const changed = adopt(book, found, false);
  if (!(await keepOr(keepsakes(book, found, { fresh: true, twin }))) && changed) covers.push(book);
  if (hib.updatedAt != null) book.updatedAt = hib.updatedAt; // 新书第一次写入时沿用（books.ts stampNew 只补缺的）
  books.set(book.id, book);
  await persist(book);
  if (twin) notes.push(fmt('hibSameBook', { name: name(twin) }));
  return book;
}
// 新建合并作品：order 为 mergeKeys 的结果（各卷与 key），页名为「key/文件名」（保持页对象本身：回退模式下与本次会话的 File 绑定）。
function newMerged(
  order: ReadonlyArray<{ group: ScanGroup; key: string }>,
  name: string,
  path: string | null,
  roots: DirRef[] | null,
  place: Place,
  id?: string,
): FolderBook {
  const pages = order.flatMap(({ group, key }) =>
    group.pages.map((p) => {
      const fp = p as FolderPage;
      fp.src = key;
      fp.name = key + '/' + fp.name;
      return fp;
    }),
  );
  const book = newBook({
    title: name,
    ...(path && { path }),
    ...(roots?.length && { roots }),
    place,
    rank: front(),
    sources: order.map(({ group, key }) => folderSource(group, key)) as [Source, ...Source[]],
    pages,
  }) as FolderBook;
  if (id) book.id = id;
  return book;
}
// 复制各卷原书（或随书存档）的书签与缩略图进新合并作品；书签图先记入 thumbs，落盘后再写。
type ThumbCopy = { to: string; from: string } | { to: string; img: HibImage; box: ScanHib };
function copyVolumeMarks(
  book: Book,
  vols: ReadonlyArray<{ group: ScanGroup; key: string }>,
  singles: ReadonlyMap<ScanGroup, Book | undefined>,
  thumbs: ThumbCopy[],
): number {
  const has = new Set(allPages(book).map((p) => p.name)),
    out: Bookmark[] = [];
  for (const { group, key } of vols) {
    const at = (file: string): string | null => {
      const p = key ? key + '/' + file : file;
      return has.has(p) ? p : null;
    };
    const lib = singles.get(group);
    if (lib && !isMerged(lib)) {
      const files = new Map(allPages(lib).map((p) => [p.name, fileOf(p)]));
      out.push(
        ...copyMarks(
          lib.bookmarks,
          (page) => (files.has(page) ? at(files.get(page)!) : null),
          undefined,
          (m, c) => thumbs.push({ from: lib.id + ':bm:' + m.id, to: book.id + ':bm:' + c.id }),
        ),
      );
      continue;
    }
    const found = hibOf(group);
    if (!found) continue;
    const dir = hibDir(group, found),
      marks =
        readHib(found.hib, {
          pageOf: (f) => {
            const i = f.lastIndexOf('/');
            return (i < 0 ? '' : f.slice(0, i)) === dir ? at(f.slice(i + 1)) : null;
          },
        }).patch.bookmarks ?? [];
    out.push(
      ...copyMarks(
        marks,
        (p) => p,
        undefined,
        (m, c) => {
          const img = found.hib.thumbs?.bm?.[m.id];
          if (img) thumbs.push({ to: book.id + ':bm:' + c.id, img, box: found });
        },
      ),
    );
  }
  book.bookmarks.push(...out);
  return out.length;
}
async function copyThumbs(list: readonly ThumbCopy[]): Promise<void> {
  const store = storage().thumbs,
    items: Array<{ key: string; value: ThumbRec }> = [];
  for (const c of list) {
    if ('from' in c) {
      const rec = await store.get(c.from);
      if (rec?.blob) items.push({ key: c.to, value: { blob: rec.blob, w: rec.w, h: rec.h } });
    } else {
      const blob = await c.box.image(c.img.img);
      if (blob) items.push({ key: c.to, value: { blob, w: c.img.w, h: c.img.h } });
    }
  }
  if (items.length) await store.putMany(items);
}
async function* joined(
  ...parts: Array<Iterable<ScanGroup> | AsyncIterable<ScanGroup> | 0 | false | null | undefined>
): AsyncGenerator<ScanGroup> {
  for (const p of parts) if (p) yield* p;
}
export async function importAs(
  how: ImportHow,
  items: readonly AddItem[],
  place: Place = importPlace(),
  odd: SkippedCounter = skipped(),
): Promise<Book[] | void> {
  const { handles, files, dirs } = split(items),
    packs = { issues: [] as PackIssue[] };
  if (how === 'loose') {
    // 压缩包不并入散图图集（provider 的 scanLoose 为空）：直接选入 / 拖入的包照普通导入各自成书，其余的进散图图集。
    // 一起选入的 .hib 跟着包走（包旁存档）。
    const zips = handles.filter((h) => h.kind === 'file' && (isPackFile(h.name) || isHib(h.name))),
      rest = handles.filter((h) => !zips.includes(h));
    sayKey('scanning', undefined);
    const groups = [
      ...(rest.length ? await looseImages(rest, odd) : []),
      ...(files.length ? looseFiles(files, odd) : []),
    ];
    return add(joined(groups, zips.length && handleGroups(zips, odd, undefined, packs)), place, odd, packs.issues);
  }
  const groups = joined(
    handles.length && handleGroups(handles, odd, undefined, packs),
    files.length && fileGroups(files, odd),
  );
  return how === 'one'
    ? addMerged(dirs.length ? dirs : null, groups, place, odd, packs.issues)
    : add(groups, place, odd, packs.issues);
}
// 只有一个带图子文件夹时按普通导入，但若未手动改过名则用根文件夹名作显示名，保留原文件夹名可搜。
export async function addMerged(
  roots: DirRef[] | null,
  groups: Iterable<ScanGroup> | AsyncIterable<ScanGroup>,
  place: Place = importPlace(),
  odd: SkippedCounter | null = null,
  issues: readonly PackIssue[] | null = null,
): Promise<void> {
  const folders: ScanGroup[] = [],
    loose: ScanGroup[] = [];
  sayKey('scanning', undefined);
  for await (const g of groups) {
    (g.path ? folders : loose).push(g);
    if (folders.length % 50 === 0 && folders.length) say(fmt('scanningN', { n: folders.length }), 120000);
  }
  if (folders.length < 2) {
    const list = await add(folders.concat(loose), place, odd, issues),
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
  // 全部来自同一个随书存档（导出的合并作品）：按存档读回，与普通添加相同。
  const one = hibOf(folders[0]);
  if (one && folders.every((g) => hibOf(g) === one)) {
    await add(folders.concat(loose), place, odd, issues);
    return;
  }
  const order = mergeKeys(folders);
  const links = linkBatch() as LinkBatch,
    singles = new Map<ScanGroup, Book | undefined>();
  for (const { group } of order)
    if (group.dir || isPackGroup(group)) {
      const { hits, single } = await matchGroup(group);
      singles.set(group, single);
      for (const h of hits) links.add(h.book, group, h.source);
    }
  await links.flush();
  let book = (await findMerged(roots, folders)) as FolderBook | null;
  if (book) {
    const had = new Set(book.sources);
    book.place = place;
    book.rank = front();
    if (roots?.length) book.roots = roots;
    await rebuild(book, order);
    const vols = book.sources
      .filter((s) => !had.has(s))
      .flatMap((s) => {
        const g = folders.find((x) => x.path === s.path && x.title === s.title);
        return g ? [{ group: g, key: s.key }] : [];
      });
    const thumbs: ThumbCopy[] = [];
    if (vols.length && copyVolumeMarks(book, vols, singles, thumbs)) await persist(book);
    await copyThumbs(thumbs).catch(() => {});
  } else {
    const names = roots?.length
      ? roots.map((r) => r.name)
      : [...new Set(folders.map((g) => (g.path ?? '').split('/')[0]))];
    const first = names.sort(natural)[0];
    book = newMerged(order, first, names.length === 1 ? names[0] : null, roots, place);
    const thumbs: ThumbCopy[] = [];
    copyVolumeMarks(book, order, singles, thumbs);
    books.set(book.id, book);
    await persist(book);
    await copyThumbs(thumbs).catch(() => {});
  }
  const list: Book[] = [book];
  for (const g of loose) {
    const b = await addGroup(g, place);
    if (b) list.push(b);
  }
  if (!(shelfOpen() && current) && current !== book) select(book, { quiet: true });
  imported(list, place);
  say(
    [fmt('mergedDone', { name: clipEnd(title(book)), n: book.sources.length }), oddText(odd), packText(issues)]
      .filter(Boolean)
      .join(' · '),
    odd?.n || issues?.length ? 8000 : undefined,
  );
}
export function install(c: Ctx): void {
  ctx = c;
  useHibOpen(openZip);
}
