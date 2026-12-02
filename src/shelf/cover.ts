import type { Ctx } from '../types/ctx.ts';
import type { Book, Page } from '../types/model.ts';
import type { Todo } from '../types/runtime.ts';
import type { MarkItem } from '../marks/types.ts';
import { extend } from '../core/lang.ts';
import { forget } from '../reader/thumbs.ts';
import { grabFrame, frameOf } from '../reader/grab.ts';
import { pageKind, at } from '../core/model.ts';
import { expired } from '../core/status.ts';
import { install as bookCover, COVER_RATIO, customKey } from './bookcover.ts';
import { dialogHeader, onClosed } from '../ui/dialog.ts';
import { sayKey } from '../ui/dom.ts';
import { bookName } from '../ui/virtmark.ts';
import { setCur, hotTracker, setTier } from '../ui/tilekit.ts';
import { columns } from '../core/tilegrid.ts';
// 自定义封面：书架卡片的「设置封面」列出这本书的全部书签缩略图，点选其一即设为封面；「重置封面」恢复默认封面。对所有书可用。
// 「设置为封面」（ctx.actions.setCover，书签面板的小按钮；可用与否见 ctx.canSetCover）：不必先有书签，直接以当前画面作自定义封面。
// 书的当前封面（音频的图用）见 bookcover.ts，在这里一并安装。
// 列表是图片化列表的格子（规则见 {HiBako_H}/pwa/docs/guide/tile-ui.md，full 轮廓）：.cp-item 同时是 .tile（格子内容见 marks/tile.ts 的 face，没有悬停按钮）；
// hot = 悬停 / 键盘聚焦（hotTracker 一份委托）；cur = 当前封面所用的书签（强调色环，aria-current）；档位按对话框里的列宽在打开与窗口缩放时切一次 .cp-grid 的 data-tier。
// 自定义封面是一份独立的压缩小图，存在 thumbs 的 `${book.id}:custom`，记录为 book.customCover={bm,r,at}（r：高宽比，瀑布流按它排版；at：设置时间，卡片据此判断要不要换图）。
// 之后删除该书签、刷新、恢复、重新导入都不改变它；随书目和缩略图进入备份。它不参与识别：恢复用的指纹（book.fp）只来自默认封面。
extend({
  coverSet: ['Set cover', '设置封面', '表紙を設定', '표지 설정'],
  coverNone: [
    'This book has no bookmarks yet. Add a bookmark first, then pick it here.',
    '这本书还没有书签，请先添加书签再来选择。',
    'この本にはまだしおりがありません。先にしおりを追加してから選んでください。',
    '이 책에는 아직 책갈피가 없습니다. 먼저 책갈피를 추가한 뒤 여기서 선택하세요.',
  ],
  coverReset: ['Reset cover', '重置封面', '表紙をリセット', '표지 초기화'],
  coverDone: ['Cover set', '已设置封面', '表紙を設定しました', '표지를 설정했습니다'],
  coverHere: ['Set as cover', '设置为封面', '表紙に設定', '표지로 설정'],
  coverResetDone: [
    'Cover reset to the default',
    '已恢复默认封面',
    '既定の表紙に戻しました',
    '기본 표지로 되돌렸습니다',
  ],
});
interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface ThumbData {
  blob: Blob;
  w: number;
  h: number;
}
interface VideoPlayer {
  book: Book;
  page: Page;
  kind: string;
  state?: string;
  el?: HTMLVideoElement | null;
}
interface CoverTarget {
  b: Book;
  page: Page;
  f?: number;
  player: VideoPlayer | null;
}
// 封面按卡片的默认比例（高:宽 = COVER_RATIO，bookcover.ts）从书签所在的图上截取：整宽，以书签的页内位置为中心；图比这更矮就取整张。尺寸未知时取整张。
function cropFor(page: Page | null | undefined, f: number): CropRect | null {
  if (!page?.w || !page?.h) return null;
  const h = Math.min(page.h, Math.round(page.w * COVER_RATIO));
  return { x: 0, y: Math.round(Math.min(page.h - h, Math.max(0, f * page.h - h / 2))), w: page.w, h };
}
export function install(ctx: Ctx): void {
  const { t, make } = ctx;
  bookCover(ctx);
  const dialog = make('dialog', 'cover-pick'),
    name = make('span', 'cp-name'),
    hint = make('p', 'cp-hint empty'),
    grid = make('div', 'cp-grid'),
    foot = make('div', 'cp-foot'),
    resetBtn = make('button');
  dialog.setAttribute('aria-labelledby', 'coverTitle');
  const { head, title, sync } = dialogHeader({ id: 'coverTitle', onClose: () => dialog.close() }) as {
      head: HTMLElement;
      title: HTMLHeadingElement;
      sync: (text: string) => void;
    },
    heading = make('div', 'cp-title');
  heading.append(title, name);
  head.prepend(heading);
  foot.append(resetBtn);
  dialog.append(head, hint, grid, foot);
  document.body.append(dialog);
  hotTracker(grid, { tile: '.cp-item' } as { pin?: () => false }); // TODO(type): ui/tilekit.ts（nocheck）推断的选项类型漏了 tile
  // 格子宽度：与 cover.css 的 .cp-grid（auto-fill、最小 96px、间距 8px、左右内边距 18px）同一算法，只在打开与窗口缩放时算一次。
  const tier = () => setTier(grid, columns(Math.max(0, grid.clientWidth - 36), { min: 96, gap: 8 }).w);
  let book: Book | null = null;
  function open(b: Book | null | undefined): void {
    if (!b || dialog.open) return;
    book = b;
    sync(t('coverSet'));
    bookName(name, ctx.title(b), ctx.virtual.is(b));
    name.title = ctx.title(b);
    resetBtn.textContent = t('coverReset');
    resetBtn.disabled = !b.customCover;
    // 音频书签没有画面，不列出；视频书签用书签时间点的画面。
    const items = (ctx.marks.list(b) as MarkItem[]).filter(
      (x) => !(ctx.marks.isMedia(x.bm) && x.i >= 0 && pageKind(b.pages[x.i]) === 'audio'),
    );
    // 有书签时不需要说明（点选即可）；没有书签时提示先添加。
    hint.textContent = items.length ? '' : t('coverNone');
    hint.hidden = !!items.length;
    dialog.style.setProperty('--bm-ar', ctx.shelfmarks.ratio());
    grid.replaceChildren(
      ...items.map((x) => {
        const btn = make('button', 'cp-item'),
          img = make('img');
        img.alt = '';
        img.draggable = false;
        btn.setAttribute('aria-label', ctx.marks.where(b, x));
        ctx.marks.face(btn, img, b, x, 'full');
        if (b.customCover?.bm === x.bm.id) setCur(btn, true);
        btn.onclick = () => {
          dialog.close();
          ctx.safe(choose)(b, x);
        };
        return btn;
      }),
    );
    dialog.showModal();
    tier();
    window.addEventListener('resize', tier);
    (
      (grid.querySelector('.is-cur') || grid.firstChild || head.querySelector('.icon-btn')) as HTMLElement | null
    )?.focus();
  }
  // 保存为这本书的自定义封面（bm：所用书签的 id，直接取当前画面时为 null）；书架卡片、音频的图随 'cover' 事件更新。
  async function apply(b: Book, th: ThumbData, bm: string | null): Promise<void> {
    if (!ctx.books.has(b.id)) return; // 期间这本书已被删除
    await ctx.saveThumb(customKey(b.id), th);
    b.customCover = { bm, r: th.h / th.w, at: Date.now() };
    await ctx.persist(b);
    ctx.coverChanged(b.id);
    ctx.refreshCard(b);
    sayKey('coverDone', undefined);
  }
  // 源文件可读时按封面尺寸从书签位置重新截取，读不到（过期、句柄失效、图片已不存在）时用现有的书签缩略图。
  async function choose(b: Book, x: MarkItem): Promise<void> {
    let th: ThumbData | null = null;
    const page = x.i >= 0 ? b.pages[x.i] : null;
    if (page && !expired(b))
      try {
        const file = await ctx.source(b, page);
        th = ctx.marks.isMedia(x.bm)
          ? await grabFrame(file, x.bm.t ?? 0, { width: 320 })
          : await ctx.makeThumb(file, { width: 320, crop: cropFor(page, x.bm.f ?? 0) as unknown as Todo }); // TODO(type): reader/types.ts 的 makeThumb 把 crop 标成 Todo（函数类型），实为 CropRect | null
      } catch {}
    if (!th) {
      const rec = await ctx.thumbs('get', ctx.marks.thumbKey(b, x.bm));
      if (rec?.blob) th = { blob: rec.blob, w: rec.w, h: rec.h };
    }
    if (!th) {
      sayKey('failed', undefined);
      return;
    }
    await apply(b, th, x.bm.id);
  }
  // 「设置为封面」的对象：给了播放器（之后的文件栏可传入选中的媒体）就是它，否则是视窗中心所在的页；f 为视窗中心在该页内的位置。
  // 单文件模式下取该页的阅读位置（view.anchor()）。音频没有画面，返回 null。
  function here(player?: unknown): CoverTarget | null {
    const b = ctx.current,
      view = ctx.view;
    if (!b?.pages.length) return null;
    if (player) {
      const p = player as VideoPlayer;
      return p.book === b && p.kind === 'video' ? { b, page: p.page, player: p } : null;
    }
    const panes = view.panes as unknown as Array<{ starts: number[] }>;
    const s = panes[0].starts;
    if (s.length !== b.pages.length + 1) return null;
    let i: number, f: number;
    if (view.single) {
      const a = view.anchor() as { name: string; f: number } | null;
      i = a ? b.pages.findIndex((p) => p.name === a.name) : -1;
      f = a?.f ?? 0.5;
    } else ({ i, f } = at(s, (view.top as unknown as number) + ctx.main.clientHeight / 2));
    const page = b.pages[i],
      kind = page && pageKind(page);
    if (!page || kind === 'audio') return null;
    return {
      b,
      page,
      f,
      player:
        kind === 'video'
          ? ((ctx.player.list() as VideoPlayer[]).find((p) => p.book === b && p.page === page) ?? null)
          : null,
    };
  }
  // 以当前画面作封面：图片按封面比例、以视窗中心为准截取（与用书签设封面同一套截取，cropFor）；视频取当前帧（播放器还没画面时按它的播放位置从文件截取）。
  async function setCover(player?: unknown): Promise<void> {
    const h = here(player);
    if (!h) return;
    const { b, page } = h;
    let th: ThumbData | null = null;
    try {
      if (pageKind(page) === 'video') {
        const p = h.player,
          v = p?.el;
        if (v && p.state === 'ready' && v.readyState >= 2 && !v.seeking) th = await frameOf(v, { width: 320 });
        else
          th = await grabFrame(
            await ctx.source(b, page),
            (p && (ctx.player.api as unknown as { time(p: VideoPlayer): number }).time(p)) || 0,
            { width: 320 },
          );
      } else
        th = await ctx.makeThumb(await ctx.source(b, page), {
          width: 320,
          crop: cropFor(page, h.f ?? 0.5) as unknown as Todo,
        });
    } catch {}
    if (!th) {
      sayKey('failed', undefined);
      return;
    }
    await apply(b, th, null);
  }
  async function reset(b: Book): Promise<void> {
    if (!b.customCover) return;
    delete b.customCover;
    await ctx.persist(b);
    forget(customKey(b.id));
    await ctx.thumbs('delete', customKey(b.id));
    ctx.coverChanged(b.id);
    ctx.refreshCard(b);
    sayKey('coverResetDone', undefined);
  }
  resetBtn.onclick = () => {
    const b = book;
    dialog.close();
    if (b) ctx.safe(reset)(b);
  };
  onClosed(dialog, () => {
    window.removeEventListener('resize', tier);
    book = null;
    grid.replaceChildren();
  });
  ctx.pickCover = open;
  ctx.actions.setCover = setCover;
  ctx.canSetCover = (player) => !!here(player);
}
