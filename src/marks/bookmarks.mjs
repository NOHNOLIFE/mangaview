import { extend } from '../core/lang.mjs';
import { list, folds, isMedia, key, pageMarks, sig } from './list.mjs';
import { install as names } from './names.mjs';
import { install as tiles } from './tile.mjs';
import { install as rename } from './rename.mjs';
import { install as snaps } from './snap.mjs';
import { install as panel } from './panel.mjs';
import { install as actions } from './actions.mjs';
import { install as origin } from './origin.mjs';
import { install as dock } from './dock.mjs';
import { install as playerMarks } from '../media/marks.mjs';
import { install as pageMarkers } from './pagemarks.mjs';
// 书签：book.bookmarks=[{id,page,f,created,end?,name?}]：page 是书签所在页的页名（引用 book.pages[].name，重新排序后仍有效），name 是书签的显示名，
// created 是创建时间（毫秒时间戳）。缩略图存在 thumbs store 的 `${book.id}:bm:${id}`。
// 媒体（视频、音频）书签记录时间点而不是页内位置：{id,page,t(秒，毫秒精度),created,name,named?,pbfName?,from?}。
// 名称（names.mjs）：name 为完整的名称字符串，媒体书签都有，图片书签只在手动改名后有；named：手动改过；pbfName：.pbf 里的原名（pbf.mjs）；from：来源（'pbf'）。
// 旧存档里的 end 字段（区段书签的终点）不再读写，也不转换。
// 「标记范围」取代了区段书签：入口（长按 Shift+F / Shift+Enter、书签面板与文件行的按钮）调用 ctx.marks.markRange，它转给 ctx.range.mark（marks/range.mjs，规则在 core/range.mjs，
// 添加对话框在 marks/addto.mjs）；虚拟书的页上还有「在原书中显示」（origin.mjs）。
// 本文件是书签功能的入口：文案、图标、按顺序安装各子模块（共享对象 S 上登记彼此要用的函数与状态），登记跨子模块的事件，对外提供 ctx.marks。
// 共享对象 S 的成员（提供者 → 成员；各子模块按下面的顺序安装，后装的成员在使用处才取，安装时只有先装的可用）：
// - 本文件：thumbed(keys)；panel / dock 之外各模块经 S.changed 通知列表与其他界面重画。
// - names.mjs：where、name、fresh、fallback、rename。
// - tile.mjs：tile、tileSig、face、named、cards、itemOf、ratio、hides、foldItem、foldSig（列表项、折叠块；listview.mjs 的 markGrid 用）。
// - rename.mjs：edit、editItem、editing、later。
// - snap.mjs：snap、shoot、dropThumb、paint、mediaBadge、release。
// - panel.mjs：panel、render、followPanel、close、panelThumbs；actions.mjs：last（最近一次跳到的书签）、goTo、add、markRange、target、here、seat、starts、drop、
//   changed、jumpTo、nearest、cancel；origin.mjs：originLook、showOrigin。
// 安装顺序里隐含的依赖（改顺序前先看这里；其余 S 成员都在事件或点击时才取，那时已全部装好）：
// - 安装时就读 S 的：panel.mjs 与 dock.mjs 调用 S.cards（tile.mjs 提供），所以 tile 先于 panel、dock；
// - 本文件最后建 ctx.marks 时按值取 S.face、S.named、S.where、S.name、S.edit、S.release、S.changed、S.hides、S.foldItem、S.badge，
//   提供者（tile、names、rename、snap、actions、pagemarks）都要在它之前装好；S.drawBar 由最后装的 media/marks.mjs 提供，所以 ctx.marks 里用转发函数延迟取。
// - dock.mjs（panel、actions 之后）：dock、renderDock、markDock、reveal、shelfBooks、emptyKey、pinned、dockThumbs；
//   media/marks.mjs：drawPlayer、drawBar、attachPlayer；pagemarks.mjs：badge。
extend({
  smOpenLabel: ['Full screen', '全屏书签', '全画面で表示', '전체 화면'],
  bmAdd: ['Add bookmark', '添加书签', 'しおりを追加', '책갈피 추가'],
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
  rangeMark: ['Mark range', '标记范围', '範囲をマーク', '범위 표시'],
  rangeKeep: ['Keep holding to mark a range', '继续按住标记范围', '押し続けると範囲をマーク', '계속 누르면 범위 표시'],
  bmFolded: ['{n} bookmarks folded', '已折叠 {n} 个书签', '{n} 件のしおりを折りたたみ', '책갈피 {n}개 접힘'],
  // 跨书的折叠块（书架书签栏）：n 个书签，m 本书。
  bmFoldedBooks: [
    '{n} bookmarks folded ({m} books)',
    '已折叠 {n} 个书签（{m} 本书）',
    '{n} 件のしおりを折りたたみ（{m} 冊）',
    '책갈피 {n}개 접힘 ({m}권)',
  ],
  bmAllFolded: [
    'The bookmarks are all in folded content',
    '书签都在被折叠的内容里',
    'しおりはすべて折りたたまれた部分にあります',
    '책갈피가 모두 접힌 내용 안에 있습니다',
  ],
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
  smEdgeLeft: [
    'Show shelf bookmarks at the left edge (when not pinned)',
    '鼠标移到左缘时弹出书架书签（未固定时）',
    '左端で本棚のしおりを表示（固定していないとき）',
    '왼쪽 가장자리에서 책장 책갈피 표시 (고정하지 않았을 때)',
  ],
  smWidth: ['Bookmark list width', '书签列表宽度', 'しおり一覧の幅', '책갈피 목록 너비'],
});
export function install(ctx) {
  const S = {}; // 子模块之间共享的函数与状态，各子模块在安装时登记自己的成员（S.last：最近一次跳到的书签，见 actions.mjs）
  names(ctx, S);
  tiles(ctx, S);
  rename(ctx, S);
  snaps(ctx, S);
  panel(ctx, S);
  actions(ctx, S);
  origin(ctx, S);
  ctx.on('select', () => {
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
  // face / named / where / name：书签格子的内容、名称、位置说明、名称文字（全屏书架书签、设置封面共用）。
  // edit(item,book,bm,after)：就地重命名（rename.mjs）；release(格子)：列表摘下格子时停止它的懒截图（snap.mjs）。
  // drawBar(进度条,book,page,时长,seek)：在一条进度条上画出该文件的全部书签（media/marks.mjs，文件详情框也用它）；
  // attachPlayer(ctx.player)：把进度条标记与「添加书签」按钮登记到播放器（media.mjs 建好 ctx.player 后调用）。
  // changed(book)：书签在别处（如 .pbf 导入，pbf.mjs）增改后，更新面板、书架书签列表和其他界面。
  // markRange(播放器?)：标记范围（转给 ctx.range.mark）；target(播放器?) → {i, page, f | t, player?} | null：此刻「添加书签」会加在哪里（图片取屏幕中央，媒体取它的当前时间），
  // here() 屏幕中央所在的图与图内位置，seat(序号, {f} | {t}) 滑到那里并落焦（媒体再定位到时间），starts() 版面是否就绪（标记范围与「在原书中显示」用）；
  // originLook(书, 页) → {shown, why, label}、showOrigin(书, 页, 播放器?)：「在原书中显示」按钮的状态与动作（origin.mjs，按钮在 media/trackbar.mjs 的 markKit 里）。
  // 折叠块（全屏书架书签用）：hides(book) 这本书里所在页被折叠的项（判断函数，没有折叠为 null）、folds(项, hides) 合并、
  // foldItem(book, 一串项, 类名) 列表里的折叠块（tile.mjs）。
  // 下面标「待统筹删除」的成员是区段书签退役后别组的文件还在用的，只留一个不起作用的版本：entries（原样返回）、spans（空）、ranges（空数组）、
  // mediaRanges（空表）、sectionable（真）、sectionHint（空串）、canSection（真）。
  ctx.marks = {
    list,
    pages: pageMarks,
    sig,
    badge: S.badge,
    thumbKey: key,
    isMedia,
    face: S.face,
    named: S.named,
    drawBar: (...a) => S.drawBar(...a),
    attachPlayer: (player) => S.attachPlayer(player),
    where: S.where,
    name: S.name,
    edit: S.edit,
    release: S.release,
    changed: S.changed,
    markRange: (player) => S.markRange(player),
    target: (player) => S.target(player),
    here: () => S.here(),
    seat: (i, pos) => S.seat(i, pos),
    starts: () => !!S.starts(),
    originLook: (book, page) => S.originLook(book, page),
    showOrigin: (book, page, player) => S.showOrigin(book, page, player),
    hides: S.hides,
    folds,
    foldItem: S.foldItem,
  };
}
