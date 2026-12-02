// 标记范围的入口按钮上的两处共用表现：
// - lit(ctx, 按钮)：这本书里有前置标记时按钮上的「[ ]」图标左半边亮起（按钮带 .range-lit，图标的左半边取 --range-lit，样式在 marks/bookmarks.css）；
// - rangePop(ctx, 按钮)：有前置标记时，指针悬停或键盘聚焦在按钮上弹出（ui/hoverpop.ts）「跳到前置标记」「取消标记」两个图标按钮。
//   浮层只有一个（sharedPop），按钮第一次被指向 / 聚焦时才接上；没有前置标记时弹出即收起。
import type { Ctx } from '../types/ctx.ts';
import { extend } from '../core/lang.ts';
import { sharedPop as _sharedPop } from '../ui/hoverpop.ts';
import { setLabel } from '../ui/dom.ts';

interface SharedPopHandle {
  attach(btn: HTMLElement): void;
  show(btn: HTMLElement): void;
  hide(refocus?: boolean): void;
  check(): void;
  open(): boolean;
  owner(): HTMLElement | null;
}
const sharedPop = _sharedPop as (
  pop: HTMLElement,
  opts?: { fill?: (btn: HTMLElement) => void; after?: (btn: HTMLElement) => void; hold?: () => boolean },
) => SharedPopHandle;

extend({
  rangeJump: ['Jump to range start', '跳到前置标记', '範囲の始点へ移動', '범위 시작으로 이동'],
  rangeCancel: ['Cancel range marking', '取消标记', '範囲のマークを取り消す', '범위 표시 취소'],
});

let popped: { pop: HTMLDivElement; shared: SharedPopHandle } | null = null; // 共用浮层：{pop, shared}
const all = new Set<SharedPopHandle>();
export function lit(ctx: Ctx, btn: Element): void {
  const f = ctx.range?.front();
  btn.classList.toggle('range-lit', !!f && f.book === ctx.current);
}
// 前置标记没有了：收起打开着的浮层。
export function closePops(): void {
  for (const p of all) p.hide();
}
function popFor(ctx: Ctx): SharedPopHandle {
  if (popped?.pop.isConnected) return popped.shared;
  const { t } = ctx,
    pop = ctx.make('div', 'range-pop'),
    jump = ctx.iconButton('locate', t('rangeJump'), () => ctx.range.jump(), 'range-jump'),
    cancel = ctx.iconButton('close', t('rangeCancel'), () => ctx.range.clear(), 'range-cancel');
  jump.dataset.id = 'range-jump';
  cancel.dataset.id = 'range-cancel';
  pop.append(jump, cancel);
  document.body.append(pop);
  const shared = sharedPop(pop, {
    fill() {
      setLabel(jump, t('rangeJump'));
      setLabel(cancel, t('rangeCancel'));
    },
    after() {
      if (!ctx.range.front()) shared.hide();
    },
  });
  all.add(shared);
  popped = { pop, shared };
  return shared;
}
export function rangePop(ctx: Ctx, btn: HTMLElement): void {
  let armed = false;
  const arm = (e: PointerEvent | FocusEvent): void => {
    if (armed || !ctx.range?.front()) return;
    armed = true;
    const shared = popFor(ctx);
    shared.attach(btn);
    if (e.type === 'pointerenter' ? (e as PointerEvent).pointerType === 'mouse' : (e.target as Element | null)?.matches?.(':focus-visible'))
      shared.show(btn);
  };
  btn.addEventListener('pointerenter', arm);
  btn.addEventListener('focusin', arm);
}
