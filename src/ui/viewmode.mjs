// 列表的显示模式（全屏书签、全屏缩略图、书架共用，各界面各存各的偏好键）：
// 全图显示 fit（整张图都看得到，比例不同时留边）/ 填充 fill（等比放大铺满格子，超出的裁掉）/ 瀑布流 masonry（按图的比例排）。
// 纯规则：MODES、modeOf(存的值, 默认)（不认识的值取默认）。
// 按钮：viewButton(ctx, 按钮, {mode() 当前模式, change(新模式) 保存并重排}) → {sync()}：把给出的按钮做成轮换按钮（ui/cycle.mjs：
// 图标是当前模式，提示「显示模式：当前模式」，点击按 MODES 的顺序轮换，悬停 / 聚焦弹出三种直接选），按钮的 data-mode 为当前模式。
// 界面语言或模式在别处变了时调用 sync()。
import { extend } from '../core/lang.mjs';
import { addIcons } from './icons.mjs';
import { cycle } from './cycle.mjs';

extend({
  viewFit: ['Whole image', '全图显示', '全体表示', '전체 표시'],
  viewFill: ['Fill', '填充', '拡大して埋める', '채우기'],
  viewMasonry: ['Masonry', '瀑布流', 'メイソンリー', '메이슨리'],
  viewSwitch: ['Display: {now}', '显示模式：{now}', '表示モード：{now}', '표시 모드: {now}'],
});
export const MODES = ['fit', 'fill', 'masonry'];
export const modeOf = (v, fallback = 'fit') => (MODES.includes(v) ? v : fallback);
// 各模式的图标与文案 key。
export const LOOK = {
  fit: { icon: 'view-fit', label: 'viewFit' },
  fill: { icon: 'view-fill', label: 'viewFill' },
  masonry: { icon: 'view-masonry', label: 'viewMasonry' },
};
const ICONS = {
  'view-fit': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8.5 4v16M15.5 4v16"/>',
  'view-fill':
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 12h10M9.5 9.5 7 12l2.5 2.5M14.5 9.5 17 12l-2.5 2.5"/>',
  'view-masonry':
    '<rect x="4" y="4" width="7" height="10" rx="1.5"/><rect x="13" y="4" width="7" height="6" rx="1.5"/><rect x="4" y="16" width="7" height="4" rx="1.5"/><rect x="13" y="12" width="7" height="8" rx="1.5"/>',
};

export function viewButton(ctx, btn, { mode, change }) {
  addIcons(ICONS);
  const c = cycle({
    id: 'view',
    states: MODES.map((m) => ({ value: m, icon: LOOK[m].icon })),
    get: () => modeOf(mode()),
    set: (m) => {
      change(m);
      btn.dataset.mode = m;
    },
    label: (m) => ctx.fmt('viewSwitch', { now: ctx.t(LOOK[m].label) }),
    button: btn,
  });
  function sync() {
    c.sync();
    btn.dataset.mode = modeOf(mode());
  }
  sync();
  return { sync };
}
