import type { Ctx } from '../types/ctx.ts';
import type { Book, Bookmark, Page } from '../types/model.ts';
import type { MarkItem } from '../marks/types.ts';
import { extend } from '../core/lang.ts';
import { forget } from '../reader/thumbs.ts';
import { frameKey } from '../reader/frames.ts';
import { grabFrame, frameOf } from '../reader/grab.ts';
import { pageKind, at } from '../core/model.ts';
import { expired } from '../core/status.ts';
import { storage } from '../core/store.ts';
import { install as bookCover, COVER_RATIO, customKey, defaultKey } from './bookcover.ts';
import { dialogHeader, onClosed } from '../ui/dialog.ts';
import { sayKey } from '../ui/dom.ts';
import { bookName } from '../ui/virtmark.ts';
import { setCur, hotTracker, setTier } from '../ui/tilekit.ts';
import { columns } from '../core/tilegrid.ts';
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
  videoArtHere: ['Set as video thumbnail', '设置为视频的图', '動画のサムネイルに設定', '동영상 썸네일로 설정'],
  videoArtDone: [
    'Video thumbnail set',
    '已设置为视频的图',
    '動画のサムネイルを設定しました',
    '동영상 썸네일을 설정했습니다',
  ],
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
function cropFor(page: Page | null | undefined, f: number): CropRect | null {
  if (!page?.w || !page?.h) return null;
  const h = Math.min(page.h, Math.round(page.w * COVER_RATIO));
  return { x: 0, y: Math.round(Math.min(page.h - h, Math.max(0, f * page.h - h / 2))), w: page.w, h };
}
let regrab: ((b: Book) => Promise<boolean>) | null = null;
/** 读回随书存档后库里缺图时，按 customCover 所指书签重截缩略图。 */
export const recoverCover = (b: Book): Promise<boolean> => regrab?.(b) ?? Promise.resolve(false);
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
  hotTracker(grid, { tile: '.cp-item' });
  // 与 cover.css .cp-grid（padding 18px、min 96px、gap 8px）对齐计算列宽档位。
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
    // 音频书签无画面，不列出。
    const items = (ctx.marks.list(b) as MarkItem[]).filter(
      (x) => !(ctx.marks.isMedia(x.bm) && x.i >= 0 && pageKind(b.pages[x.i]) === 'audio'),
    );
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
  async function apply(b: Book, th: ThumbData, bm: string | null): Promise<void> {
    if (!ctx.books.has(b.id)) return; // 期间这本书已被删除
    await ctx.saveThumb(customKey(b.id), th);
    b.customCover = { bm, r: th.h / th.w, at: Date.now() };
    await ctx.persist(b);
    ctx.coverChanged(b.id);
    ctx.refreshCard(b);
    sayKey('coverDone', undefined);
  }
  async function grab(b: Book, page: Page, bm: Bookmark): Promise<ThumbData | null> {
    try {
      if (ctx.marks.isMedia(bm))
        return await grabFrame(await ctx.resolver.openMedia(b, page), bm.t ?? 0, { width: 320 });
      if (!page.w || !page.h) {
        const probe = await ctx.makeThumb(await ctx.resolver.openImage(b, page), { width: 1 });
        if (probe.iw && probe.ih) {
          page.w = probe.iw;
          page.h = probe.ih;
        }
      }
      return await ctx.makeThumb(await ctx.resolver.openImage(b, page), {
        width: 320,
        crop: cropFor(page, bm.f ?? 0),
      });
    } catch {
      return null;
    }
  }
  // 优先按封面比例重截，源文件不可读时退回已存书签缩略图。
  async function choose(b: Book, x: MarkItem): Promise<void> {
    let th: ThumbData | null = null;
    const page = x.i >= 0 ? b.pages[x.i] : null;
    if (page && !expired(b)) th = await grab(b, page, x.bm);
    if (!th) {
      const rec = await storage().thumbs.get(ctx.marks.thumbKey(b, x.bm));
      if (rec?.blob) th = { blob: rec.blob, w: rec.w, h: rec.h };
    }
    if (!th) {
      sayKey('failed', undefined);
      return;
    }
    await apply(b, th, x.bm.id);
  }
  function here(player?: unknown): CoverTarget | null {
    const b = ctx.current,
      view = ctx.view;
    if (!b?.pages.length) return null;
    if (player) {
      const p = player as VideoPlayer;
      return p.book === b && p.kind === 'video' ? { b, page: p.page, player: p } : null;
    }
    const panes = view.panes;
    const s = panes[0].starts;
    if (s.length !== b.pages.length + 1) return null;
    let i: number, f: number;
    if (view.single) {
      const a = view.anchor() as { name: string; f: number } | null;
      i = a ? b.pages.findIndex((p) => p.name === a.name) : -1;
      f = a?.f ?? 0.5;
    } else ({ i, f } = at(s, view.top + ctx.main.clientHeight / 2));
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
  async function frameNow({ b, page, player: p }: CoverTarget): Promise<ThumbData> {
    const v = p?.el;
    if (v && p.state === 'ready' && v.readyState >= 2 && !v.seeking) return frameOf(v, { width: 320 });
    return grabFrame(
      await ctx.resolver.openMedia(b, page),
      // VideoPlayer 是本文件用到的最小形状，api.time 声明要完整的 MediaPlayer（运行时是同一个对象）
      (p && (ctx.player.api as unknown as { time(p: VideoPlayer): number }).time(p)) || 0,
      { width: 320 },
    );
  }
  async function setCover(player?: unknown): Promise<void> {
    const h = here(player);
    if (!h) return;
    const { b, page } = h;
    let th: ThumbData | null = null;
    try {
      if (pageKind(page) === 'video') th = await frameNow(h);
      else
        th = await ctx.makeThumb(await ctx.resolver.openImage(b, page), {
          width: 320,
          crop: cropFor(page, h.f ?? 0.5),
        });
    } catch {}
    if (!th) {
      sayKey('failed', undefined);
      return;
    }
    await apply(b, th, null);
  }
  const videoHere = (player?: unknown): CoverTarget | null => {
    const h = here(player);
    return h && pageKind(h.page) === 'video' ? h : null;
  };
  async function setVideoArt(player?: unknown): Promise<void> {
    const h = videoHere(player);
    if (!h) return;
    const { b, page } = h;
    let th: ThumbData | null = null;
    try {
      th = await frameNow(h);
    } catch {}
    if (!th) {
      sayKey('failed', undefined);
      return;
    }
    if (!ctx.books.has(b.id)) return; // 期间这本书已被删除
    const key = frameKey(b, page),
      src = 'set@' + Date.now();
    await storage().thumbs.put(key, { blob: th.blob, w: th.w, h: th.h, src });
    forget(key);
    ctx.emit('thumbs', [key]);
    // 同步更新以该视频作默认封面的书（通过 fp.src 触发卡片换图）。
    for (const x of ctx.books.values()) {
      const pic = x.fp?.thumb ? x.fp.pic : undefined,
        p = pic != null ? x.pages.find((q) => q.name === pic) : undefined;
      if (!p || pageKind(p) !== 'video' || frameKey(x, p) !== key) continue;
      await ctx.saveThumb(defaultKey(x.id), th);
      x.fp = { ...x.fp, src };
      x.coverRatio = th.h / th.w;
      await ctx.persist(x);
      ctx.coverChanged(x.id);
      ctx.refreshCard(x);
    }
    sayKey('videoArtDone', undefined);
  }
  async function reset(b: Book): Promise<void> {
    if (!b.customCover) return;
    delete b.customCover;
    await ctx.persist(b);
    forget(customKey(b.id));
    await storage().thumbs.delete(customKey(b.id));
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
  regrab = async (b) => {
    const cc = b.customCover,
      bm = cc?.bm != null ? b.bookmarks.find((m) => m.id === cc.bm) : undefined,
      page = bm ? b.pages.find((p) => p.name === bm.page) : undefined;
    if (!cc || !bm || !page || expired(b)) return false;
    const th = await grab(b, page, bm);
    if (!th || b.customCover !== cc || !ctx.books.has(b.id)) return false;
    await ctx.saveThumb(customKey(b.id), th);
    // 比例与存档里的不同（页换了）才改记录：customCover 是用户意图的字段，改了会记 updatedAt。
    if (Math.abs(cc.r - th.h / th.w) > 0.01) {
      cc.r = th.h / th.w;
      await ctx.persist(b);
    }
    ctx.coverChanged(b.id);
    ctx.refreshCard(b);
    return true;
  };
  ctx.pickCover = open;
  ctx.actions.setCover = setCover;
  ctx.canSetCover = (player) => !!here(player);
  ctx.actions.setVideoArt = setVideoArt;
  ctx.canSetVideoArt = (player) => !!videoHere(player);
}
