import { pageKind } from '../core/model.mjs';
import { forget, fileStamp } from '../reader/thumbs.mjs';
import { grabFrames, frameOf } from '../reader/grab.mjs';
import { withTimeout, idle } from '../core/async.mjs';
import { isMedia, key } from './list.mjs';
import { audioArt, typeBadge } from '../media/art.mjs';
// 书签缩略图：添加书签时截取（图片截视口区域、视频截当前画面），列表里绘制缩略图与媒体占位，视频书签画面的懒生成队列；
// 截好后经 S.thumbed（bookmarks.mjs）只重建列表里用到这张图的格子。
// 视频书签的缩略图是书签时间点的画面：在播放器里添加时直接截当前画面，否则在列表里可见时排队截取（懒生成、串行、持久化）；音频没有画面，显示音频的图（书的封面或占位图，media/art.mjs）。
const THUMB_W = 240,
  READ = 20000; // READ：截取书签画面时取文件的时限（毫秒）
export function install(ctx, S) {
  const { make, icon } = ctx;
  // 缩略图：截取屏幕中心所在那张图、以中心为准、与视口等比例的区域，换算到原图像素。
  async function snap(book, bm, page, p, vw, vh) {
    let crop = null;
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
    const thumb = await ctx.makeThumb(await ctx.source(book, page), { width: THUMB_W, crop });
    if (!book.bookmarks.includes(bm)) return;
    const k = key(book, bm);
    await ctx.saveThumb(k, thumb);
    S.thumbed([k]);
  }
  // 删除一张书签缩略图（内存缓存与存储）。
  async function dropThumb(k) {
    forget(k);
    await ctx.thumbs('delete', k);
  }
  // 媒体书签的缩略图：视频在播放器里正停在书签时间时直接截当前画面；截不到就删掉旧图，等它在列表里可见时再截。音频没有画面。
  async function shoot(book, bm, player) {
    const k = key(book, bm),
      v = player.el;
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
  // ---- 书签缩略图（书签面板、书架书签、全屏书架书签、设置封面共用）：holder 为缩略图容器，img 为其中的 <img>。
  // 图片书签：保存的缩略图，没有时显示空白占位。视频书签：书签时间点的画面，还没有时先显示占位，进入可见范围后排队截取；
  // 音频书签：音频的图（media/art.mjs：书的当前封面，没有时按文件名配色的占位图；封面换了跟着变），不压暗、没有大图标。
  // 名称和时间点另叠在格子上（tile.mjs）。settled(th)：图片书签的缩略图查过之后调用一次（没有为 null），格子据此清掉「加载中」。
  function paint(holder, img, book, x, settled) {
    const m = x.bm,
      k = key(book, m),
      page = x.i >= 0 ? book.pages[x.i] : null;
    if (!isMedia(m)) {
      const none = () => {
        img.remove();
        holder.classList.add('empty');
      };
      ctx.getThumb(k).then(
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
    if (kind === 'audio') {
      audioArt(ctx, ph, book, page);
      return;
    }
    ph.append(icon('film'));
    if (!page) return;
    const show = (th) => {
      if (!th || !holder.isConnected) return;
      img.src = th.url;
      img.hidden = false;
      ph.remove();
    };
    ctx.getThumb(k).then(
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
  // 类型角标：视频 / 音频的图标 + 时间点，叠在缩略图一角，不改变排布。
  function mediaBadge(book, x) {
    const page = x.i >= 0 ? book.pages[x.i] : null;
    return typeBadge(ctx, page && pageKind(page) === 'audio' ? 'audio' : 'video', x.bm.t);
  }
  // 懒生成：缩略图进入可见范围才排队；串行、空闲时进行，同一个视频的多个书签一次打开截完；截好即保存（别的窗口经 'thumbs' 同步）。
  // 文件打不开（播不了、没有画面）：连同文件的大小和修改时间记入页记录（page.vfail，与视频缩略图共用，见 reader/frames.mjs），文件没变就不再尝试；
  // 暂时读不到（找不到、超时）和个别时间点截不到的只在本次会话内不再重试。
  const seen = new IntersectionObserver((es) => {
    for (const e of es)
      if (e.isIntersecting) {
        seen.unobserve(e.target);
        const j = e.target._shot;
        e.target._shot = null;
        if (j) enqueue(j);
      }
  });
  const shots = new Map(),
    failedShots = new Set();
  let shooting = false;
  function enqueue(j) {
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
  async function pump() {
    if (shooting) return;
    shooting = true;
    try {
      while (shots.size) {
        await idle();
        const first = shots.values().next().value,
          batch = [...shots.values()].filter((j) => j.book === first.book && j.page === first.page);
        for (const j of batch) shots.delete(j.k);
        const book = first.book,
          page = book.pages.find((p) => p.name === first.page),
          todo = [];
        for (const j of batch) {
          if (!book.bookmarks.includes(j.bm)) continue;
          const th = await ctx.getThumb(j.k).catch(() => null);
          if (th) {
            for (const f of j.shows) f(th);
            continue;
          } // 别的窗口已经截好
          todo.push(j);
        }
        if (!todo.length) continue;
        let out = null;
        try {
          if (!page || ctx.expired(book)) throw 0;
          const file = await withTimeout(
              Promise.resolve().then(() => ctx.source(book, page)),
              READ,
            ),
            stamp = fileStamp(file);
          if (page.vfail !== stamp && page.bad !== stamp)
            try {
              out = await grabFrames(
                file,
                todo.map((j) => j.t),
                { width: THUMB_W },
              );
            } catch (e) {
              if (e?.name !== 'TimeoutError' && ctx.books.has(book.id)) {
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
          const got = await ctx.getThumb(j.k).catch(() => null);
          for (const f of j.shows) f(got);
        }
      }
    } catch (e) {
      console.warn(e);
    } finally {
      shooting = false;
    }
  }
  // 格子被列表摘下（滚出可见范围、列表关闭）：不再等它进入可见范围截画面，免得观察器拉住摘下的格子；
  // 折叠块（tile.mjs foldItem）停止它的小图读取（reader/fold.mjs tile 的 release）。
  function release(el) {
    for (const h of [el, ...el.querySelectorAll('.bm-media')])
      if (h._shot) {
        seen.unobserve(h);
        h._shot = null;
      }
    el.querySelector('.fold-tile')?.release?.();
  }
  S.snap = snap;
  S.dropThumb = dropThumb;
  S.release = release;
  S.shoot = shoot;
  S.paint = paint;
  S.mediaBadge = mediaBadge;
}
