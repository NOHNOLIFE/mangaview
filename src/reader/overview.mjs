import { extend } from '../core/lang.mjs';
import { install as sheets } from './overview-sheet.mjs';
import { install as pages } from './overview-pages.mjs';
import { install as shelfmarks } from './overview-marks.mjs';
import { addIcons } from '../ui/icons.mjs';
// 全屏总览：
// · 全屏缩略图：缩略图栏顶部的按钮，或快捷键 V / ]。整本书的页面排成规整网格或瀑布流，只为可见范围创建元素；
//   缩略图与缩略图栏共用会话内存缓存（thumbs.mjs），再次打开、切书后回来都不必重读原图。
// · 全屏书架书签：书架书签列表顶部的按钮，或快捷键 C / [。阅读列表里各书的书签按书分组。
// 标题行的「显示模式」按钮（ui/viewmode.mjs）在全图显示（等大的格子、完整显示，默认）/ 填充（等大的格子、等比放大裁剪）/ 瀑布流之间轮换，
// 两个界面各存各的（布局类偏好 ovPagesView / ovMarksView）；旧的共用偏好 ovLayout 为瀑布流时首次沿用，之后删掉旧键。
// 面板里 WASD / 方向键按网格行列（瀑布流按列）移动选中；鼠标移到哪格就选中哪格，悬停与键盘共用同一个选中样式（缩小 + 描边，不遮挡相邻格）。
// 空格 / Enter 或点击跳过去并关闭。
// 标题行的搜索框：输入即过滤，键盘选择只在结果内移动；打开时焦点仍在列表上，/ 或 Ctrl+F 聚焦搜索框，搜索框内 Esc 先清空并回到列表。
// 搜索框旁的「过滤」按钮弹出「图片 / 视频 / 音频」开关，按页（书签所在页）的类型过滤，可多选，全不选等于不限，有类型开着时按钮显示为按下；
// 没有结果时的一键清除连同类型一起清除。点列表的空白处（格子之间、列表下方）即关闭，与关闭按钮一样（拖动滚动过的不算）。
// 搜索词和类型只在本次打开期间有效，关闭即清空，不影响上一本 / 下一本和书签跳转。
// 标题行右侧依次是搜索框、过滤、显示模式、书架（橙色加宽的按钮）、关闭；不显示按键说明（键位见键鼠操作图示）。
// 标题行的书架按钮（或 B）在上层打开书架，全屏界面留在下面：书架里切书时全屏缩略图跟着换成新书，关闭书架后回到全屏界面（全屏书签按书架的最新状态重排）。
// 两个全屏界面与缩略图栏里的视频、音频（全屏书签里是视频、音频书签）悬停或键盘选中时显示文件详情框（media/filecard.mjs），不设提示。
// 本文件是入口：文案、图标、按顺序装配面板外壳（overview-sheet.mjs）、全屏缩略图（overview-pages.mjs）、全屏书架书签（overview-marks.mjs），
// 以及缩略图栏顶部的打开按钮和缩略图栏的文件详情框。
extend({
  ovOpen: ['Full-screen thumbnails (V)', '全屏缩略图（V）', '全画面サムネイル（V）', '전체 화면 미리보기 (V)'],
  smOvOpen: [
    'Full-screen shelf bookmarks (C)',
    '全屏书架书签（C）',
    '全画面の本棚しおり（C）',
    '전체 화면 책장 책갈피 (C)',
  ],
  ovFilter: ['Filter by type', '按类型过滤', '種類で絞り込み', '유형으로 필터'],
  pvOpenLabel: ['Full screen', '全屏缩略图', '全画面で表示', '전체 화면'],
  ovPos: ['Page {n} / {m}', '第 {n} / {m} 页', '{n} / {m} ページ', '{n} / {m} 페이지'],
  ovShelf: ['Bookshelf (B)', '书架（B）', '本棚（B）', '책장 (B)'],
  ovFindPages: ['Search file names', '搜索文件名', 'ファイル名を検索', '파일 이름 검색'],
  ovFindMarks: [
    'Search titles, file names',
    '搜索作品名、文件名',
    '作品名・ファイル名を検索',
    '작품명, 파일 이름 검색',
  ],
  ovNoMatch: ['No matching items', '没有匹配的项', '一致する項目はありません', '일치하는 항목 없음'],
  ovClear: ['Clear search', '清除搜索', '検索をクリア', '검색 지우기'],
});
// 侧栏顶部“打开全屏”按钮的图标（2×2 网格）；模块加载时就放进 sprite，书签列表安装时即可引用。
addIcons({
  overview:
    '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
});
// 两个全屏界面的显示模式偏好；旧版两者共用的 ovLayout（'grid' | 'masonry'）为瀑布流时首次沿用到两个新键，之后删掉旧键。
const VIEW_KEYS = ['ovPagesView', 'ovMarksView'];
function migrateView({ get, put, dropKey }) {
  const old = get('ovLayout');
  if (old == null) return;
  if (old === 'masonry') for (const k of VIEW_KEYS) if (get(k) == null) put(k, 'masonry');
  dropKey('ovLayout');
}
export function install(ctx) {
  const { t, make } = ctx;
  ctx.dropKey('overview');
  ctx.dropKey('smOverview'); // 旧版“鼠标移入上角打开”的两个开关已移除
  for (const k of VIEW_KEYS) ctx.prefs.add(k);
  migrateView(ctx);
  const kit = sheets(ctx);
  const thumbs = pages(ctx, kit);
  const shelfSheet = shelfmarks(ctx, kit);

  // ---- 缩略图栏顶部：占满整行的块状“全屏缩略图”按钮（图标、文字、页数；书架书签列表的同款按钮见 bookmarks.mjs，两侧镜像、等高）----
  // 浮动弹出和常驻时都可用；浮动时点开后先收起窄条。
  const panel = document.getElementById('panel'),
    pvHead = make('div', 'side-head pv-head'),
    pvName = make('span', 'side-title'),
    pvCount = make('span', 'count');
  const pvOpen = ctx.iconButton(
    'overview',
    '',
    () => {
      if (thumbs.open() && !document.body.classList.contains('docked')) ctx.fade(panel, false);
    },
    'side-open',
  );
  pvOpen.append(pvName, pvCount);
  pvHead.append(pvOpen);
  panel.prepend(pvHead);
  function pvSync() {
    pvName.textContent = t('pvOpenLabel');
    pvCount.textContent = ctx.current?.pages.length || '';
    pvOpen.title = t('ovOpen');
    pvOpen.setAttribute('aria-label', t('ovOpen'));
  }
  pvSync();
  ctx.on('select', pvSync);
  ctx.on('books', pvSync);
  ctx.on('lang', pvSync);
  // 缩略图栏里的视频、音频：悬停 / 聚焦时显示文件详情框（media/filecard.mjs），取代提示；浮出的缩略图栏淡入完成后才弹。
  const nav = document.getElementById('preview');
  ctx.fileCard?.attach(
    nav,
    (target) => {
      const node = target.closest('.page'),
        book = ctx.current,
        page = node && nav.contains(node) ? book?.pages[+node.dataset.n - 1] : null;
      return page && page.name === node.dataset.name ? { el: node, book, page } : null;
    },
    { ready: () => ctx.settled(panel) },
  );
  ctx.overview = { thumbs, shelfmarks: shelfSheet };
}
