// 无损剪切（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §5 方案 B、§5.1）：导出虚拟书时把带时间范围的媒体不转码地重新封装成只含范围的新文件。
// 由 shelf/export.ts 作为 core/exportrun.ts ExportDeps.slice 传入；Mediabunny 按需加载。
// 基础提交里是空实现（一律返回 null，即整文件复制），第三期落地。
import type { SliceMedia } from '../core/exportrun.ts';

export const sliceMedia: SliceMedia = async () => null;
