// 列表显示模式的纯规则（界面与轮换按钮在 ui/viewmode.ts）：
// 全图显示 fit（整张图都看得到，比例不同时留边）/ 填充 fill（等比放大铺满格子，超出的裁掉）/ 瀑布流 masonry（按图的比例排）。
// MODES 为轮换的顺序，modeOf(存的值, 默认)（不认识的值取默认），LOOK 为各模式的图标与文案 key。
import type { TileMode } from '../types/prefs.ts';

export interface TileModeLook {
  icon: string;
  label: string;
}

export const MODES: readonly TileMode[] = ['fit', 'fill', 'masonry'];
export const modeOf = (v: unknown, fallback: TileMode = 'fit'): TileMode =>
  MODES.includes(v as TileMode) ? (v as TileMode) : fallback;
export const LOOK: Record<TileMode, TileModeLook> = {
  fit: { icon: 'view-fit', label: 'viewFit' },
  fill: { icon: 'view-fill', label: 'viewFill' },
  masonry: { icon: 'view-masonry', label: 'viewMasonry' },
};
