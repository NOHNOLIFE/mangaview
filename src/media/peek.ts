// 进度条的悬停预览：鼠标停在进度条上时，在指针上方显示一个小浮层——视频是该时间点的画面 + 时间，音频是它的图（art.ts：书的封面或占位图）
// + 该时间点的字幕（没有则不显示这一行）+ 时间。用于 seekbar.ts makeBar 建的全部可交互的进度条（文件栏、播放器、音频卡片；
// 文件详情框里的不可交互，不接）。时间轴（core/timeline.ts）上按指针所在的 span 取对应的文件与时间（合并进度条同样），时间显示为轴上的位置。
// - 指向书签标记时标记的提示优先（marks.ts 的 layer._hot），这时不显示预览，两者不重叠。
// - 画面的取法与硬盘约束（开发文档 guide/performance.md）：
//   - 用一个独立的、静音的隐藏 <video>（全应用一个，不放进文档，preload=metadata）定位取帧，不动正在播放的那个；
//     ctx.frames 的队列只截缩略图用的那一张（播放位置 / 书签 / 片长约 10% 处），不能按任意时间取，所以不复用它。
//   - 时间按档取整：一条轴至多约 100 档（core/timeline.ts slot：档宽 = max(1 秒, 轴长 / 100)），取档的中点，同一档只取一次；
//     按（文件，时间）缓存缩小后的位图（宽 WIDTH，ImageBitmap，不回读画布），会话内 LRU 封顶 CAP 张，淘汰的立即 close()。
//   - 同一时间只有一次定位在途：指针移动时只记最新的目标；没有在途的定位时，指针停留 DWELL 毫秒才发起读取（划过不读），
//     在途的定位完成后若最新的目标还没取到，紧接着取它（不排队）。打开文件、定位都有时限，读不出的文件本次会话不再取。
//   - 没取到之前先显示同一文件已缓存的、时间最近的画面（没有则只显示时间），取到后替换；离开进度条即取消在途的请求、
//     释放那个 <video> 的源（不保持文件打开）。
// - 指针停稳 SETTLE 毫秒（挪动不超过 STILL 像素）浮层才出现，快速划过不弹；出现之后跟着指针走。
// - 浮层不拦指针（inert、pointer-events: none），popover（top layer），
//   水平方向夹在所在面板内（播放器面板 .deck，否则是窗口），上方放不下时放到进度条下方。样式在 trackbar.css（.mv-peek）。
// peek(ctx, 进度条, source)：source() → {tl: 时间轴, player: 进度条作用的播放器} 或 null（这时不预览）。
import type { Book, Page, PageKind, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaTimeline } from './types.ts';
import { until, limit, openMedia } from '../ui/openmedia.ts';
import { clock, pageKind } from '../core/model.ts';
import { cuesAt } from '../core/subtitles.ts';
import { length, fromAxis, slot } from '../core/timeline.ts';
import { audioArt } from './art.ts';

interface CacheEntry {
  bmp: ImageBitmap;
  fk: string;
  t: Seconds;
}
interface GrabJob {
  book: Book;
  page: Page;
  fk: string;
  t: Seconds;
  key: string;
}
interface PeekOwner {
  got(): void;
}
interface OpenMediaHandle {
  el: HTMLMediaElement;
  duration: Seconds | null;
  close(): void;
}
interface PeekPopup {
  el: HTMLDivElement;
  pic: HTMLCanvasElement;
  art: HTMLDivElement;
  sub: HTMLDivElement;
  time: HTMLDivElement;
  drawn: ImageBitmap | null;
  artPage: Page | null;
}
export interface PeekSource {
  tl: MediaTimeline | null | undefined;
  player?: MediaPlayer | null;
}
interface MarksLayerElement extends Element {
  _hot?: unknown;
}
type PeekCurrent = { fk: string; kind: 'audio' } | { fk: string; t: Seconds; key: string; kind: PageKind };

const $ = <T extends Element>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T | null;

const WIDTH = 240, // 缓存的位图宽度
  CAP = 200, // 会话内至多缓存这么多张
  DWELL = 80, // 指针停留这么久才读取（毫秒）
  SETTLE = 250, // 指针停稳这么久浮层才出现（毫秒）
  STILL = 3, // 挪动不超过这么多像素算停着
  OPEN = 8000, // 取文件、读元数据的时限
  SEEK = 4000, // 一次定位的时限
  GAP = 8,
  EDGE = 4;

