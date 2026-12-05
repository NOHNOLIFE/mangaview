import type { Book, Bookmark, ImageBookmark, MediaBookmark, Page, PageName, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type {
  FoldRunItem,
  HerePos,
  MarkHideFn,
  MarkItem,
  MarkPos,
  MarkRef,
  MarksApi,
  OriginLook,
  PageMarkSummary,
  TargetPos,
} from './types.ts';
import { extend } from '../core/lang.ts';
import { list, folds, isMedia, key, pageMarks, sig } from './list.ts';
import { install as names } from './names.ts';
import { install as tiles } from './tile.ts';
import { install as rename } from './rename.ts';
import { install as snaps } from './snap.ts';
import { install as panel } from './panel.ts';
import { install as actions } from './actions.ts';
import { install as origin } from './origin.ts';
import { install as dock } from './dock.ts';
import { install as playerMarks } from '../media/marks.ts';
import { install as pageMarkers } from './pagemarks.ts';

export interface MediaPlayer {
  book: Book;
  page: Page;
  kind: 'video' | 'audio';
  state: string;
  el: HTMLMediaElement;
  marks?: { _sig: string | null };
}
export interface ThumbView {
  url: string;
  w: number;
  h: number;
}
export interface HotTracker {
  readonly hot: HTMLElement | null;
  set(next: HTMLElement | null): void;
  refresh(): void;
  destroy(): void;
}
export type TileListEl = HTMLElement & { mvHot?: HotTracker };
export type MarkTileEl = HTMLElement & { _cur?: boolean; _tk?: string; _bare?: boolean };
export interface TileItemInfo {
  item: MarkTileEl;
  book: Book | undefined;
  bm: Bookmark | undefined;
  id: string | undefined;
  gone: boolean;
}
export interface LastJump {
  id: string;
  top: number;
  book: Book | null;
  t: Seconds | null;
}
export interface MarksShared {
  thumbed(keys: string[]): void;
  where(book: Book, x: MarkItem): string;
  name(book: Book | null | undefined, bm: Bookmark | null | undefined): string;
  fresh(book: Book, pageName: PageName): string;
  fallback(book: Book, bm: Bookmark): string;
  rename(book: Book, bm: Bookmark, value: string | null | undefined): Promise<boolean>;
  tile(book: Book, x: MarkItem, withBook?: boolean): MarkTileEl;
  tileSig(book: Book, x: MarkItem, withBook?: boolean): string;
  face(tile: HTMLElement, img: HTMLImageElement, book: Book, x: MarkItem, profile?: 'lite' | 'full'): void;
  named(tile: HTMLElement, book: Book, bm: Bookmark): void;
  cards(box: TileListEl, opts?: { ready?: () => boolean }): void;
  itemOf(el: Element | null | undefined): TileItemInfo | null;
  ratio(): string;
  hides(book: Book | null | undefined): MarkHideFn | null;
  foldItem(book: Book, run: readonly FoldRunItem[], cls: string): MarkTileEl;
  foldSig(book: Book, run: readonly FoldRunItem[]): string;
  edit(item: HTMLElement, book: Book | null | undefined, bm: Bookmark | null | undefined, after?: () => void): void;
  editItem(item: HTMLElement): void;
  editing(box?: Element | null): boolean;
  later(fn: () => void): void;
  snap(book: Book, bm: ImageBookmark, page: Page, p: HerePos, vw: number, vh: number): Promise<void>;
  shoot(book: Book, bm: MediaBookmark, player: MediaPlayer): Promise<void>;
  dropThumb(k: string): Promise<void>;
  paint(
    holder: HTMLElement,
    img: HTMLImageElement,
    book: Book,
    x: MarkItem,
    settled?: (th: ThumbView | null) => void,
  ): void;
  release(el: HTMLElement): void;
  panel: HTMLDivElement;
  render(now?: boolean): void;
  followPanel(): void;
  close(): void;
  panelThumbs(keys: Set<string>): void;
  last: LastJump | null;
  goTo(book: Book, x: MarkItem): void;
  add(player?: MediaPlayer): Promise<boolean>;
  markRange(player?: MediaPlayer): Promise<boolean> | undefined;
  target(player?: MediaPlayer): TargetPos | null;
  here(): HerePos | null;
  seat(i: number, m: MarkPos | Bookmark): number;
  starts(): number[] | null;
  drop(book: Book, bm: Bookmark): Promise<void>;
  changed(book: Book): void;
  jumpTo(id: string): void;
  nearest(order?: () => Book[]): MarkRef | null;
  cancel(): void;
  originLook(book: Book | null | undefined, page: Page): OriginLook;
  showOrigin(book: Book | null | undefined, page: Page, player?: MediaPlayer): boolean;
  dock: HTMLElement;
  renderDock(): void;
  markDock(): void;
  reveal(force?: boolean): void;
  shelfBooks(): Book[];
  emptyKey(): string;
  pinned(): boolean;
  dockThumbs(keys: Set<string>): void;
  drawPlayer(p: MediaPlayer): void;
  drawBar: MarksApi['drawBar'];
  attachPlayer(player: unknown): void;
  badge(m: Pick<PageMarkSummary, 'n'>): HTMLSpanElement;
}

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
export function install(ctx: Ctx): void {
  const S = {} as MarksShared;
  // 安装顺序依赖：tiles 须先于 panel/dock（安装时即调用 S.cards）；names..pageMarkers 须先于下方按值拷贝到 ctx.marks；
  // S.drawBar 由最后安装的 playerMarks 提供，故 ctx.marks.drawBar 通过转发函数延迟读取。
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
    for (const p of ctx.player.list() as MediaPlayer[]) {
      if (p.marks) p.marks._sig = null;
      S.drawPlayer(p);
    }
  });
  // 跨窗同步时 dock 已随 'books' 更新，这里只补重画打开着的面板
  ctx.on('synced', (book) => {
    if (book === ctx.current && !S.panel.hidden) S.render();
  });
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
    markRange: (player) => S.markRange(player as MediaPlayer | undefined),
    target: (player) => S.target(player as MediaPlayer | undefined),
    here: () => S.here(),
    seat: (i, pos) => S.seat(i, pos),
    starts: () => !!S.starts(),
    originLook: (book, page) => S.originLook(book, page),
    showOrigin: (book, page, player) => S.showOrigin(book, page, player as MediaPlayer | undefined),
    hides: S.hides,
    folds,
    foldItem: S.foldItem,
  };
}
