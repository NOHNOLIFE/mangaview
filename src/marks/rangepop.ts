import type { Ctx } from '../types/ctx.ts';
import { extend } from '../core/lang.ts';
import { sharedPop } from '../ui/hoverpop.ts';
import { setLabel } from '../ui/dom.ts';

interface SharedPopHandle {
  attach(btn: HTMLElement): void;
  show(btn: HTMLElement): void;
  hide(refocus?: boolean): void;
  check(): void;
  open(): boolean;
  owner(): HTMLElement | null;
}

extend({
  rangeJump: ['Jump to range start', '跳到前置标记', '範囲の始点へ移動', '범위 시작으로 이동'],
  rangeCancel: ['Cancel range marking', '取消标记', '範囲のマークを取り消す', '범위 표시 취소'],
});

let popped: { pop: HTMLDivElement; shared: SharedPopHandle } | null = null;
const all = new Set<SharedPopHandle>();
export function lit(ctx: Ctx, btn: Element): void {
  const f = ctx.range?.front();
  btn.classList.toggle('range-lit', !!f && f.book === ctx.current);
}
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
    if (
      e.type === 'pointerenter'
        ? (e as PointerEvent).pointerType === 'mouse'
        : (e.target as Element | null)?.matches?.(':focus-visible')
    )
      shared.show(btn);
  };
  btn.addEventListener('pointerenter', arm);
  btn.addEventListener('focusin', arm);
}
