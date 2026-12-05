import { make } from './dom.ts';

export interface SpinnerOptions {
  text?: string;
  sub?: string;
  /** 延迟出现毫秒数（0 为立即出现），避免短加载闪烁。 */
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
