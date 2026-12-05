import { make, icon } from './dom.ts';

export interface BookNameOptions {
  icon?: boolean;
}

export function bookName(
  el: Element,
  text: string,
  virtual?: boolean,
  { icon: withIcon = true }: BookNameOptions = {},
): void {
  el.classList.toggle('virt-name', !!virtual);
  if (!virtual || !withIcon) return void (el.textContent = text);
  const wrap = make('span', 'virt-wrap');
  wrap.append(virtMark('virt-inline'), text);
  el.replaceChildren(wrap);
}
export function virtMark(cls = ''): HTMLElement {
  const el = make('i', 'virt-mark' + (cls ? ' ' + cls : ''));
  el.append(icon('book-virtual'));
  return el;
}
export const virtChip = (): HTMLElement => virtMark('t-chip t-ico t-tone-virt');
