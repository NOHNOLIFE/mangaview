import { extend } from '../core/lang.mjs';
import { list, entries, folds, isMedia, key, mediaRanges, pageMarks, sig, spans, sectionable } from './list.mjs';
import { install as names } from './names.mjs';
import { install as tiles } from './tile.mjs';
import { install as rename } from './rename.mjs';
import { install as snaps } from './snap.mjs';
import { install as panel } from './panel.mjs';
import { install as actions } from './actions.mjs';
import { install as startPick } from './startpick.mjs';
import { install as dock } from './dock.mjs';
import { install as playerMarks } from '../media/marks.mjs';
import { install as pageMarkers } from './pagemarks.mjs';
import { addIcons } from '../ui/icons.mjs';
import { sortMode } from '../core/model.mjs';
import { say } from '../ui/dom.mjs';
// 书签：book.bookmarks=[{id,name,f,at,end?}]，按页名定位，重新排序后仍有效。缩略图存在 thumbs store 的 `${book.id}:bm:${id}`。
// 媒体（视频、音频）书签记录时间点而不是页内位置：{id,name,t(秒，毫秒精度),at,label,named?,pbfName?,from?,end?}。
// 名称（names.mjs）：label 为完整的名称字符串，媒体书签都有，图片书签只在手动改名后有；named：手动改过；pbfName：.pbf 里的原名（pbf.mjs）。
// end：区段书签（终点，见 sections.mjs），记录的内容与书签相同 {name,f|t,at}，缩略图键为 `${book.id}:bm:${id}:end`；它不是独立的书签，
// 不计数、不是 F / Enter 的停靠点；列表里与起点各占一项，按位置排序（list.mjs 的 entries，tile.mjs）。配对只在同一坐标系里：图片为「页序 + 页内位置」（可跨页），每个媒体文件各自按时间。
// 本文件是书签功能的入口：文案、图标、按顺序安装各子模块（共享对象 S 上登记彼此要用的函数与状态），登记跨子模块的事件，对外提供 ctx.marks。
// 共享对象 S 的成员（提供者 → 成员；各子模块按下面的顺序安装，后装的成员在使用处才取，安装时只有先装的可用）：
// - 本文件：sectionHint(book)、thumbed(keys)；panel / dock 之外各模块经 S.changed 通知列表与其他界面重画。
// - names.mjs：where、name、fresh、fallback、rename。
// - tile.mjs：tile、tileSig、face、named、cards、itemOf、ratio、hides、foldItem、foldSig（列表项、折叠块；listview.mjs 的 markGrid 用）。
// - rename.mjs：edit、editItem、editing、later。
// - snap.mjs：snap、shoot、dropThumb、paint、mediaBadge、release。
// - panel.mjs：panel、render、followPanel、close、panelThumbs；actions.mjs：last（最近一次跳到的书签）、goTo、add、addSection、drop、dropEnd、
//   changed、jumpTo、nearest、cancel、canSection；startpick.mjs：pickStart。
// 安装顺序里隐含的依赖（改顺序前先看这里；其余 S 成员都在事件或点击时才取，那时已全部装好）：
// - 安装时就读 S 的：panel.mjs 与 dock.mjs 调用 S.cards（tile.mjs 提供），所以 tile 先于 panel、dock；
// - 本文件最后建 ctx.marks 时按值取 S.face、S.named、S.where、S.name、S.edit、S.release、S.changed、S.hides、S.foldItem、S.badge，
//   提供者（tile、names、rename、snap、actions、pagemarks）都要在它之前装好；S.drawBar 由最后装的 media/marks.mjs 提供（它也补上 S.canSection 的播放器一侧），所以 ctx.marks 里用转发函数延迟取。
// - dock.mjs（panel、actions 之后）：dock、renderDock、markDock、reveal、shelfBooks、emptyKey、pinned、dockThumbs；
//   media/marks.mjs：drawPlayer、drawBar、canSection 的播放器一侧；pagemarks.mjs：badge。
extend({
  bmAdd: ['Add bookmark', '添加书签', 'しおりを追加', '책갈피 추가'],
  bmHold: ['Hold', '长按', '長押し', '길게'],
  bmEmpty: ['No bookmarks yet', '还没有书签', 'しおりはまだありません', '아직 책갈피가 없습니다'],
  bmNone: [
    'No bookmarks yet — hold F or Enter to add one',
    '还没有书签，长按 F 或 Enter 添加',
    'しおりはまだありません。F か Enter を長押しで追加',
    '아직 책갈피가 없습니다. F 또는 Enter를 길게 눌러 추가하세요',
  ],
  bmAllGone: [
    'The bookmarked files no longer exist',
    '书签所在的文件都已不存在',
    'しおりのファイルが見つかりません',
    '책갈피한 파일이 더 이상 없습니다',
  ],
  bmAdded: ['Bookmark added', '已添加书签', 'しおりを追加しました', '책갈피를 추가했습니다'],
  bmExists: [
    'There is already a bookmark here',
    '这里已有书签',
    'ここにはすでにしおりがあります',
    '여기에 이미 책갈피가 있습니다',
  ],
  bmKeep: ['Keep holding to add a bookmark', '继续按住添加书签', '押し続けるとしおりを追加', '계속 누르면 책갈피 추가'],
  bmN: ['Bookmark {n} / {m}', '书签 {n} / {m}', 'しおり {n} / {m}', '책갈피 {n} / {m}'],
  bmWrap: [
    'Back to the first bookmark',
    '已回到第一个书签',
    '最初のしおりに戻りました',
    '첫 번째 책갈피로 돌아왔습니다',
  ],
  bmWrapBack: [
    'Back to the last bookmark',
    '已回到最后一个书签',
    '最後のしおりに戻りました',
    '마지막 책갈피로 돌아왔습니다',
  ],
  bmPage: ['Page {n}', '第 {n} 页', '{n} ページ目', '{n}페이지'],
  bmGone: ['File missing', '文件已不存在', 'ファイルなし', '파일 없음'],
  bmDelete: ['Delete bookmark', '删除书签', 'しおりを削除', '책갈피 삭제'],
  secAdd: ['Add section bookmark', '添加区段书签', '区間しおりを追加', '구간 책갈피 추가'],
  secKeep: [
    'Keep holding to add a section bookmark',
    '继续按住添加区段书签',
    '押し続けると区間しおりを追加',
    '계속 누르면 구간 책갈피 추가',
  ],
  secAdded: ['Section bookmark added', '已添加区段书签', '区間しおりを追加しました', '구간 책갈피를 추가했습니다'],
  secUpdated: ['Section end updated', '已更新区段书签', '区間しおりを更新しました', '구간 책갈피를 업데이트했습니다'],
  secNone: [
    'No bookmark before this point to pair with — add a bookmark first',
    '前面没有可配对的书签，请先添加书签',
    'この位置より前に組になるしおりがありません。先にしおりを追加してください',
    '앞쪽에 짝지을 책갈피가 없습니다. 먼저 책갈피를 추가하세요',
  ],
  secHint: [
    'Sorted by “{sort}”: image section bookmarks and image fold mode only work when sorted by “Filename · ascending”',
    '当前是「{sort}」排序：图片的区段书签与图片折叠模式只在「文件名 · 正序」下可用',
    '現在の並び順は「{sort}」です：画像の区間しおりと画像の折りたたみモードは「ファイル名 · 昇順」でのみ使えます',
    '현재 정렬은 「{sort}」입니다: 이미지 구간 책갈피와 이미지 접기 모드는 「파일명 · 오름차순」에서만 사용할 수 있습니다',
  ],
  secSorted: [
    'Sorted by “{sort}”: image section bookmarks and image fold mode are unavailable',
    '「{sort}」排序下，图片的区段书签与图片折叠模式无法使用',
    '「{sort}」の並び順では、画像の区間しおりと画像の折りたたみモードは使えません',
    '「{sort}」 정렬에서는 이미지 구간 책갈피와 이미지 접기 모드를 사용할 수 없습니다',
  ],
  bmFolded: ['{n} bookmarks folded', '已折叠 {n} 个书签', '{n} 件のしおりを折りたたみ', '책갈피 {n}개 접힘'],
  bmAllFolded: [
    'The bookmarks are all in folded content',
    '书签都在被折叠的内容里',
    'しおりはすべて折りたたまれた部分にあります',
    '책갈피가 모두 접힌 내용 안에 있습니다',
  ],
  secDelete: ['Delete section bookmark', '删除区段书签', '区間しおりを削除', '구간 책갈피 삭제'],
  secStart: ['Section start', '区段起点', '区間の始点', '구간 시작'],
  secEnd: ['Section bookmark', '区段书签', '区間しおり', '구간 책갈피'],
  smEmpty: [
    'No bookmarks in the current list yet — hold F or Enter while reading to add one',
    '当前列表里还没有书签，阅读时长按 F 或 Enter 添加',
    '現在のリストにしおりはまだありません。読書中に F か Enter を長押しで追加',
    '현재 목록에 아직 책갈피가 없습니다. 읽는 중에 F 또는 Enter를 길게 눌러 추가하세요',
  ],
  smFiltered: [
    'No bookmarks in the current shelf filter results — clear or change the filters',
    '当前书架筛选结果中没有书签，可清除或更换筛选条件',
    '本棚の絞り込み結果にしおりはありません。絞り込みを解除するか変更してください',
    '현재 책장 필터 결과에 책갈피가 없습니다. 필터를 지우거나 바꿔 보세요',
  ],
  smOpenLabel: ['Full screen', '全屏书签', '全画面で表示', '전체 화면'],
  smEdgeLeft: [
    'Show shelf bookmarks at the left edge (when not pinned)',
    '书架书签未常驻时，鼠标移到左缘弹出',
    '本棚のしおりを固定していないとき、左端で表示',
    '책장 책갈피를 고정하지 않았을 때 왼쪽 가장자리에서 표시',
  ],
  smWidth: ['Bookmark list width', '书签列表宽度', 'しおり一覧の幅', '책갈피 목록 너비'],
});
export function install(ctx) {
  const mark = 'M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z';
  // 添加书签（bookmark-plus）是空心书签，与 bookmark 同形、里面没有「+」（书架封面上的实心书签是 bookmark 加填充，见 shelf.css）。
  // 区段书签的图标是方括号，造型同进度条上的区段标记（media/media.css：方角、较粗的线）：起点「[」（bm-start）、区段书签「]」（bm-end），
  // 区段书签这一功能（添加区段书签等）是一对靠得很近、上下错开嵌合的「[ ]」（bm-section）。
  const BRACKET = 'stroke-width="2.25" stroke-linejoin="miter" stroke-linecap="butt"';
  addIcons({
    bookmark: `<path d="${mark}"/>`,
    'bookmark-plus': `<path d="${mark}"/>`,
    'bm-start': `<path d="M15 4H9v16h6" ${BRACKET}/>`,
    'bm-end': `<path d="M9 4h6v16H9" ${BRACKET}/>`,
    'bm-section': `<path d="M11.5 4H6v14h5.5M12.5 6H18v14h-5.5" ${BRACKET}/>`,
  });
  const S = {}; // 子模块之间共享的函数与状态，各子模块在安装时登记自己的成员（S.last：最近一次跳到的书签，见 actions.mjs）
  // 图片区段因排序不可用时的原因与解决办法（悬停提示、点击 / 快捷键的提示共用一句）；可用时为空串。
  S.sectionHint = (book) => (!book || sectionable(book) ? '' : ctx.fmt('secHint', { sort: ctx.t(sortMode(book)) }));
  names(ctx, S);
  tiles(ctx, S);
  rename(ctx, S);
  snaps(ctx, S);
  panel(ctx, S);
  actions(ctx, S);
  startPick(ctx, S);
  ctx.on('select', () => {
    // 打开一本不是文件名正序、又有图片区段书签的书：提醒一次图片区段在这里无法使用（切换排序时的提醒在 reader/sort.mjs）。
    const b = ctx.current;
    if (b && !sectionable(b) && b.bookmarks?.some((m) => m.end && !isMedia(m)))
      say(ctx.fmt('secSorted', { sort: ctx.t(sortMode(b)) }));
    S.cancel();
    S.close();
    if (S.last?.book !== ctx.current) S.last = null;
    S.renderDock();
    S.reveal();
  });
  ctx.on('lang', () => {
    if (!S.panel.hidden) S.render();
    S.renderDock();
    for (const p of ctx.player.list()) {
      p.marks._sig = null;
      S.drawPlayer(p);
    }
  });
  // 别的窗口改了书签或存好了书签缩略图（windows.mjs）：书架书签列表随 'books' 更新，这里补上打开着的书签面板。
  ctx.on('synced', (book) => {
    if (book === ctx.current && !S.panel.hidden) S.render();
  });
  // 书签缩略图换了（本窗口截好，或别的窗口存好）：书签面板与书架书签栏只重建用到这些图的格子。
  S.thumbed = (keys) => {
    const set = new Set(keys.filter((k) => k.includes(':bm:')));
    if (!set.size) return;
    S.panelThumbs(set);
    S.dockThumbs(set);
  };
  ctx.on('thumbs', (keys) => S.thumbed(keys));

  dock(ctx, S);
  playerMarks(ctx, S);
  pageMarkers(ctx, S);
  // ranges(book,page)：一个媒体内生效的区段（秒）；entries(list 的结果)：列表里的项（区段书签单独一项，按位置排序）；
  // face / named / where / name：书签格子的内容、名称、位置说明、名称文字（全屏书架书签、设置封面共用）。
  // edit(item,book,bm,after)：就地重命名（rename.mjs）；release(格子)：列表摘下格子时停止它的懒截图（snap.mjs）。
  // drawBar(进度条,book,page,时长,seek)：在一条进度条上画出该文件的全部书签与区段（media/marks.mjs，文件详情框也用它）；
  // attachPlayer(ctx.player)：把进度条标记与「添加书签」按钮登记到播放器（media.mjs 建好 ctx.player 后调用）。
  // changed(book)：书签在别处（如 .pbf 导入，pbf.mjs）增改后，更新面板、书架书签列表和其他界面。
  // sectionable(book)：这本书的图片区段当前是否有效（只在文件名正序下，list.mjs）；sectionHint(book)：不可用时的原因与办法（一句话，可用时为空串），
  // 图片区段的各入口（添加区段书签、总控栏的图片折叠模式开关）悬停提示与点击提示都用它；canSection(播放器?)：此刻能不能添加区段书签（对象是图片且不是文件名正序时不能）。
  // 折叠块（全屏书架书签用）：hides(book) 这本书里所在页被折叠的项（判断函数，没有折叠为 null）、folds(项, hides) 合并、
  // foldItem(book, 一串项, 类名, 带字样) 列表里的折叠块（tile.mjs）。
  ctx.marks = {
    list,
    entries,
    pages: pageMarks,
    sig,
    badge: S.badge,
    spans,
    thumbKey: key,
    isMedia,
    mediaRanges,
    ranges: (book, page) => mediaRanges(book).get(page.name) ?? [],
    face: S.face,
    named: S.named,
    drawBar: (...a) => S.drawBar(...a),
    attachPlayer: (player) => S.attachPlayer(player),
    where: S.where,
    name: S.name,
    edit: S.edit,
    release: S.release,
    changed: S.changed,
    sectionable,
    sectionHint: S.sectionHint,
    canSection: (player) => S.canSection(player),
    hides: S.hides,
    folds,
    foldItem: S.foldItem,
  };
}
