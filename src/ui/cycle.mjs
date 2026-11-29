// 轮换按钮：在两个以上「状态」之间轮换的按钮（不是开 / 关），如总控栏的滚动模式、循环（reader/controlbar.mjs）；画中画同样可用。
// - 栏上只有一个按钮，显示当前状态的图标，图标始终是强调色（样式 cycle.css，不用 aria-pressed 表示）；提示与 aria-label 为「功能：当前状态」。
// - 点击按顺序轮换到下一个状态（末尾回到开头）；键盘聚焦时方向键左 / 右逐个切换（两端相接，不翻屏、不传到全局按键）。
// - 悬停或键盘聚焦时在按钮正上方弹出一排并列的图标按钮（全部状态，当前的按下），点其中一个直接切换，点了不收起（ui/hoverpop.mjs 的 hoverPop）。
// - 状态由调用方保存：get() 读当前值，set(值) 写入；状态变化（包括别处、别的窗口改的）后调用方调用 sync() 重画按钮与弹出层。
// - 按按钮所在的文档工作：按钮可以放进别的文档（画中画窗口），弹出层在第一次弹出前自动移到按钮旁边（同一个文档）；
//   那个文档要有 cycle.css 与图标 sprite（画中画按 media/pipview.mjs 的 STYLES 注入）。
// cycle({id, states: [{value, icon}], get(), set(值), label(值) → 「功能：状态」, cls?, popCls?, button?}) → {button, pop, sync(), hide()}
//   id 为按钮的 data-id（弹出层里各项为 id + '-' + 值），按钮的 data-value 为当前值；cls / popCls 是按钮、弹出层另加的类名（沿用宿主的按钮样式）；
//   button 给出时用这个已有的按钮（如 index.html 里带 id 的工具按钮），不另建。
import { hoverPop } from './hoverpop.mjs';

// 建元素、图标（同 ui/dom.mjs 的 make / icon；不引入 dom.mjs，这个模块在 node 里也能载入，纯函数 step 由 tests/core/cycle.test.mjs 覆盖）。
const make = (tag, cls) => {
  const el = document.createElement(tag);
  el.className = cls;
  return el;
};
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg',
    svg = document.createElementNS(NS, 'svg'),
    use = document.createElementNS(NS, 'use');
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

// 下一个状态：d 为 ±1，两端相接；不认识的当前值从第一个算起。
export function step(values, v, d = 1) {
  const i = values.indexOf(v),
    n = values.length;
  if (i < 0) return values[0];
  return values[(i + (d < 0 ? n - 1 : 1)) % n];
}

export function cycle({ id, states, get, set, label, cls = '', popCls = '', button = null }) {
  const values = states.map((s) => s.value),
    iconOf = new Map(states.map((s) => [s.value, s.icon]));
  const pop = make('div', ('cycle-pop ' + popCls).trim());
  if (button) {
    button.classList.add('cycle-btn', ...cls.split(' ').filter(Boolean));
    button.replaceChildren();
  } else button = make('button', ('cycle-btn ' + cls).trim());
  button.type = 'button';
  button.dataset.id = id;
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.append(icon(states[0].icon));
  pop.dataset.for = id;
  pop.setAttribute('role', 'group');
  const items = states.map((s) => {
    const b = make('button', 'cycle-item');
    b.type = 'button';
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
  // 弹出层与按钮在同一个文档里、紧挨着按钮（在指针进入、聚焦的处理之前，hoverPop 之后弹出时已就位）。
  const place = () => {
    if (button.isConnected && (pop.ownerDocument !== button.ownerDocument || !pop.isConnected)) button.after(pop);
  };
  button.addEventListener('pointerenter', place);
  button.addEventListener('focus', place);
  const h = hoverPop(button, pop, () => sync());
  pop.addEventListener('toggle', (e) => button.setAttribute('aria-expanded', String(e.newState === 'open')));
  button.addEventListener('click', () => {
    set(step(values, get(), 1));
    sync();
  });
  button.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (d == null) return;
    e.preventDefault();
    e.stopPropagation(); // 不翻屏、不触发全局按键
    set(step(values, get(), d));
    sync();
  });
  function sync() {
    const v = get(),
      text = label(v);
    const use = button.querySelector('use'),
      href = '#i-' + (iconOf.get(v) ?? states[0].icon);
    if (use.getAttribute('href') !== href) use.setAttribute('href', href);
    if (button.title !== text) button.title = text;
    if (button.getAttribute('aria-label') !== text) button.setAttribute('aria-label', text);
    button.dataset.value = v;
    for (const b of items) {
      const t = label(b.dataset.value);
      if (b.title !== t) b.title = t;
      if (b.getAttribute('aria-label') !== t) b.setAttribute('aria-label', t);
      b.setAttribute('aria-pressed', String(b.dataset.value === v));
    }
    if (button.disabled) h.hide();
  }
  sync();
  return { button, pop, sync, hide: h.hide };
}
