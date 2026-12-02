// 正文图与小图的读取队列（Reader 与全屏缩略图、折叠块共用）。
import { pageThumb, hasPageThumb, pageStale, pageChecked, keepPageThumb, dropPage } from './thumbs.ts';
import type { PageThumbEntry, ReadyPageThumbEntry } from './thumbs.ts';
import { shrinkOff, offMain, vector } from './shrink.ts';
import type { ShrinkBitmapResult, ShrinkResult } from './shrink.ts';
import { limits } from './limits.ts';
import { dragging } from '../ui/dragscroll.ts';
import { withTimeout, idle } from '../core/async.ts';
import type { ImageBlobResource, ImageResource, ImageUrlResource, ImageVariant } from '../types/provider.ts';

export type ImageSlot = Element & { _dispose?: (() => void) | null };

/** 取页的图片资源（ctx.resolver.openImage）：小图（缩略图栏、全屏缩略图）要 'thumb'，正文要 'full'。 */
export type ImageOpen = (variant: ImageVariant) => Promise<ImageResource>;
interface ImageJob {
  slot: ImageSlot;
  open: ImageOpen;
  priority: number;
  small: boolean;
  ready: ((w: number, h: number) => void) | null | undefined;
  fail: ((e: unknown) => void) | null | undefined;
  key: string | null;
  started?: boolean;
  held?: boolean;
  dead?: boolean;
  url?: string | null;
  revoke?: (() => void) | null; // url 型资源（远端 / 原生生成）的撤销函数：不是本队列创建的对象 URL
}
interface LaterJob {
  key: string;
  data: Blob;
  stamp: string;
}

// 正文、预读、预览与封面共用两个读取/解码名额。已脱离视口的排队任务不碰硬盘。
// 小图（缩略图栏、全屏缩略图）走 thumbs.ts 的会话内存缓存：命中即显示、不读原图；正文读图时也顺手生成小图，
// 缩略图栏和全屏缩略图就不必为同一页再读一次硬盘。顺手生成的小图不在主线程解码、缩小（一页约 20ms 以上，正落在滚动中，会掉帧）：
// 还没有小图的正文图整个读进内存一次（SHARE_MAX 以内），显示用的 <img> 和 Worker 里的缩小共用这份数据，逐张排队。
// 浏览器的文件读取偶尔会挂起不返回：丢弃的任务立即让出名额，超时的任务按失败处理，单个文件卡住不会拖住整个队列。
const jobs = new Map<ImageSlot, ImageJob>(),
  SMALL_W = 256,
  SMALL_H = 4096;
const SHARE_MAX = 48 * 1024 * 1024; // 读进内存与 Worker 共用的文件大小上限；更大的图不预先生成小图
let running = 0;

// ---- 小图（缩略图栏、全屏缩略图）的加载时机：
// - 解码、缩小在 Worker 里进行（thumbworker.ts），不占主线程；Worker 解不了的（SVG）退回 <img> 解码。
// - 所在列表滚动快于 FAST 像素 / 毫秒（高速拖动、滑行，或正文快速滚动带着缩略图栏走）时不开始新的读取，
//   降到 FAST 以下 SETTLE 毫秒后再读；会话缓存里已有的照常立即显示（不读硬盘）。
// - 占位尺寸固定（图片在格子里按比例完整显示）：拖动、滑行、快速滚动期间解码出的真实尺寸先不报告，停下后再报告，由使用方统一重排一次。
export const FAST = 1.5,
  SETTLE = 150;
let fastUntil = 0,
  wake = 0;
const fast = (): boolean => performance.now() < fastUntil;
const seen = new WeakMap<Element, { top: number; t: number }>(),
  boxes = new WeakSet<Element>(); // 含小图的滚动容器
