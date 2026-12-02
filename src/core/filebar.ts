// 文件行的纯逻辑（reader/filebar.ts）：总控栏上面的那一行（44px，一行、不换行）显示什么、窄时收什么。
// 行里只有两种内容，由当前文件的类型决定（rowOf）：
// - 图片：'name'：文件名在行的正中，右端是三个按钮「添加书签」「标记范围」「设置为封面」（IMAGE_BUTTONS；前两个由 media/trackbar.ts 排在最前；虚拟书的页上末尾另有「在原书中显示」，也在那里）；
// - 视频、音频：'line'：[播放键] [进度条，占满] [时间]，不显示文件名与按钮（它们在悬停播放键 / 时间弹出的媒体功能面板里，media/mediapanel.ts）；
// - 没有当前文件：'none'，行占位、内容为空。
// 窄窗口：进度条让出宽度；进度条窄到放不下最小宽度（BAR_MIN）时先收起时间（timeFits），播放键始终在；图片行的文件名自己省略中间。
import type { PageKind } from '../types/model.ts';

export type FileBarButton = 'bookmark' | 'section' | 'cover';
export type FileBarRow = 'line' | 'name' | 'none';

export const IMAGE_BUTTONS: readonly FileBarButton[] = ['bookmark', 'section', 'cover'];
export const DIRECT: readonly FileBarButton[] = ['bookmark', 'section'];
export const BAR_MIN = 96;
export const PLAY_W = 40,
  GAP = 8;
// 当前文件的类型 → 这一行显示什么。
export function rowOf(kind: PageKind | null | undefined): FileBarRow {
  if (kind === 'video' || kind === 'audio') return 'line';
  return kind === 'image' ? 'name' : 'none';
}
// 某类文件在文件行右端有的按钮（只有图片；视频、音频的在媒体功能面板里）。
export const buttonsOf = (kind: PageKind | null | undefined): FileBarButton[] =>
  kind === 'image' ? [...IMAGE_BUTTONS] : [];
// 播放行：行宽 width、时间宽 timeW 时，时间是否放得下（进度条留得出 BAR_MIN）。
export const timeFits = (width: number, timeW: number): boolean => width - PLAY_W - timeW - 2 * GAP >= BAR_MIN;
