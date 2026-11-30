// 标记范围的入口按钮上的两处共用表现（需求见 docs/req-2.2.18.zh-CN.md 第 4 节）：
// - lit(ctx, 按钮)：这本书里有前置标记时按钮上的「[ ]」图标左半边亮起（按钮带 .range-lit，图标的左半边取 --range-lit，样式在 marks/bookmarks.css）；
// - rangePop(ctx, 按钮)：有前置标记时，指针悬停或键盘聚焦在按钮上弹出（ui/hoverpop.mjs）「跳到前置标记」「取消标记」两个图标按钮。
//   浮层每个文档一个（sharedPop，按钮可以在画中画窗口里），按钮第一次被指向 / 聚焦时才接上（那时它已在最终的文档里）；没有前置标记时弹出即收起。
import { extend } from '../core/lang.mjs';
import { sharedPop } from '../ui/hoverpop.mjs';
import { setLabel } from '../ui/dom.mjs';

extend({
  rangeJump: ['Jump to range start', '跳到前置标记', '範囲の始点へ移動', '범위 시작으로 이동'],
  rangeCancel: ['Cancel range marking', '取消标记', '範囲のマークを取り消す', '범위 표시 취소'],
});

const pops = new WeakMap(); // 文档 → 共用浮层
const all = new Set();
export function lit(ctx, btn) {
  const f = ctx.range?.front();
  btn.classList.toggle('range-lit', !!f && f.book === ctx.current);
}
// 前置标记没有了：收起打开着的浮层。
export function closePops() {
  for (const p of all) p.hide();
}
function popFor(ctx, doc) {
  let it = pops.get(doc);
  if (it?.pop.isConnected) return it.shared;
  const { t } = ctx,
    pop = ctx.make('div', 'range-pop'),
    jump = ctx.iconButton('locate', t('rangeJump'), () => ctx.range.jump(), 'range-jump'),
    cancel = ctx.iconButton('close', t('rangeCancel'), () => ctx.range.clear(), 'range-cancel');
  jump.dataset.id = 'range-jump';
  cancel.dataset.id = 'range-cancel';
  pop.append(jump, cancel);
  doc.body.append(pop);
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
  pops.set(doc, { pop, shared });
  return shared;
}
export function rangePop(ctx, btn) {
  let armed = false;
  const arm = (e) => {
    if (armed || !ctx.range?.front()) return;
    armed = true;
    const shared = popFor(ctx, btn.ownerDocument);
    shared.attach(btn);
    if (e.type === 'pointerenter' ? e.pointerType === 'mouse' : e.target.matches?.(':focus-visible')) shared.show(btn);
  };
  btn.addEventListener('pointerenter', arm);
  btn.addEventListener('focusin', arm);
}
