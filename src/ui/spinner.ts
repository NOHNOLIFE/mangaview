// 加载动画（共用件，规则见 {HiBako_H}/pwa/docs/guide/ui/interaction.md「加载要看得见」）：转圈 + 可选的一行文字（如「正在加载」「正在解压 42%」）
// + 可选的第二行小字（如文件名，过长时至多两行、末尾省略）。
// spinner({ text?, sub?, delay? }) 返回元素 .mv-spin（放进要表示加载的那块画面里，由调用方定位，默认在父元素里居中）；
// 出现前有 delay 毫秒的延迟（默认 300，CSS 动画实现，不用计时器）：快的加载不闪一下。setSpinText(el, 文字) 改文字、setSpinSub(el, 文字) 改第二行（空则不显示该行）。
// 只做外观，不管何时显示、何时移除；不带业务文案（文字由调用方传入已翻译的）。
import { make } from './dom.ts';

export interface SpinnerOptions {
  text?: string;
  /** 第二行小字（如文件名）。 */
  sub?: string;
  /** 出现前的延迟（毫秒），默认 300；0 立即出现。 */
  delay?: number;
}
export function spinner({ text = '', sub = '', delay = 300 }: SpinnerOptions = {}): HTMLElement {
  const el = make('div', 'mv-spin'),
    ring = make('span', 'mv-spin-ring'),
    lines = make('span', 'mv-spin-lines'),
    label = make('span', 'mv-spin-text'),
    second = make('span', 'mv-spin-sub');
  el.setAttribute('role', 'status');
  el.style.setProperty('--spin-delay', delay + 'ms');
  ring.setAttribute('aria-hidden', 'true');
  lines.append(label, second);
  el.append(ring, lines);
  setSpinText(el, text);
  setSpinSub(el, sub);
  return el;
}
export function setSpinText(el: HTMLElement, text: string): void {
  const label = el.querySelector<HTMLElement>('.mv-spin-text');
  if (!label) return;
  label.textContent = text;
  label.hidden = !text;
}
export function setSpinSub(el: HTMLElement, text: string): void {
  const line = el.querySelector<HTMLElement>('.mv-spin-sub');
  if (!line || line.textContent === text) return;
  line.textContent = text;
  line.hidden = !text;
}
