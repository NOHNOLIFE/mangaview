// 专注模式（默认开启）：常驻的书架书签列表和停靠的缩略图栏，在没有悬停、没有键盘焦点时隐藏内容（仍占位，不收起），
// 底色与阅读区相同的中性深色，减少干扰；鼠标移上去即淡入显示。样式全在 focus.css，这里只负责开关，
// 以及"键盘焦点在侧栏里"的标记（.kb）：用类名而不是 :has(:focus-visible)，后者在往侧栏里插入节点（虚拟列表滚动时）要重新核对整个侧栏。
import type { Ctx } from '../types/ctx.ts';
import { extend } from '../core/lang.ts';
import { toggle } from '../panels/settings.ts';

type ToggleOptions = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  def?: boolean;
  apply?: (on: boolean) => void;
};
const registerToggle = toggle as (ctx: Ctx, opts: ToggleOptions) => void;

extend({
  focusMode: [
    'Focus mode: side panels show their content only on hover',
    '专注模式：侧栏只在悬停时显示内容',
    '集中モード：サイドパネルはホバー時だけ内容を表示',
    '집중 모드: 사이드 패널은 마우스를 올렸을 때만 내용 표시',
  ],
});
export function install(ctx: Ctx): void {
  const apply = (on: boolean): void => {
    document.body.classList.toggle('focus-mode', on);
  };
  registerToggle(ctx, { id: 'focusMode', group: 'reading', label: 'focusMode', apply }); // 设置类：别的窗口切换后即时跟随
  apply(!!ctx.get('focusMode'));
  // 键盘焦点在哪个侧栏里：焦点变化、按键（鼠标点出的焦点在按键后变为可见）之后更新。
  const kb = (): void => {
    for (const el of document.querySelectorAll('#shelfmarks, #panel'))
      el.classList.toggle('kb', !!el.querySelector(':focus-visible'));
  };
  const soon = (): void => queueMicrotask(kb);
  for (const type of ['focusin', 'focusout', 'keydown']) document.addEventListener(type, soon, true);
}
