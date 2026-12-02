// ---- 截取视频画面：视频缩略图（缩略图栏、全屏缩略图、书架封面）、书签缩略图、自定义封面共用这一份实现。
// 浏览器无法枚举关键帧，按时间点取帧，不保证恰好是关键帧。读取元数据、定位都有上限（FRAME_MS），超时按失败处理。
// 截到的画面一律是 {blob,w,h,iw,ih,dark}（定位截取的另有 at：实际时间点），可直接 saveThumb。
import { until, openMedia } from '../ui/openmedia.ts';
import type { MediaResource } from '../types/provider.ts';
export const FRAME_MS = 20000;
const DARK = 16; // 画面的平均亮度（0–255）低于它算「接近纯黑」
export interface FrameShot {
  blob: Blob;
  w: number;
  h: number;
  iw: number;
  ih: number;
  dark: boolean;
}
export interface TimedFrameShot extends FrameShot {
  at: number;
}
export interface FrameOptions {
  width?: number;
}
interface OpenedVideo {
  el: HTMLVideoElement;
  duration: number | null;
  close(): void;
}
// 来源：MediaResource（ctx.resolver.openMedia：url() 才创建对象 URL，close 时 release()），或一个 Blob（测试、手头已有文件时）。
export type GrabSource = Blob | MediaResource;
// 只读元数据和定位处附近的数据（对象 URL，浏览器按需读取，不整体读进内存）；没有画面的（纯音频）按播不了处理。
async function openVideo(file: GrabSource): Promise<OpenedVideo> {
  const v = (await openMedia(file, 'video', { preload: 'auto', ms: FRAME_MS })) as OpenedVideo;
  if (v.el.videoWidth && v.el.videoHeight) return v;
  v.close();
  throw new DOMException('', 'EncodingError');
}
// 把视频元素当前显示的画面缩小到宽 ≤ width 的 WebP：{blob,w,h,iw,ih,dark}。播放器里正停在该处的视频可直接截，不必再读文件。
export async function frameOf(el: HTMLVideoElement, { width = 320 }: FrameOptions = {}): Promise<FrameShot> {
  const iw = el.videoWidth,
    ih = el.videoHeight;
  if (!iw || !ih || el.readyState < 2) throw new DOMException('No frame', 'InvalidStateError');
  const scale = Math.min(1, width / iw),
    w = Math.max(1, Math.round(iw * scale)),
    h = Math.max(1, Math.round(ih * scale));
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d')!.drawImage(el, 0, 0, w, h);
  const probe = new OffscreenCanvas(16, 16),
    g = probe.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(canvas, 0, 0, 16, 16);
  const px = g.getImageData(0, 0, 16, 16).data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
  return {
    blob: await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 }),
    w,
    h,
    iw,
    ih,
    dark: sum / (px.length / 4) < DARK,
  };
}
async function grab(v: OpenedVideo, seconds: number, width: number): Promise<TimedFrameShot> {
  const { el, duration: d } = v,
    s = Math.max(0, Math.min(Number.isFinite(seconds) ? seconds : 0, d ? Math.max(0, d - 0.05) : Infinity));
  const seek = until(el, 'seeked', FRAME_MS, undefined);
  el.currentTime = s;
  await seek;
  if (el.readyState < 2) await until(el, 'canplay', FRAME_MS, undefined);
  return { ...(await frameOf(el, { width })), at: s };
}
// 取 seconds 秒处的一帧：{blob,w,h,iw,ih,at,dark}。打不开、截不到都抛出（超时为 TimeoutError）。
export async function grabFrame(
  file: GrabSource,
  seconds: number,
  { width = 320 }: FrameOptions = {},
): Promise<TimedFrameShot> {
  const v = await openVideo(file);
  try {
    return await grab(v, seconds, width);
  } finally {
    v.close();
  }
}
// 同一个文件的多个时间点一次打开截完：返回与 list 等长的数组，某个时间点截不到为 null；文件打不开、超时时抛出。
export async function grabFrames(
  file: GrabSource,
  list: readonly number[],
  { width = 320 }: FrameOptions = {},
): Promise<Array<TimedFrameShot | null>> {
  const v = await openVideo(file);
  try {
    const out: Array<TimedFrameShot | null> = [];
    for (const s of list) {
      if (!Number.isFinite(s)) {
        out.push(null);
        continue;
      }
      try {
        out.push(await grab(v, s, width));
      } catch (e) {
        if ((e as { name?: unknown } | null)?.name === 'TimeoutError') throw e;
        out.push(null);
      }
    }
    return out;
  } finally {
    v.close();
  }
}
// 没有书签时的默认画面：片长约 10% 处，接近纯黑再试 30%、50%，至多三次；都接近纯黑时用第一张。时长未知时取开头。
const POSTER = [0.1, 0.3, 0.5];
export async function posterFrame(file: GrabSource, { width = 320 }: FrameOptions = {}): Promise<TimedFrameShot> {
  const v = await openVideo(file);
  try {
    let first: TimedFrameShot | null = null;
    for (const f of v.duration ? POSTER : [0]) {
      const shot = await grab(v, (v.duration ?? 0) * f, width);
      if (!shot.dark) return shot;
      first ??= shot;
    }
    return first!;
  } finally {
    v.close();
  }
}
