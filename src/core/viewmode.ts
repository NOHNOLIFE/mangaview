// @ts-nocheck
// 列表显示模式的纯规则（界面与轮换按钮在 ui/viewmode.ts）：
// 全图显示 fit（整张图都看得到，比例不同时留边）/ 填充 fill（等比放大铺满格子，超出的裁掉）/ 瀑布流 masonry（按图的比例排）。
// MODES 为轮换的顺序，modeOf(存的值, 默认)（不认识的值取默认），LOOK 为各模式的图标与文案 key。
export const MODES = ['fit', 'fill', 'masonry'];
export const modeOf = (v, fallback = 'fit') => (MODES.includes(v) ? v : fallback);
export const LOOK = {
  fit: { icon: 'view-fit', label: 'viewFit' },
  fill: { icon: 'view-fill', label: 'viewFill' },
  masonry: { icon: 'view-masonry', label: 'viewMasonry' },
};