// ---- 位图缓存：键为「文件 + 时间」，Map 的顺序即最近使用的顺序。
const cache = new Map<string, CacheEntry>(); // 键 → {bmp, fk, t}
const failed = new Set<string>(); // 本次会话读不出的文件
const fileKey = (book: Book | null | undefined, page: Page): string => (book?.id ?? '') + '\n' + page.name;
const keyOf = (fk: string, t: Seconds): string => fk + '@' + t.toFixed(2);
function hit(key: string): CacheEntry | null {
  const e = cache.get(key);
  if (e) {
    cache.delete(key);
    cache.set(key, e);
  }
  return e ?? null;
}
function store(key: string, e: CacheEntry): void {
  const old = cache.get(key);
  if (old) {
    cache.delete(key);
    if (old.bmp !== e.bmp) old.bmp.close?.();
  }
  cache.set(key, e);
  while (cache.size > CAP) {
    const first = cache.entries().next();
    if (first.done) break;
    const [k, x] = first.value;
    cache.delete(k);
    x.bmp.close?.();
  }
}
// 同一文件已缓存的、时间离 t 最近的一张。
function nearest(fk: string, t: Seconds): CacheEntry | null {
  let best: CacheEntry | null = null;
  for (const e of cache.values()) if (e.fk === fk && (!best || Math.abs(e.t - t) < Math.abs(best.t - t))) best = e;
  return best;
}

// ---- 取帧：一个隐藏的 <video>，同一时间只有一次定位在途（R.busy），R.want 只记最新的目标。
const G: {
  v: HTMLVideoElement | null;
  fk: string | null;
  open: OpenMediaHandle | null;
  ctl: AbortController | null;
} = { v: null, fk: null, open: null, ctl: null };
const R: { want: GrabJob | null; owner: PeekOwner | null; busy: boolean; timer: number } = {
  want: null,
  owner: null,
  busy: false,
  timer: 0,
};
// 释放源：不保持文件打开。
function drop(): void {
  G.open?.close();
  G.open = G.fk = null;
}
async function grab(ctx: Ctx, job: GrabJob, signal: AbortSignal): Promise<ImageBitmap> {
  const v = (G.v ??= Object.assign(document.createElement('video'), {
    muted: true,
    preload: 'metadata',
    playsInline: true,
    disableRemotePlayback: true,
  }));
  if (G.fk !== job.fk) {
    drop();
    const file = await limit(
      Promise.resolve().then(() => ctx.source(job.book, job.page)),
      OPEN,
      signal,
    );
    G.open = await (
      openMedia as unknown as (
        f: File,
        k: string,
        o: { el: HTMLVideoElement; ms: number; signal: AbortSignal | undefined },
      ) => Promise<OpenMediaHandle>
    )(file as File, 'video', { el: v, ms: OPEN, signal });
    G.fk = job.fk;
    if (!v.videoWidth || !v.videoHeight) throw new DOMException('', 'EncodingError');
    if (G.open?.duration) ctx.media.noteDuration(job.book, job.page, G.open.duration); // 顺手记下时长，合并进度条就少开文件
  }
  const d = Number.isFinite(v.duration) ? v.duration : Infinity,
    s = Math.max(0, Math.min(job.t, d - 0.05));
  if (Math.abs(v.currentTime - s) > 0.01 || v.readyState < 2) {
    const seeked = until(v, 'seeked', SEEK, signal);
    v.currentTime = s;
    await seeked;
  }
  if (v.readyState < 2) await until(v, 'loadeddata', SEEK, signal);
  const h = Math.max(1, Math.round((WIDTH * v.videoHeight) / v.videoWidth));
  return createImageBitmap(v, { resizeWidth: WIDTH, resizeHeight: h, resizeQuality: 'medium' });
}
function request(ctx: Ctx, job: GrabJob, owner: PeekOwner): void {
  R.want = job;
  R.owner = owner;
  if (R.busy) return;
  clearTimeout(R.timer);
  R.timer = setTimeout(() => run(ctx), DWELL);
}
async function run(ctx: Ctx): Promise<void> {
  R.timer = 0;
  const job = R.want;
  if (!job || R.busy) return;
  if (cache.has(job.key) || failed.has(job.fk)) return;
  R.busy = true;
  const ctl = (G.ctl = new AbortController());
  try {
    const bmp = await grab(ctx, job, ctl.signal);
    store(job.key, { bmp, fk: job.fk, t: job.t });
    if (R.want?.fk === job.fk) R.owner?.got();
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name !== 'AbortError') {
      if (name !== 'TimeoutError') failed.add(job.fk); // 超时只算暂时读不到，下次悬停再取
      drop();
    }
  } finally {
    R.busy = false;
    if (G.ctl === ctl) G.ctl = null;
  }
  const next = R.want;
  if (!ctl.signal.aborted && next && next !== job && !cache.has(next.key) && !failed.has(next.fk)) run(ctx);
}
// 离开进度条：取消在途的请求、释放源（别的进度条已接手时不动）。
function cancel(owner: PeekOwner): void {
  if (R.owner !== owner) return;
  R.want = R.owner = null;
  clearTimeout(R.timer);
  R.timer = 0;
  G.ctl?.abort();
  G.ctl = null;
  drop();
}

