import { step } from '../core/cycle.ts';
import { hoverPop } from './hoverpop.ts';
import { make, icon, setLabel } from './dom.ts';

export interface CycleState<T extends string = string> {
  value: T;
  icon: string;
}
export interface CycleOptions<T extends string = string> {
  id: string;
  states: readonly CycleState<T>[];
  get(): T;
  set(value: T): void;
  label(value: T): string;
  cls?: string;
  popCls?: string;
  button?: HTMLButtonElement | null;
}
export interface CycleHandle {
  button: HTMLButtonElement;
  pop: HTMLDivElement;
  sync(): void;
  hide(): void;
}

export function cycle<T extends string>({
  id,
  states,
  get,
  set,
  label,
  cls = '',
  popCls = '',
  button = null,
}: CycleOptions<T>): CycleHandle {
  const values = states.map((s) => s.value),
    iconOf = new Map<T, string>(states.map((s) => [s.value, s.icon]));
  const pop = make('div', ('cycle-pop ' + popCls).trim());
  let btn: HTMLButtonElement;
  if (button) {
    button.classList.add('cycle-btn', ...cls.split(' ').filter(Boolean));
    button.replaceChildren();
    btn = button;
  } else btn = make('button', ('cycle-btn ' + cls).trim());
  btn.dataset.id = id;
  btn.setAttribute('aria-haspopup', 'true');
  btn.setAttribute('aria-expanded', 'false');
  btn.append(icon(states[0].icon));
  pop.dataset.for = id;
  pop.setAttribute('role', 'group');
  const items = states.map((s) => {
    const b = make('button', 'cycle-item');
    b.dataset.id = id + '-' + s.value;
    b.dataset.value = s.value;
    b.append(icon(s.icon));
    b.addEventListener('click', () => {
      if (get() !== s.value) set(s.value);
      sync();
    });
    pop.append(b);
    return b;
  });
  // 弹出层紧挨着按钮（在指针进入、聚焦的处理之前，hoverPop 之后弹出时已就位）。
  const place = (): void => {
    if (btn.isConnected && !pop.isConnected) btn.after(pop);
  };
  btn.addEventListener('pointerenter', place);
  btn.addEventListener('focus', place);
  const h = hoverPop(btn, pop, () => sync());
  pop.addEventListener('toggle', (e) => btn.setAttribute('aria-expanded', String(e.newState === 'open')));
  btn.addEventListener('click', () => {
    set(step(values, get(), 1));
    sync();
  });
  btn.addEventListener('keydown', (e) => {
    const d = ({ ArrowRight: 1, ArrowLeft: -1 } as Record<string, number | undefined>)[e.key];
    if (d == null) return;
    e.preventDefault();
    e.stopPropagation(); // 不翻屏、不触发全局按键
    set(step(values, get(), d));
    sync();
  });
  function sync(): void {
    const v = get(),
      text = label(v);
    const use = btn.querySelector('use'),
      href = '#i-' + (iconOf.get(v) ?? states[0].icon);
    if (use && use.getAttribute('href') !== href) use.setAttribute('href', href);
    setLabel(btn, text);
    btn.dataset.value = v;
    for (const b of items) {
      const val = b.dataset.value as T;
      setLabel(b, label(val));
      b.setAttribute('aria-pressed', String(val === v));
    }
    if (btn.disabled) h.hide();
  }
  sync();
  return { button: btn, pop, sync, hide: h.hide };
}
