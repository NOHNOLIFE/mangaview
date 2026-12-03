// ---- 图片的解码与缩小放在 Worker 里（thumbworker.ts），不占主线程：主线程解码、缩小一张漫画页要 20ms 以上，回读画布再要 10ms 左右，
// 落在滚动、拖动当中就会掉帧。shrinkOff(file, {maxW, maxH, crop, quality, blobOnly}) → {bitmap, blob, w, h, tw, th}（见 thumbworker.ts）；
// Worker 不可用、解不了（矢量图）或 OFF_MS 内不回话时为 null，调用方退回主线程的 <img> 解码。offMain()：Worker 是否还可用。
import type { CropRect } from './types.ts';

export interface ShrinkOptions {
  maxW: number;
  maxH?: number;
  crop?: CropRect | null;
  quality?: number;
  blobOnly?: boolean;
}
export interface ShrinkResult {
  id: number;
  bitmap: ImageBitmap | null;
  blob: Blob | null;
  w: number;
  h: number;
  tw: number;
  th: number;
  error?: undefined;
}
export interface ShrinkBitmapResult extends ShrinkResult {
  bitmap: ImageBitmap;
}
interface ShrinkError {
  id: number;
  error: string;
  bitmap?: undefined;
}
type WorkerResponse = ShrinkResult | ShrinkError;
type BlobLike = Blob & { name?: string };

const OFF_MS = 30000;
let worker: Worker | false | null = null,
  asked = 0;
const asks = new Map<number, (out: ShrinkResult | null) => void>();
export const vector = (file: { type: string; name?: string }): boolean =>
  file.type === 'image/svg+xml' || /\.svg$/i.test(file.name ?? '');
export const offMain = (): boolean => worker !== false;
export function shrinkOff(
  file: BlobLike,
  opts: ShrinkOptions & { blobOnly: true },
): Promise<ShrinkResult | null> | null;
export function shrinkOff(
  file: BlobLike,
  opts: ShrinkOptions & { blobOnly?: false },
): Promise<ShrinkBitmapResult | null> | null;
export function shrinkOff(file: BlobLike, opts: ShrinkOptions): Promise<ShrinkResult | null> | null;
export function shrinkOff(file: BlobLike, opts: ShrinkOptions): Promise<ShrinkResult | null> | null {
  if (worker === false || vector(file)) return null;
  if (!worker)
    try {
      worker = new Worker(new URL('./thumbworker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
        const ok = asks.get(data.id);
        asks.delete(data.id);
        if (ok) ok(data.error ? null : (data as ShrinkResult));
        else data.bitmap?.close();
      };
      worker.onerror = () => {
        worker = false;
        for (const ok of asks.values()) ok(null);
        asks.clear();
      };
    } catch {
      worker = false;
      return null;
    }
  const w = worker;
  return new Promise((ok) => {
    const id = ++asked,
      timer = setTimeout(() => {
        asks.delete(id);
        ok(null);
      }, OFF_MS);
    asks.set(id, (out) => {
      clearTimeout(timer);
      ok(out);
    });
    w.postMessage({ id, file, ...opts });
  });
}