// ---- 浮层：全应用一个。
let popup: PeekPopup | null = null;
function popOf(): PeekPopup {
  if (popup?.el.isConnected) return popup;
  const el = document.createElement('div'),
    pic = document.createElement('canvas'),
    art = document.createElement('div'),
    sub = document.createElement('div'),
    time = document.createElement('div');
  el.className = 'mv-peek';
  el.popover = 'manual';
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  pic.className = 'mv-peek-pic';
  art.className = 'mv-peek-art';
  sub.className = 'mv-peek-sub';
  time.className = 'mv-peek-time';
  el.append(pic, art, sub, time);
  document.body.append(el);
  return (popup = { el, pic, art, sub, time, drawn: null, artPage: null });
}
function paint(P: PeekPopup, e: CacheEntry | null): void {
  if (!e) {
    P.pic.hidden = true;
    P.drawn = null;
    return;
  }
  P.pic.hidden = false;
  if (P.drawn === e.bmp) return;
  P.drawn = e.bmp;
  P.pic.width = e.bmp.width;
  P.pic.height = e.bmp.height;
  P.pic.getContext('2d')?.drawImage(e.bmp, 0, 0);
}

export function peek(ctx: Ctx, bar: HTMLElement, source: () => PeekSource | null): { hide(): void } {
  let x = 0,
    frame = 0,
    over = false,
    rest = 0, // 等指针停稳的定时器
    restX = 0,
    cur: PeekCurrent | null = null; // 正显示的 {fk, t, key, kind}
  const owner: PeekOwner = { got: () => cur && update() };
  const unrest = () => {
    clearTimeout(rest);
    rest = 0;
  };
  function hide(): void {
    unrest();
    cur = null;
    const P = popup;
    if (P?.el.matches(':popover-open')) P.el.hidePopover();
  }
  function update(): void {
    if (!over || !bar.isConnected) return hide();
    const layer = $<MarksLayerElement>(':scope > .mv-marks', bar);
    if (layer?._hot) return hide(); // 标记的提示优先
    const src = source(),
      tl = src?.tl,
      L = tl ? length(tl) : 0,
      r = bar.getBoundingClientRect();
    if (!L || !r.width) return hide();
    const f = Math.min(1, Math.max(0, (x - r.left) / r.width)),
      u = f * L,
      here = fromAxis(tl, u);
    if (!here) return hide();
    const { book, page } = here.span,
      kind = pageKind(page),
      fk = fileKey(book, page),
      P = popOf();
    P.time.textContent = clock(u);
    P.el.dataset.kind = kind;
    if (kind === 'audio') {
      paint(P, null);
      P.art.hidden = false;
      if (P.artPage !== page) {
        P.artPage = page;
        P.art.replaceChildren(audioArt(ctx, ctx.make('span', 'mv-peek-cover'), book, page));
      }
      // 字幕：只取这个文件正在用的（已读到的）字幕，不为预览另读字幕文件。
      const sp = src?.player,
        p = sp?.page === page ? sp : null,
        cues = p ? ctx.media?.subs?.cues?.(p) : null,
        text = cuesAt(cues, here.t)
          .map((c) => c.text)
          .join('\n');
      P.sub.textContent = text;
      P.sub.hidden = !text;
      cur = { fk, kind };
    } else {
      P.art.hidden = true;
      P.sub.hidden = true;
      P.artPage = null;
      const s = fromAxis(tl, slot(tl, u).u),
        t = s && s.span.page === page && s.span.book === book ? s.t : here.t,
        key = keyOf(fk, t),
        e = hit(key);
      paint(P, e ?? nearest(fk, here.t));
      cur = { fk, t, key, kind };
      if (!e && !failed.has(fk) && book) request(ctx, { book, page, fk, t, key }, owner);
    }
    place(P, r);
  }
  function place(P: PeekPopup, r: DOMRect): void {
    const el = P.el;
    if (!el.matches(':popover-open')) el.showPopover();
    const box = bar.closest('.deck')?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth },
      w = el.offsetWidth,
      h = el.offsetHeight;
    const left = Math.min(box.right - w - EDGE, Math.max(box.left + EDGE, x - w / 2));
    let top = r.top - h - GAP;
    if (top < box.top + EDGE) top = r.bottom + GAP;
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
  }
  // 每帧至多更新一次（标记的指向在同一个 pointermove 里由 marks.ts 判定，等它判定完再看）。
  const soon = () => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
  };
  bar.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons) {
      over = false;
      return hide();
    }
    over = true;
    x = e.clientX;
    if (cur) return soon(); // 已经出现：跟着指针
    if (rest && Math.abs(x - restX) <= STILL) return;
    unrest();
    restX = x;
    rest = setTimeout(() => {
      rest = 0;
      update();
    }, SETTLE);
  });
  bar.addEventListener('pointerleave', () => {
    over = false;
    hide();
    cancel(owner);
  });
  bar.addEventListener('pointerdown', () => {
    over = false;
    hide();
  });
  return { hide };
}
// 测试用：缓存的张数、在途与否、隐藏的 <video> 有没有源。
export const peekState = (): { cached: number; busy: boolean; open: boolean; failed: number } => ({
  cached: cache.size,
  busy: R.busy,
  open: !!G.fk,
  failed: failed.size,
});
