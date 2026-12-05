import { extend } from '../core/lang.ts';
import { install as sheets } from './overview-sheet.ts';
import { install as pages } from './overview-pages.ts';
import { install as shelfmarks } from './overview-marks.ts';
import type { Ctx } from '../types/ctx.ts';
// 全屏总览入口：注册视图偏好、装配全屏缩略图与书架书签面板，并挂接缩略图栏顶部按钮与文件详情框。
extend({
  pvOpenLabel: ['Full screen', '全屏缩略图', '全画面で表示', '전체 화면'],
  ovOpen: ['Full-screen thumbnails (V)', '全屏缩略图（V）', '全画面サムネイル（V）', '전체 화면 미리보기 (V)'],
  smOvOpen: [
    'Full-screen shelf bookmarks (C)',
    '全屏书架书签（C）',
    '全画面の本棚しおり（C）',
    '전체 화면 책장 책갈피 (C)',
  ],
  ovFilter: ['Filter by type', '按类型筛选', '種類で絞り込み', '유형으로 필터'],
  ovPos: ['Page {n} / {m}', '第 {n} / {m} 页', '{n} / {m} ページ', '{n} / {m} 페이지'],
  ovShelf: ['Bookshelf (B)', '书架（B）', '本棚（B）', '책장 (B)'],
  ovFindPages: ['Search file names', '搜索文件名', 'ファイル名を検索', '파일 이름 검색'],
  ovFindMarks: [
    'Search titles, file names',
    '搜索作品名、文件名',
    '作品名・ファイル名を検索',
    '작품명, 파일 이름 검색',
  ],
  ovNoMatch: ['No matching items', '没有符合条件的项', '該当する項目はありません', '일치하는 항목 없음'],
  ovClear: ['Clear search', '清除搜索', '検索をクリア', '검색 지우기'],
});
const VIEW_KEYS = ['ovPagesView', 'ovMarksView'] as const;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
export function install(ctx: Ctx): void {
  const { t, make } = ctx;
  for (const k of VIEW_KEYS) ctx.prefs.add(k);
  const kit = sheets(ctx);
  const thumbs = pages(ctx, kit);
  const shelfSheet = shelfmarks(ctx, kit);

  const panel = $('panel'),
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
  function pvSync(): void {
    pvName.textContent = t('pvOpenLabel');
    pvCount.textContent = String(ctx.current?.pages.length || '');
    pvOpen.title = t('ovOpen');
    pvOpen.setAttribute('aria-label', t('ovOpen'));
  }
  pvSync();
  ctx.on('select', pvSync);
  ctx.on('books', pvSync);
  ctx.on('marks', (b) => b === ctx.current && pvSync());
  ctx.on('lang', pvSync);
  // 浮出的缩略图栏需等淡入动画结束后才弹出文件详情框。
  const nav = $('preview');
  ctx.fileCard.attach(
    nav,
    (target: Element) => {
      const node = target.closest<HTMLElement>('.page'),
        book = ctx.current,
        page = node && nav.contains(node) ? book?.pages[+node.dataset.n! - 1] : null;
      return page && node && book && page.name === node.dataset.name ? { el: node, book, page } : null;
    },
    { ready: () => ctx.settled(panel) },
  );
  ctx.overview = { thumbs, shelfmarks: shelfSheet };
}
