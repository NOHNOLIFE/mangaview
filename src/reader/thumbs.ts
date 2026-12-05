import { storage } from '../core/store.ts';
import { shrinkOff } from './shrink.ts';
import { origin } from '../core/virtual.ts';
import type { Book, Page } from '../types/model.ts';
import type { ImageResource } from '../types/provider.ts';
import type { CropRect, MadeThumb, ThumbView } from './types.ts';
export type { CropRect, MadeThumb, ThumbView };

export interface MakeThumbOptions {
  width?: number;
  crop?: CropRect | null;
}
interface ThumbCacheEntry {
  out: ThumbView;
  size: number;
}
export interface PageThumbEntry {
  blob: Blob;
  w: number;
  h: number;
  stamp: string;
  epoch: number;
  url: string | null;
  checking?: boolean;
}
export interface ReadyPageThumbEntry extends PageThumbEntry {
  url: string;
}

// 缩略图存取与内存缓存：IndexedDB 存封面/书签/视频记忆图（不随原文件失效），页面小图仅存会话内存按字节 LRU 淘汰。
async function blobOf(src: Blob | ImageResource): Promise<Blob> {
  if (src instanceof Blob) return src;
  if (src.kind === 'blob') return src.blob;
  try {
    return await (await fetch(src.url)).blob();
  } finally {
    src.revoke?.();
  }
}
export async function makeThumb(
  src: Blob | ImageResource,
  { width = 320, crop = null }: MakeThumbOptions = {},
): Promise<MadeThumb> {
  const blob = await blobOf(src);
  const out = await shrinkOff(blob, { maxW: width, crop, quality: 0.82, blobOnly: true });
  if (out?.blob) return { blob: out.blob, w: out.tw, h: out.th, iw: out.w, ih: out.h };
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const sx = crop?.x ?? 0,
      sy = crop?.y ?? 0,
      sw = crop?.w ?? img.naturalWidth,
      sh = crop?.h ?? img.naturalHeight;
    const scale = Math.min(1, width / sw),
      w = Math.max(1, Math.round(sw * scale)),
      h = Math.max(1, Math.round(sh * scale));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d')!.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    return {
      blob: await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 }),
      w,
      h,
      iw: img.naturalWidth,
      ih: img.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
// 淘汰的对象 URL 延后释放，防止刚赋给 <img> 尚未加载完即失效；调用方不可自行长期缓存 URL。
let THUMB_BYTES = 48 * 1024 * 1024,
  thumbBytes = 0;
const cache = new Map<string, ThumbCacheEntry>();
export async function getThumb(key: string): Promise<ThumbView | null> {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit.out;
  }
  const rec = await storage().thumbs.get(key);
  if (!rec) return null;
  const again = cache.get(key); // 同一个键并发读取时只留一份
  if (again) return again.out;
  const size = rec.blob?.size ?? 0,
    out: ThumbView = { url: URL.createObjectURL(rec.blob), w: rec.w, h: rec.h };
  cache.set(key, { out, size });
  thumbBytes += size;
  for (const k of cache.keys()) {
    if (thumbBytes <= THUMB_BYTES || k === key) break;
    dropThumb(k, true);
  }
  return out;
}
function dropThumb(key: string, later: boolean): void {
  const e = cache.get(key);
  if (!e) return;
  cache.delete(key);
  thumbBytes -= e.size;
  if (later) setTimeout(URL.revokeObjectURL, 10000, e.out.url);
  else URL.revokeObjectURL(e.out.url);
}
// 供测试查询缓存占用与调整上限（正常运行不调用）。
export const thumbCacheSize = (): { count: number; bytes: number; limit: number } => ({
  count: cache.size,
  bytes: thumbBytes,
  limit: THUMB_BYTES,
});
export function limitThumbs(bytes: number): void {
  THUMB_BYTES = bytes;
  for (const k of [...cache.keys()]) if (thumbBytes > THUMB_BYTES) dropThumb(k, true);
}
export async function saveThumb(key: string, { blob, w, h }: { blob: Blob; w: number; h: number }): Promise<void> {
  await storage().thumbs.put(key, { blob, w, h });
  forget(key);
}
export function forget(prefix: string): void {
  for (const k of [...cache.keys()]) if (k === prefix || k.startsWith(prefix)) dropThumb(k, false);
}
export async function dropThumbs(bookId: string): Promise<void> {
  forget(bookId + ':');
  forgetPages(bookId + ':');
  await storage().thumbs.deletePrefix(bookId + ':');
}

// 页面小图仅缓存缩小后 WebP（按页对象 ID 建键，避免多目录书串图）；窗口重获焦点后按 stamp 校验修改。
const PAGE_BYTES = 64 * 1024 * 1024,
  pageIds = new WeakMap<Page, number>(),
  pages = new Map<string, PageThumbEntry>();
let pageBytes = 0,
  nextPage = 0,
  epoch = 0;
addEventListener('focus', () => {
  epoch++;
});
// 虚拟书复用原页键，避免同一张图重复生成小图与二次读盘。
export function pageKey(book: Book, page: Page): string {
  const o = page.ref && origin(page);
  if (o) [book, page] = [o.book, o.page];
  let id = pageIds.get(page);
  if (id == null) pageIds.set(page, (id = ++nextPage));
  return book.id + ':' + id;
}
export function pageThumb(key: string): ReadyPageThumbEntry | null {
  const e = pages.get(key);
  if (!e) return null;
  pages.delete(key);
  pages.set(key, e);
  e.url ??= URL.createObjectURL(e.blob);
  return e as ReadyPageThumbEntry;
}
export const hasPageThumb = (key: string): boolean => pages.has(key);
export const pageStale = (e: PageThumbEntry): boolean => e.epoch !== epoch;
export function pageChecked(e: PageThumbEntry): void {
  e.epoch = epoch;
}
export function keepPageThumb(key: string, blob: Blob, w: number, h: number, stamp: string): void {
  dropPage(key);
  pages.set(key, { blob, w, h, stamp, epoch, url: null });
  pageBytes += blob.size;
  for (const k of pages.keys()) {
    if (pageBytes <= PAGE_BYTES) break;
    dropPage(k);
  }
}
// 对象 URL 延后释放：刚设给 <img> 还没加载完的不会失效。
export function dropPage(key: string): void {
  const e = pages.get(key);
  if (!e) return;
  pages.delete(key);
  pageBytes -= e.blob.size;
  if (e.url) setTimeout(URL.revokeObjectURL, 10000, e.url);
}
export function forgetPages(prefix: string): void {
  for (const k of [...pages.keys()]) if (k.startsWith(prefix)) dropPage(k);
}
export const pageCacheSize = (): { count: number; bytes: number } => ({ count: pages.size, bytes: pageBytes });
