import type { Book, ImageBookmark, MediaBookmark, Page, PageName, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { HerePos, MarkItem } from './types.ts';
import type { MarksShared, MediaPlayer, ThumbView } from './bookmarks.ts';
import { pageKind } from '../core/model.ts';
import { forget } from '../reader/thumbs.ts';
import { grabFrames, frameOf } from '../reader/grab.ts';
import { withTimeout, idle } from '../core/async.ts';
import { isMedia, key } from './list.ts';
import { audioArt } from '../media/art.ts';
import { storage } from '../core/store.ts';

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface ShotJob {
  book: Book;
  bm: MediaBookmark;
  k: string;
  page: PageName;
  t: Seconds;
  show: (th: ThumbView | null) => void;
}
interface QueuedShot extends ShotJob {
  shows: Array<(th: ThumbView | null) => void>;
}
type ShotEl = HTMLElement & { _shot?: ShotJob | null };
type FoldTileEl = HTMLElement & { release?: () => void };

// 书签缩略图为记忆图：截好后不随原文件变更重截，仅随删书签或删书清理
const THUMB_W = 240,
  READ = 20000; // 截取视频书签画面时打开文件的超时（ms）
export function install(ctx: Ctx, S: MarksShared): void {
  const { make, icon } = ctx;
  const getThumb = (k: string): Promise<ThumbView | null> => ctx.getThumb(k);
  const makeThumb = ctx.makeThumb;
  async function snap(book: Book, bm: ImageBookmark, page: Page, p: HerePos, vw: number, vh: number): Promise<void> {
    let crop: CropRect | null = null;
    if (page.w && page.h) {
      const s = page.h / p.h,
        k = Math.min(1, page.w / (vw * s), page.h / (vh * s)),
        w = vw * s * k,
        h = vh * s * k;
      crop = {
        x: Math.round((page.w - w) / 2),
        y: Math.round(Math.min(page.h - h, Math.max(0, p.f * page.h - h / 2))),
        w: Math.round(w),
        h: Math.round(h),
      };
    }
    const thumb = await makeThumb(await ctx.resolver.openImage(book, page), { width: THUMB_W, crop });
    if (!book.bookmarks.includes(bm)) return;
    const k = key(book, bm);
    await ctx.saveThumb(k, thumb);
    S.thumbed([k]);
  }
  async function dropThumb(k: string): Promise<void> {
    forget(k);
    await storage().thumbs.delete(k);
  }
  // 实时截不到时清掉旧图，交由列表进入可见范围后懒截取
  async function shoot(book: Book, bm: MediaBookmark, player: MediaPlayer): Promise<void> {
    const k = key(book, bm),
      v = player.el as HTMLVideoElement;
    if (player.kind !== 'video') return;
    const th =
      player.state === 'ready' && !v.seeking && Math.abs(v.currentTime - bm.t) < 0.3
        ? await frameOf(v, { width: THUMB_W }).catch(() => null)
        : null;
    if (!book.bookmarks.includes(bm)) return;
    if (th) await ctx.saveThumb(k, th);
    else await dropThumb(k);
    S.thumbed([k]);
  }
  function paint(
    holder: ShotEl,
    img: HTMLImageElement,
    book: Book,
    x: MarkItem,
    settled?: (th: ThumbView | null) => void,
  ): void {
    const m = x.bm,
      k = key(book, m),
      page = x.i >= 0 ? book.pages[x.i] : null;
    if (!isMedia(m)) {
      const none = (): void => {
        img.remove();
        holder.classList.add('empty');
      };
      getThumb(k).then(
        (th) => {
          if (th) img.src = th.url;
          else none();
          settled?.(th);
        },
        () => {
          none();
          settled?.(null);
        },
      );
      return;
    }
    const kind = page ? pageKind(page) : 'video',
      ph = make('span', 'bm-ph ' + kind);
    holder.classList.add('bm-media');
    img.hidden = true;
    img.after(ph);
    if (page && kind === 'audio') {
      audioArt(ctx, ph, book, page);
      return;
    }
    ph.append(icon('film'));
    if (!page) return;
    const show = (th: ThumbView | null): void => {
      if (!th || !holder.isConnected) return;
      img.src = th.url;
      img.hidden = false;
      ph.remove();
    };
    getThumb(k).then(
      (th) => {
        if (th) show(th);
        else {
          holder._shot = { book, bm: m, k, page: m.page, t: m.t, show };
          seen.observe(holder);
        }
      },
      () => {},
    );
  }
  // 无法解码的文件记入 page.vfail（与视频缩略图共用），文件未变不再重试；
  // 暂时超时与单时间点失败仅记在 failedShots，本次会话内不再重试
  const seen = new IntersectionObserver((es) => {
    for (const e of es)
      if (e.isIntersecting) {
        const target = e.target as ShotEl;
        seen.unobserve(target);
        const j = target._shot;
        target._shot = null;
        if (j) enqueue(j);
      }
  });
  const shots = new Map<string, QueuedShot>(),
    failedShots = new Set<string>();
  let shooting = false;
  function enqueue(j: ShotJob): void {
    const id = j.k + '@' + j.t;
    if (failedShots.has(id)) return;
    const had = shots.get(j.k);
    if (had && had.t === j.t) {
      had.shows.push(j.show);
      return;
    }
    shots.set(j.k, { ...j, shows: [j.show] });
    pump();
  }
  async function pump(): Promise<void> {
    if (shooting) return;
    shooting = true;
    try {
      while (shots.size) {
        await idle();
        const first = shots.values().next().value!,
          batch = [...shots.values()].filter((j) => j.book === first.book && j.page === first.page);
        for (const j of batch) shots.delete(j.k);
        const book = first.book,
          page = book.pages.find((p) => p.name === first.page),
          todo: QueuedShot[] = [];
        for (const j of batch) {
          if (!book.bookmarks.includes(j.bm)) continue;
          const th = await getThumb(j.k).catch(() => null);
          if (th) {
            for (const f of j.shows) f(th);
            continue;
          } // 别的窗口已截好则直接复用
          todo.push(j);
        }
        if (!todo.length) continue;
        let out: Array<{ blob: Blob; w: number; h: number } | null> | null = null;
        try {
          if (!page || ctx.expired(book)) throw 0;
          const res = await withTimeout(
              Promise.resolve().then(() => ctx.resolver.openMedia(book, page)),
              READ,
            ),
            stamp = res.stamp;
          if (page.vfail !== stamp && page.bad !== stamp)
            try {
              out = await grabFrames(
                res,
                todo.map((j) => j.t),
                { width: THUMB_W },
              );
            } catch (e) {
              if ((e as { name?: string } | null)?.name !== 'TimeoutError' && ctx.books.has(book.id)) {
                page.vfail = stamp;
                ctx.safe(ctx.persist)(book);
              }
            }
        } catch {}
        for (const [n, j] of todo.entries()) {
          const th = out?.[n];
          if (!th) {
            failedShots.add(j.k + '@' + j.t);
            continue;
          }
          if (!book.bookmarks.includes(j.bm)) continue;
          await ctx.saveThumb(j.k, th);
          const got = await getThumb(j.k).catch(() => null);
          for (const f of j.shows) f(got);
        }
      }
    } catch (e) {
      console.warn(e);
    } finally {
      shooting = false;
    }
  }
  // 摘下时取消观察并释放折叠块读取，避免 IntersectionObserver 持有已移除节点
  function release(el: HTMLElement): void {
    for (const h of [el, ...el.querySelectorAll<HTMLElement>('.bm-media')] as ShotEl[])
      if (h._shot) {
        seen.unobserve(h);
        h._shot = null;
      }
    el.querySelector<FoldTileEl>('.fold-tile')?.release?.();
  }
  S.snap = snap;
  S.dropThumb = dropThumb;
  S.release = release;
  S.shoot = shoot;
  S.paint = paint;
}