function hasSmall(el: Element): boolean {
  if (boxes.has(el)) return true;
  for (const j of jobs.values())
    if (j.small && el.contains(j.slot)) {
      boxes.add(el);
      return true;
    }
  return false;
}
document.addEventListener(
  'scroll',
  (e) => {
    const el = e.target;
    if (!(el instanceof Element) || !hasSmall(el)) return;
    const now = performance.now(),
      top = el.scrollTop,
      p = seen.get(el);
    seen.set(el, { top, t: now });
    if (!p || now - p.t > 100 || Math.abs(top - p.top) <= FAST * (now - p.t)) return;
    fastUntil = now + SETTLE;
    clearTimeout(wake);
    wake = setTimeout(pump, SETTLE + 10);
  },
  { capture: true, passive: true },
);
// 小图的真实尺寸：拖动、滑行或快速滚动时先记下，停下后再交给 ready。
const waiting: Array<[ImageJob, number, number]> = [];
let waitTimer = 0;
function report(j: ImageJob, w: number, h: number): void {
  if (!j.ready || j.dead) return;
  if (!dragging() && !fast()) return j.ready(w, h);
  waiting.push([j, w, h]);
  waitTimer ||= setInterval(() => {
    if (dragging() || fast()) return;
    clearInterval(waitTimer);
    waitTimer = 0;
    for (const [j, w, h] of waiting.splice(0)) if (!j.dead) j.ready?.(w, h);
  }, 100);
}
// Worker 解码（thumbs.ts 的 shrinkOff）：返回 {bitmap, blob, w, h}；Worker 不可用或解不了时为 null（调用方改用 <img>）。
function offThread(file: Blob, blobOnly: true): Promise<ShrinkResult | null> | null;
function offThread(file: Blob, blobOnly?: false): Promise<ShrinkBitmapResult | null> | null;
function offThread(file: Blob, blobOnly = false): Promise<ShrinkResult | null> | null {
  return shrinkOff(file, { maxW: SMALL_W, maxH: SMALL_H, blobOnly });
}
// 正文图顺手生成小图：data 是已读进内存的那份数据，在 Worker 里解码、缩小，一次一张。
// 排队的至多 LATER_MAX 张（每张持有读进内存的整份数据）：快速滚过大书时最旧的丢掉，那些页下次读到时再生成。
const LATER_MAX = 24,
  later: LaterJob[] = [];
