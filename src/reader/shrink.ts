// 图片解码与缩小放到 Worker（thumbworker.ts），避免主线程耗时 30ms+ 导致滚动掉帧；不可用或超时则回退 <img>。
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
