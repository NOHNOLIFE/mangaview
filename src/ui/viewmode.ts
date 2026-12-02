// 列表的显示模式（全屏书签、全屏缩略图、书架共用，各界面各存各的偏好键）：
// 全图显示 fit（整张图都看得到，比例不同时留边）/ 填充 fill（等比放大铺满格子，超出的裁掉）/ 瀑布流 masonry（按图的比例排）。
// 纯规则 MODES、modeOf(存的值, 默认)（不认识的值取默认）、LOOK（各模式的图标与文案 key）在 core/viewmode.ts（node 里可测），这里重新导出。
// 按钮：viewButton(ctx, 按钮 | null, {mode() 当前模式, change(新模式) 保存并重排, cls?}) → {button, sync()}：把给出的按钮做成轮换按钮（不给就自建，cls 为它的类名；ui/cycle.ts：
// 图标是当前模式，提示「显示模式：当前模式」，点击按 MODES 的顺序轮换，悬停 / 聚焦弹出三种直接选），按钮的 data-mode 为当前模式。
// 界面语言或模式在别处变了时调用 sync()。
import { extend } from '../core/lang.ts';
import { cycle } from './cycle.ts';
import { MODES, modeOf, LOOK } from '../core/viewmode.ts';
import type { TileMode } from '../types/prefs.ts';
import type { CoreCtx } from '../core/types.ts';

export interface ViewButtonOptions {
  mode(): unknown;
  change(next: TileMode): void;
  cls?: string;
}
export interface ViewButtonHandle {
  button: HTMLButtonElement;
  sync(): void;
}

extend({
  viewFit: ['Whole image', '全图显示', '全体表示', '전체 표시'],
  viewFill: ['Fill', '填充', '拡大して埋める', '채우기'],
  viewMasonry: ['Masonry', '瀑布流', 'メイソンリー', '메이슨리'],
  viewSwitch: ['Display: {now}', '显示模式：{now}', '表示モード：{now}', '표시 모드: {now}'],
});
export { MODES, modeOf, LOOK };
export function viewButton(
  ctx: Pick<CoreCtx, 't' | 'fmt'>,
  btn: HTMLButtonElement | null,
  { mode, change, cls = '' }: ViewButtonOptions,
): ViewButtonHandle {
  const c = cycle({
    id: 'view',
    states: MODES.map((m) => ({ value: m, icon: LOOK[m].icon })),
    get: () => modeOf(mode()),
    set: (m) => {
      change(m);
      button.dataset.mode = m;
    },
    label: (m) => ctx.fmt('viewSwitch', { now: ctx.t(LOOK[m].label) }),
    cls,
    button: btn,
  });
  const button = c.button;
  function sync(): void {
    c.sync();
    button.dataset.mode = modeOf(mode());
  }
  sync();
  return { button, sync };
}