let making = false;
function thumbLater(key: string, data: Blob, stamp: string): void {
  later.push({ key, data, stamp });
  if (later.length > LATER_MAX) later.shift();
  if (!making) makeLater();
}
async function makeLater(): Promise<void> {
  making = true;
  for (let job: LaterJob | undefined; (job = later.shift()); ) {
    try {
      if (hasPageThumb(job.key)) continue;
      const out = await offThread(job.data, true);
      if (out?.blob) keepPageThumb(job.key, out.blob, out.w, out.h, job.stamp);
    } catch {}
  }
  making = false;
}
function free(j: ImageJob): void {
  if (j.held) {
    j.held = false;
    running--;
    queueMicrotask(pump);
  }
}
const within = <T>(p: PromiseLike<T>): Promise<Awaited<T>> => withTimeout(p, limits.read);
export function release(slot: ImageSlot): void {
  if (slot._dispose) {
    const fn = slot._dispose;
    slot._dispose = null;
    fn();
  } // 媒体页：卸载源、释放解码器（media.ts）
  const job = jobs.get(slot);
  if (job) {
    job.dead = true;
    free(job);
    if (job.url) URL.revokeObjectURL(job.url);
    job.revoke?.();
    jobs.delete(slot);
  }
  slot.replaceChildren();
}
// key：页面缓存键（thumbs.ts 的 pageKey），省略则不用缓存。
export function imageJob(
  slot: ImageSlot,
  open: ImageOpen,
  priority: number,
  small: boolean,
  ready?: ((w: number, h: number) => void) | null,
  fail?: ((e: unknown) => void) | null,
  key: string | null = null,
): void {
  const job = jobs.get(slot);
  if (job) {
    job.priority = priority;
    return;
  }
  const j: ImageJob = { slot, open, priority, small, ready, fail, key };
  jobs.set(slot, j);
  const hit = small && key && pageThumb(key);
  if (hit) {
    j.started = true;
    show(j, hit);
    return;
  }
  queueMicrotask(pump);
}
function show(j: ImageJob, e: ReadyPageThumbEntry): void {
  const img = new Image();
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.src = e.url;
  j.slot.replaceChildren(img);
  queueMicrotask(() => report(j, e.w, e.h));
  if (pageStale(e)) verify(j, e);
}
// 校验只读文件信息（不读图），单独两个名额，不占读图队列；文件变了就丢掉缓存、重新排队读图。
const checks: Array<[ImageJob, PageThumbEntry]> = [];
let checking = 0;
function verify(j: ImageJob, e: PageThumbEntry): void {
  if (e.checking) return;
  e.checking = true;
  checks.push([j, e]);
  drain();
}
function drain(): void {
  while (checking < 2 && checks.length) {
    const [j, e] = checks.shift()!;
    if (j.dead) {
      e.checking = false;
      continue;
    }
    checking++;
    within(Promise.resolve().then(() => j.open('thumb')))
      .then((r) => {
        if (r.stamp === e.stamp) pageChecked(e);
        else {
          dropPage(j.key!);
          if (!j.dead) {
            j.started = false;
            pump();
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        e.checking = false;
        checking--;
        drain();
      });
  }
}
function pump(): void {
  const hold = fast(); // 高速滚动中：小图先不读
  while (running < 2) {
    let best: ImageJob | undefined;
    for (const j of jobs.values())
      if (!j.started && !(hold && j.small) && (!best || j.priority < best.priority)) best = j;
    if (!best) break;
    best.started = best.held = true;
    running++;
    const next = best;
    load(next).finally(() => free(next));
  }
}
function shrink(img: HTMLImageElement, w: number, h: number): HTMLCanvasElement {
  const scale = Math.min(1, SMALL_W / w, SMALL_H / h),
    canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}
function keep(key: string, canvas: HTMLCanvasElement, w: number, h: number, stamp: string): void {
  canvas.toBlob(
    (b) => {
      if (b) keepPageThumb(key, b, w, h, stamp);
    },
    'image/webp',
    0.8,
  );
}
async function load(j: ImageJob): Promise<void> {
  try {
    await within(read(j));
  } catch (e) {
    if (!j.dead) {
      j.dead = true;
      if (j.url) {
        URL.revokeObjectURL(j.url);
        j.url = null;
      }
      j.revoke?.();
      j.revoke = null;
      j.fail?.(e);
    }
  }
}
const isVector = (r: ImageBlobResource): boolean => vector({ type: r.blob.type, name: r.name });
// 可直接显示的地址（远端或原生生成的图，本地 Web 不会出现）：不再本地缩小、不顺手生成小图，直接显示。
async function readUrl(j: ImageJob, res: ImageUrlResource): Promise<void> {
  j.revoke = res.revoke ? () => res.revoke!() : null;
  const img = new Image();
  img.alt = res.name;
  img.draggable = false;
  img.src = res.url;
  await img.decode();
  if (j.dead) return;
  const w = res.w ?? img.naturalWidth,
    h = res.h ?? img.naturalHeight;
  j.slot.replaceChildren(img);
  if (j.small) return report(j, w, h);
  j.ready?.(w, h);
}
async function read(j: ImageJob): Promise<void> {
  if (j.small && j.key) {
    const hit = pageThumb(j.key);
    if (hit) {
      show(j, hit);
      return;
    }
  } // 排队期间正文已生成
  const res = await j.open(j.small ? 'thumb' : 'full');
  if (j.dead) {
    if (res.kind === 'url') res.revoke?.();
    return;
  }
  if (res.kind === 'url') return readUrl(j, res);
  const { blob: file, stamp } = res; // 本地文件：磁盘支撑的 Blob，尚未读入内存
  if (j.small) {
    const out = await offThread(file);
    if (out) {
      if (j.dead) return out.bitmap.close();
      const canvas = document.createElement('canvas');
      canvas.width = out.bitmap.width;
      canvas.height = out.bitmap.height;
      canvas.getContext('bitmaprenderer')!.transferFromImageBitmap(out.bitmap);
      j.slot.replaceChildren(canvas);
      if (j.key && out.blob) keepPageThumb(j.key, out.blob, out.w, out.h, stamp);
      return report(j, out.w, out.h);
    }
    if (j.dead) return;
  }
  const img = new Image();
  img.alt = res.name;
  img.draggable = false;
  const svg = isVector(res);
  // 正文图还没有小图：读进内存一次，显示与生成小图共用（见文件头）。
  let data: Blob | null = null;
  if (!j.small && j.key && !hasPageThumb(j.key) && offMain() && !svg && file.size <= SHARE_MAX) {
    data = new Blob([await file.arrayBuffer()], { type: file.type });
    if (j.dead) return;
  }
  j.url = URL.createObjectURL(data ?? file);
  img.src = j.url;
  await img.decode();
  if (j.dead) return;
  const w = img.naturalWidth,
    h = img.naturalHeight;
  if (j.small) {
    const canvas = shrink(img, w, h);
    j.slot.replaceChildren(canvas);
    URL.revokeObjectURL(j.url);
    j.url = null;
    if (j.key) keep(j.key, canvas, w, h, stamp);
    return report(j, w, h);
  } else {
    j.slot.replaceChildren(img);
    // 顺手生成小图存进缓存（不再读硬盘）：有内存里的数据就交给 Worker；没有 Worker 时退回空闲时在主线程缩小；
    // 矢量图直接在主线程画（很轻）；超过 SHARE_MAX 的不预先生成。
    if (j.key && !hasPageThumb(j.key)) {
      const key = j.key;
      if (data) thumbLater(key, data, stamp);
      else if (!offMain() || svg)
        idle(1500).then(() => {
          if (!hasPageThumb(key))
            try {
              keep(key, shrink(img, w, h), w, h, stamp);
            } catch {}
        });
    }
  }
  j.ready?.(w, h);
}
// 正文是否还有图在排队或读取：后台生成视频画面让位于阅读（frames.ts）。
export function reading(): boolean {
  for (const j of jobs.values()) if (!j.small && !j.dead && (!j.started || j.held)) return true;
  return false;
}
