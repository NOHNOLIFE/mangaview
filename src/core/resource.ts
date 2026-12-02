// 文件 → 资源：把一个磁盘支撑的 File（或会话内的 File）包装成 MediaResource / ImageResource / TextResource（接口见 types/provider.ts 文件头「必须保住的现有行为」）。
// 只包装、不读盘：stamp / size / lastModified 来自 File 自带的元数据；媒体只给 url()（对象 URL，Chromium 按字节范围读），没有读字节的方法；
// 图片给尚未读入内存的 blob（读盘一次、正文与缩略图共享的责任在消费者，reader/imagequeue.ts）；旁挂文本给 bytes()（调用方自己限时）。
import type {
  FileStat,
  HeadResource,
  ImageBlobResource,
  ImageOpenOptions,
  MediaResource,
  ResourceInfo,
  TextResource,
} from '../types/provider.ts';

/** `${lastModified}:${size}`：文件变了即不同（缩略图、播放失败记号据此作废；原 reader/thumbs.ts fileStamp，已并入这里）。 */
export const stampOf = (file: Pick<File, 'lastModified' | 'size'>): string => file.lastModified + ':' + file.size;

function infoOf(file: File): ResourceInfo {
  return {
    name: file.name,
    stamp: stampOf(file),
    size: file.size,
    lastModified: file.lastModified,
    ...(file.type ? { mime: file.type } : {}),
  };
}
export const statOf = (file: File): FileStat => ({ size: file.size, lastModified: file.lastModified });

/** 视频 / 音频：url() 第一次调用才创建对象 URL（不读盘），release() 撤销（没创建过也安全）。 */
export function mediaResource(file: File): MediaResource {
  let url: string | null = null;
  return {
    ...infoOf(file),
    url: () => (url ??= URL.createObjectURL(file)),
    release() {
      if (url === null) return;
      URL.revokeObjectURL(url);
      url = null;
    },
  };
}
/** 图片：本地文件一律 kind: 'blob'（不论 variant：Web 下小图也由 ThumbWorker 从原文件缩小）。 */
export const imageResource = (file: File, _opts?: ImageOpenOptions): ImageBlobResource => ({
  ...infoOf(file),
  kind: 'blob',
  blob: file,
});
/** 文件头部（封面指纹）：size 来自元数据，bytes() 只读开头至多 n 字节（slice，不读整份）。 */
export const headResource = (file: File, n: number): HeadResource => ({
  ...infoOf(file),
  size: file.size,
  bytes: () => file.slice(0, n).arrayBuffer(),
});
/** 旁挂文本（字幕、.pbf）：bytes() 读一次内容。 */
export const textResource = (file: File): TextResource => ({ ...infoOf(file), bytes: () => file.arrayBuffer() });
