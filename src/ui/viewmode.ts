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
