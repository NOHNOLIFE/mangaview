// 轮换按钮：在两个以上「状态」之间轮换的按钮（不是开 / 关），如总控栏的滚动模式、循环（reader/controlbar.ts）；播放器同样可用。
// - 栏上只有一个按钮，显示当前状态的图标，图标始终是强调色（样式 cycle.css，不用 aria-pressed 表示）；提示与 aria-label 为「功能：当前状态」。
// - 点击按顺序轮换到下一个状态（末尾回到开头）；键盘聚焦时方向键左 / 右逐个切换（两端相接，不翻屏、不传到全局按键）。
// - 悬停或键盘聚焦时在按钮正上方弹出一排并列的图标按钮（全部状态，当前的按下），点其中一个直接切换，点了不收起（ui/hoverpop.ts 的 hoverPop）。
// - 状态由调用方保存：get() 读当前值，set(值) 写入；状态变化（包括别处）后调用方调用 sync() 重画按钮与弹出层。
// - 弹出层在第一次弹出前自动移到按钮旁边（按钮此时已在最终的位置上）。
// cycle({id, states: [{value, icon}], get(), set(值), label(值) → 「功能：状态」, cls?, popCls?, button?}) → {button, pop, sync(), hide()}
//   id 为按钮的 data-id（弹出层里各项为 id + '-' + 值），按钮的 data-value 为当前值；cls / popCls 是按钮、弹出层另加的类名（沿用宿主的按钮样式）；
//   button 给出时用这个已有的按钮（如 index.html 里带 id 的工具按钮），不另建；不给就自建（类名 'cycle-btn ' + cls）。
// 轮换的顺序 step 在 core/cycle.ts（纯函数，node 里可测）。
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
