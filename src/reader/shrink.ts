// @ts-nocheck
// ---- 图片的解码与缩小放在 Worker 里（thumbworker.ts），不占主线程：主线程解码、缩小一张漫画页要 20ms 以上，回读画布再要 10ms 左右，
// 落在滚动、拖动当中就会掉帧。shrinkOff(file, {maxW, maxH, crop, quality, blobOnly}) → {bitmap, blob, w, h, tw, th}（见 thumbworker.ts）；
// Worker 不可用、解不了（矢量图）或 OFF_MS 内不回话时为 null，调用方退回主线程的 <img> 解码。offMain()：Worker 是否还可用。
const OFF_MS = 30000;
let worker = null,
  asked = 0;
const asks = new Map();
export const vector = (file) => file.type === 'image/svg+xml' || /\.svg$/i.test(file.name ?? '');
export const offMain = () => worker !== false;
export function shrinkOff(file, opts) {
  if (worker === false || vector(file)) return null;
  if (!worker)
    try {
      worker = new Worker(new URL('./thumbworker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const ok = asks.get(data.id);
        asks.delete(data.id);
        if (ok) ok(data.error ? null : data);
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
    worker.postMessage({ id, file, ...opts });
  });
}
