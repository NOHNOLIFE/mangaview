// 图片的解码与缩小，在 Worker 里进行，不占主线程（经 shrink.ts 的 shrinkOff 调用：缩略图栏与全屏缩略图的小图、正文图顺手生成的小图、封面与书签的缩略图）。
// 收到 {id, file, maxW, maxH, crop, quality, blobOnly}：解码原图（crop 给出时只取 {x, y, w, h} 这一块），按宽 ≤ maxW、高 ≤ maxH 等比缩小，
// 回传 {id, bitmap, blob, w, h, tw, th}：bitmap 为显示用的小图（blobOnly 时不要、为 null），blob 为 WebP，w / h 为原图尺寸，tw / th 为小图尺寸；
// 解不了的（如 SVG）回传 {id, error}，由主线程改用 <img> 解码。file 也可以是内存里的 Blob（正文图读进内存的那一份，不再读盘）。
interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface ThumbWorkerRequest {
  id: number;
  file: Blob;
  maxW: number;
  maxH?: number;
  crop?: CropRect | null;
  quality?: number;
  blobOnly?: boolean;
}
interface ThumbWorkerSuccess {
  id: number;
  bitmap: ImageBitmap | null;
  blob: Blob | null;
  w: number;
  h: number;
  tw: number;
  th: number;
}
interface ThumbWorkerFailure {
  id: number;
  error: string;
}
type ThumbWorkerResponse = ThumbWorkerSuccess | ThumbWorkerFailure;

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<ThumbWorkerRequest>) => void) | null;
  postMessage(message: ThumbWorkerResponse, transfer?: Transferable[]): void;
};

scope.onmessage = async ({ data: { id, file, maxW, maxH = Infinity, crop = null, quality = 0.8, blobOnly } }) => {
  try {
    const full = await createImageBitmap(file),
      w = full.width,
      h = full.height,
      sx = crop?.x ?? 0,
      sy = crop?.y ?? 0,
      sw = crop?.w ?? w,
      sh = crop?.h ?? h,
      scale = Math.min(1, maxW / sw, maxH / sh),
      canvas = new OffscreenCanvas(Math.max(1, Math.round(sw * scale)), Math.max(1, Math.round(sh * scale)));
    canvas.getContext('2d')!.drawImage(full, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    full.close();
    const tw = canvas.width,
      th = canvas.height,
      blob = await canvas.convertToBlob({ type: 'image/webp', quality }).catch(() => null),
      bitmap = blobOnly ? null : canvas.transferToImageBitmap();
    scope.postMessage({ id, bitmap, blob, w, h, tw, th }, bitmap ? [bitmap] : []);
  } catch (e) {
    scope.postMessage({ id, error: (e as { name?: string } | null)?.name || 'Error' });
  }
};

export {};
