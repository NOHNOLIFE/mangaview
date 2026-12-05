// 进度条悬停预览浮层：单并发后台截帧并缓存 ImageBitmap。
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

const WIDTH = 240,
  CAP = 200,
  DWELL = 80,
  SETTLE = 250,
  STILL = 3,
  OPEN = 8000,
  SEEK = 4000,
  GAP = 8,
  EDGE = 4;

const cache = new Map<string, CacheEntry>();
const failed = new Set<string>();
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
function nearest(fk: string, t: Seconds): CacheEntry | null {
  let best: CacheEntry | null = null;
  for (const e of cache.values()) if (e.fk === fk && (!best || Math.abs(e.t - t) < Math.abs(best.t - t))) best = e;
  return best;
}

// 复用单一隐藏 <video> 串行取帧（R.busy），R.want 仅保留最新目标。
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
    const res = await limit(
      Promise.resolve().then(() => ctx.resolver.openMedia(job.book, job.page)),
      OPEN,
      signal,
    );
    G.open = await openMedia(res, 'video', { el: v, ms: OPEN, signal });
    G.fk = job.fk;
    if (!v.videoWidth || !v.videoHeight) throw new DOMException('', 'EncodingError');
    if (G.open?.duration) ctx.media.noteDuration(job.book, job.page, G.open.duration); // 顺手写入时长，减少合并进度条重复开文件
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
      if (name !== 'TimeoutError') failed.add(job.fk); // 超时只算暂时不可读，允许下次悬停再试
      drop();
    }
  } finally {
    R.busy = false;
    if (G.ctl === ctl) G.ctl = null;
  }
  const next = R.want;
  if (!ctl.signal.aborted && next && next !== job && !cache.has(next.key) && !failed.has(next.fk)) run(ctx);
}
function cancel(owner: PeekOwner): void {
  if (R.owner !== owner) return;
  R.want = R.owner = null;
  clearTimeout(R.timer);
  R.timer = 0;
  G.ctl?.abort();
  G.ctl = null;
  drop();
}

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
    rest = 0,
    restX = 0,
    cur: PeekCurrent | null = null;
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
    if (layer?._hot) return hide(); // 书签标记提示优先，避免重叠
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
      // 仅复用当前已加载的字幕，不为预览额外读字幕文件。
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
  // 延后到下一帧更新，等同一 pointermove 里 marks.ts 完成最近标记判定。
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
    if (cur) return soon();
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
export const peekState = (): { cached: number; busy: boolean; open: boolean; failed: number } => ({
  cached: cache.size,
  busy: R.busy,
  open: !!G.fk,
  failed: failed.size,
});
