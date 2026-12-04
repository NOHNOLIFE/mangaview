// 导入：把扫描到的文件夹建成书或并入引用它的书（add），添加为单个作品（addMerged），导入结果的提示。
// 压缩包（zip / cbz 与分卷）：选入 / 拖入的包与文件夹里的包经 core/scan.ts 的 packs 选项（'pack' 数据源的 scanEntries）成组，包里每个直接含内容的目录是一组，
// 与文件夹同样建书、问「多个作品 / 单个作品」；「添加到散图图集」里直接选入 / 拖入的包也照普通导入各自成书（包不并入图集）。
// 导入结果里提示（packIssues）：读不了的逐个写包名与原因（缺哪些卷、可能缺卷或已损坏等），压缩存储的大视频（大于 5GB）提醒播放会很卡、建议先解压再添加，
// 用了不支持的压缩方法的音视频写「无法播放，请先解压再添加」；一本也没添加时同样提示。
// 随书存档（.hib，提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §4、§6、§7.5、§12）：扫描时找到存档的（core/scan.ts hibOf）按存档划定的边界成一本书
// （含 hibako.hib 的文件夹及其下各组、带包旁存档的包），多组即合并作品，不再分成多本；按存档的 id：这个文件夹 / 包已是库里那本书 → 照常更新，存档较新时整份采用；
// 库里同 id 的书已过期 → 接回那本书（换源），按 hibWins 决定是否整份采用；同 id 的书文件仍在 → 作为新书添加并提示「与《X》来自同一本书」；库里没有 → 新建（沿用存档的 id）并套用。
// 存档里的自定义封面：记录照套，缩略图按书签重新截取（cover.ts recoverCover，整批添加完后在后台逐本截取），截好前卡片用默认封面。
// 添加为单个作品时，各卷原来的书签复制进新书（库里那本书的，不在库里的取它的 hibako.hib；core/hibapply.ts copyMarks）。
// 选择入口见 pick.ts、添加对话框见 add.ts、拖放见 drop.ts；把源接到文件夹上的做法见 relink.ts。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Bookmark, DirRef, FolderBook, FolderPage, Place, ReadingAnchor, Source } from '../types/model.ts';
import type { PackIssue, ScanGroup, SkippedCounter } from '../types/provider.ts';
import type { ReadingPosKey } from '../types/prefs.ts';
import type { AddItem } from './addlist.ts';
import { natural, clipEnd, fileOf } from '../core/model.ts';
import { mergeKeys, isLoose, isMerged, allPages } from '../core/sources.ts';
import { addLooseSubs } from '../core/loose.ts';
import { skipped, handleGroups, fileGroups, looseImages, looseFiles, isPackFile, hibOf, hibDir } from '../core/scan.ts';
import type { ScanHib } from '../core/scan.ts';
import { hibWins, isHib, readHib } from '../core/hib.ts';
import { applyHib, copyMarks, pathMap } from '../core/hibapply.ts';
import { fixName } from '../core/filename.ts';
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
import { packTitle } from '../pack/volumes.ts';
import { recoverCover } from './cover.ts';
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
// 新添加和重复添加（已有记录、再次导入）的书都排到列表最前：位次（order.ts）取比所有书都靠前的值，随这次保存一起写入。
const front = (): number => topRank(books.values());
// 不对未打开的书读取原图；目录本身的只读句柄可跨启动保存。
// 同一个文件夹（句柄相同）对应同一本单文件夹书；同名但位置不同的文件夹是不同的书。
// 同一个文件夹还可以是任意多本合并作品中的一卷：导入它时，这些书里的这一卷也按最新内容更新。
// 找不到时再看过期书或缺失的卷：文件夹名和封面摘要都一致时接回原记录，标签、书签和进度随之恢复。
// 句柄卡住（见 sources.ts timed）时按不同处理：卡住的旧源随之算作缺失，可被新文件夹接回。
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
// 这个文件夹对应的已有记录：hits 是 { book, source, merged }（引用它的源，再加过期书、缺失的卷里同名同封面的）；
// single 是其中要并入的那本单文件夹书（一个文件夹只接回一本单文件夹书；引用它的书优先）。
// auto 为 false 时不按名称与封面接回过期书（带随书存档的组按存档的 id 认书）。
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
// 书架页正显示「书库」时导入到书库，其他情况导入到书架。书架页开着时不切换正在读的书，只提示导入结果。
export const importPlace = (): Place => (shelfOpen() && ctx.shelfView() === 'library' ? 'library' : 'shelf');
// odd：导入时跳过的、浏览器播不了的媒体文件（sources.ts skipped），在导入结果里说明数量和扩展名；刷新不提示。
// 导入时压缩包的情况（provider 记进 packIssues）：读不了的（缺卷、损坏、超时、没权限）逐个写包名与原因，缺卷的列出缺的卷名，
// 缺尾卷这类按名字看不出的写「可能缺卷或已损坏」；导入了但有压缩存储的大视频（big）的，提醒先解压再添加；有用了不支持的压缩方法的音视频（unsupported）的，
// 写无法播放、请先解压再添加。名字多时只列前 LIST 个。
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
// notes：读回随书存档的提示（「与《X》来自同一本书」「已按随书存档更新《X》」），与跳过的文件一样总是显示。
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
  ctx.pbf.check(list); // 后台读取配对的 PotPlayer 书签（pbf.ts）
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
    covers: Book[] = []; // 读回了自定义封面、要按书签重新截取缩略图的书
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
// ---- 随书存档（.hib）的读回 ----
// 套用存档：页名按「相对书根的路径」换算（pathMap），阅读位置写回 mv2:pos:<id>。keepCover 见 core/hibapply.ts；
// 换上了存档里的自定义封面（缩略图还没有）时把书记进 covers，添加完后按书签截取。
function adopt(book: Book, found: ScanHib, keepCover: boolean, covers: Book[]): void {
  const paths = pathMap(book, (s) => hibDir(s, found)),
    had = book.customCover,
    pos = applyHib(book, found.hib, { pageOf: (f) => paths.get(f) ?? null, keepCover });
  if (pos) (ctx.put as (key: ReadingPosKey, value: ReadingAnchor) => void)(`pos:${book.id}`, pos);
  if (book.customCover && book.customCover !== had && !covers.includes(book)) covers.push(book);
}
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
// 存档划定的合并作品的各卷：key 取卷相对书根的目录（与存档里的路径、导出时的子文件夹一致），不随选入的是书本身还是它的上级文件夹而变；
// 书根上直接的内容（目录为 ''）沿用 mergeKeys 的 key。重名加序号。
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
// 按存档划定的一本书（groups 同属 found）：见文件开头。返回添加或更新的书。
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
  // 1. 这个文件夹 / 包已经是库里的书（同一个文件夹句柄或同一个包）：照常更新；引用它的合并作品里的卷也照常更新。
  //    多组时与「添加为单个作品」相同：各卷单独成书的、作为别的合并作品里一卷的都照常更新（这本书自己由 rebuild 更新）。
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
      const same = book.updatedAt === hib.updatedAt; // 同一份（重复添加同一个文件夹）不提示
      adopt(book, found, true, covers);
      await persist(book);
      if (!same) notes.push(fmt('hibUpdated', { name: name(book) }));
    }
    return book;
  }
  // 2. 库里同 id 的书已过期（找不到文件）：接回那本书（换源），存档较新、相同或无法比较时整份采用。
  //    虚拟书、散图图集不接回（改用副本是第二期），与书的形状（单文件夹 / 合并作品）对不上的也不接回，都作为新书添加。
  if (twin && !isVirtual(twin) && !isLoose(twin) && expired(twin) && isMerged(twin) === !!order) {
    twin.place = place;
    twin.rank = front();
    if (order) {
      if (found.dir) (twin as FolderBook).roots = [found.dir];
      await rebuild(twin, keysFor(twin, order));
    } else await relink(twin, groups[0]);
    if (hibWins(twin.updatedAt, hib.updatedAt)) {
      adopt(twin, found, true, covers);
      notes.push(fmt('hibUpdated', { name: name(twin) }));
    }
    await persist(twin);
    return twin;
  }
  // 3. 新建：库里没有这本书时沿用存档的 id（以后再添加同一份能认回）；同 id 的书文件仍在时用新 id，并提示来自同一本书。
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
  adopt(book, found, false, covers);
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
// 组成合并作品时复制书签（§6）：vols 为新加的卷（组与 key），singles 为各组在库里对应的单文件夹书；
// 来源取库里那本书的书签，不在库里但它是随书存档里的一卷的，取存档里落在这一卷目录下的书签。返回复制的条数。
function copyVolumeMarks(
  book: Book,
  vols: ReadonlyArray<{ group: ScanGroup; key: string }>,
  singles: ReadonlyMap<ScanGroup, Book | undefined>,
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
      out.push(...copyMarks(lib.bookmarks, (page) => (files.has(page) ? at(files.get(page)!) : null)));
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
    out.push(...copyMarks(marks, (p) => p));
  }
  book.bookmarks.push(...out);
  return out.length;
}
async function* joined(
  ...parts: Array<Iterable<ScanGroup> | AsyncIterable<ScanGroup> | 0 | false | null | undefined>
): AsyncGenerator<ScanGroup> {
  for (const p of parts) if (p) yield* p;
}
// 三种导入方式的共同入口：how 为 'many'（文件夹各自成书、零散文件进散图图集）、'one'（并成一本，addMerged）、'loose'（全部并入散图图集）；
// items 是待添加项（addlist.ts：添加对话框的列表，或拖放事件里的 itemsOfDrop）。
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
// 添加为单个作品：所选的一个或多个文件夹（含其下所有带图片的子文件夹）合成一本书，每个文件夹是一个源。
// 同一组所选文件夹（或同一组源）再次导入时更新已有的那本；只有一个带图片的文件夹时按普通导入处理。散图仍单独导入。
// 作品名用所选（拖入）的根文件夹名，多个时取按文件名顺序的第一个。只有一个带图片的文件夹且它在根文件夹之下时，
// 书仍以它为源（识别、恢复照旧），根文件夹名作为显示名（name），搜索原文件夹名仍能找到；书名已编辑过的不覆盖。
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
  // 先按普通导入的规则更新引用这些文件夹的书、接回缺失的卷（单文件夹书与合并作品可以共用一个源）；每本书只排序保存一次。
  // singles：各卷在库里对应的单文件夹书（复制书签的来源）。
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
    // 新加的卷（rebuild 新建的源，key 可能因重名加了序号）：复制它原来的书签。
    const vols = book.sources
      .filter((s) => !had.has(s))
      .flatMap((s) => {
        const g = folders.find((x) => x.path === s.path && x.title === s.title);
        return g ? [{ group: g, key: s.key }] : [];
      });
    if (vols.length && copyVolumeMarks(book, vols, singles)) await persist(book);
  } else {
    const names = roots?.length
      ? roots.map((r) => r.name)
      : [...new Set(folders.map((g) => (g.path ?? '').split('/')[0]))];
    const first = names.sort(natural)[0];
    book = newMerged(order, first, names.length === 1 ? names[0] : null, roots, place);
    copyVolumeMarks(book, order, singles);
    books.set(book.id, book);
    await persist(book);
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
}
