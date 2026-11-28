// 列表的显示模式（全屏书签、全屏缩略图、书架共用，各界面各存各的偏好键）：
// 全图显示 fit（整张图都看得到，比例不同时留边）/ 填充 fill（等比放大铺满格子，超出的裁掉）/ 瀑布流 masonry（按图的比例排）。
// 纯规则：MODES、modeOf(存的值, 默认)（不认识的值取默认）、nextMode（全图 → 填充 → 瀑布流 → 全图）。
// 按钮：viewButton(ctx, 按钮, {mode() 当前模式, change(新模式) 保存并重排}) → {sync()}：图标是当前模式，
// 提示写明当前模式与点击后切到哪种；点击轮换。界面语言或模式在别处变了时调用 sync()。
import { extend } from '../core/lang.mjs';
import { addIcons } from './icons.mjs';

extend({
  viewFit: ['Whole image', '全图显示', '全体表示', '전체 표시'],
  viewFill: ['Fill', '填充', '拡大して埋める', '채우기'],
  viewMasonry: ['Masonry', '瀑布流', 'メイソンリー', '메이슨리'],
  viewSwitch: [
    'Display: {now} — click for {next}',
    '显示模式：{now}（点击切换为{next}）',
    '表示モード：{now}（クリックで{next}に切替）',
    '표시 모드: {now} (클릭하면 {next}(으)로 전환)',
  ],
});
export const MODES = ['fit', 'fill', 'masonry'];
export const modeOf = (v, fallback = 'fit') => (MODES.includes(v) ? v : fallback);
export const nextMode = (m) => MODES[(MODES.indexOf(modeOf(m)) + 1) % MODES.length];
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
  function sync() {
    const now = modeOf(mode()),
      label = ctx.fmt('viewSwitch', { now: ctx.t(LOOK[now].label), next: ctx.t(LOOK[nextMode(now)].label) });
    if (btn.dataset.mode !== now) btn.replaceChildren(ctx.icon(LOOK[now].icon));
    btn.dataset.mode = now;
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
  btn.addEventListener('click', () => {
    change(nextMode(mode()));
    sync();
  });
  sync();
  return { sync };
}
