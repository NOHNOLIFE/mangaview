// 全局鼠标拖动滚动、惯性滑行与横向定位手势分发（document 级事件委托）。
import { SLOP, START, END, velocity, glide, stack, resample, steady } from '../core/fling.ts';
import type { PointerSample, SteadyState } from '../core/fling.ts';
import { direction } from '../core/scrub.ts';

export interface SidewaysSession {
  el: Element;
  fixed?: boolean;
  move(dx: number, dy: number): void;
  end(): void;
  cancel(): void;
}
export interface SidewaysHandler {
  grab(e: PointerEvent): SidewaysSession | null;
}

interface AxisCarry {
  x: number;
  y: number;
}
interface SavedMenu {
  target: EventTarget | null;
  init: MouseEventInit;
}
interface Gesture {
  id: number;
  x: Element | null;
  y: Element | null;
  side: SidewaysSession | null;
  mask: 1 | 2;
  menu: SavedMenu | null;
  target: EventTarget | null;
  btn: HTMLButtonElement | null;
  mode: 'seek' | 'scroll' | 'idle' | null;
  cancelled: boolean;
  x0: number;
  y0: number;
  ax: number;
  ay: number;
  sx: SteadyState;
  sy: SteadyState;
  moved: boolean;
  held: Element | null;
  carry: AxisCarry;
  frame: number;
  samples: PointerSample[];
}
interface Flight {
  x: Element | null;
  y: Element | null;
  vx: number;
  vy: number;
  t: number;
  carry: AxisCarry;
  frame: number;
  pend: AxisCarry;
}
interface CaughtFlight {
  x: Element | null;
  y: Element | null;
  vx: number;
  vy: number;
  t: number;
}

const CHAIN = 500;

const BLOCK = [
  'input',
  'textarea',
  'select',
  'option',
  '[contenteditable]:not([contenteditable="false"])',
  'a[href]',
  '[role="slider"]',
  '[role="scrollbar"]',
  '[role="separator"]',
  '[role="textbox"]',
  '[role="spinbutton"]',
  'progress',
  'meter',
  '[data-nodrag]',
].join(',');
const SCROLLS = /^(auto|scroll|overlay)$/;
let gesture: Gesture | null = null,
  flight: Flight | null = null,
  caught: CaughtFlight | null = null; // 被按住停下的滑行，供紧接着同方向再甩叠加速度
const sides: SidewaysHandler[] = [];
export function sideways(handler: SidewaysHandler): void {
  sides.push(handler);
}

export function stop(): void {
  if (!flight) return;
  cancelAnimationFrame(flight.frame);
  flight = null;
}
const isMoving = (): boolean => !!flight && Math.hypot(flight.vx, flight.vy) >= START;
// dragging 含惯性滑行（调用方据此推迟重排）；pressing 仅指按住拖动中
export const dragging = (): boolean => !!flight || !!gesture?.moved;
export const pressing = (): boolean => !!gesture?.moved;
// 拖动期间不给文档加类（那会让整份文档重算样式，书架这样的大列表每次按下、松手各卡一帧）：
// 不选中文字靠拦下 selectstart；按下的按钮不保持按压缩放，只给那一个按钮加 .dragged（style.css）。
const unpress = (g: Gesture): void => {
  g.btn?.classList.remove('dragged');
  g.btn = null;
};

const css = (el: Element): CSSStyleDeclaration => getComputedStyle(el);
function scrollers(el: Element | null): { x: Element | null; y: Element | null } {
  let x: Element | null = null,
    y: Element | null = null;
  for (; el && el !== document.documentElement && !(x && y); el = el.parentElement) {
    const s = css(el);
    if (!y && SCROLLS.test(s.overflowY) && el.scrollHeight - el.clientHeight > 1) y = el;
    if (!x && SCROLLS.test(s.overflowX) && el.scrollWidth - el.clientWidth > 1) x = el;
  }
  return { x, y };
}
function onScrollbar(el: Element, x: number, y: number): boolean {
  const s = css(el);
  if (!SCROLLS.test(s.overflowX) && !SCROLLS.test(s.overflowY)) return false;
  const r = el.getBoundingClientRect(),
    left = r.left + el.clientLeft,
    top = r.top + el.clientTop;
  return x < left || y < top || x >= left + el.clientWidth || y >= top + el.clientHeight;
}
function selectable(el: Element | null): boolean {
  for (; el; el = el.parentElement) {
    const s = css(el),
      u = s.userSelect || s.webkitUserSelect;
    if (u && u !== 'auto') return u !== 'none';
  }
  return true;
}
// 仅当指针落在实际文本字形矩形内才视为点中文字，空白处仍可拖动
function onText(el: Element, x: number, y: number): boolean {
  const texts = [...el.childNodes].filter((n): n is Text => n.nodeType === 3 && (n as Text).data.trim().length > 0);
  if (!texts.length || !selectable(el)) return false;
  const range = document.createRange();
  return texts.some((n) => {
    range.selectNodeContents(n);
    return [...range.getClientRects()].some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom);
  });
}
function start(e: PointerEvent): { x: Element | null; y: Element | null } | null {
  const t = e.target;
  if (!(t instanceof Element) || t.closest(BLOCK)) return null;
  const { x, y } = scrollers(t);
  if (!x && !y) return null;
  const outer = (x && y ? (x.contains(y) ? x : y) : x || y)!;
  for (let el: Element | null = t; el && el !== outer.parentElement; el = el.parentElement) {
    if ((el instanceof HTMLElement && el.draggable) || /resize$/.test(css(el).cursor)) return null;
  }
  if (onScrollbar(t, e.clientX, e.clientY) || onText(t, e.clientX, e.clientY)) return null;
  return { x, y };
}
// 累计不足 1px 的亚像素余数，避免慢拖丢失位移
function scroll(
  el: Element | null,
  prop: 'scrollLeft' | 'scrollTop',
  d: number,
  carry: AxisCarry,
  key: keyof AxisCarry,
): number {
  if (!el) return 0;
  const want = d + carry[key],
    before = el[prop];
  el[prop] = before + want;
  const got = el[prop] - before;
  carry[key] = Math.abs(want - got) < 1 ? want - got : 0;
  return got;
}
// 拖动之后的这次 click（右键横向拖动之后的 contextmenu）不再派发（拖动、按下只为停住惯性）。
// ms：等它多久（click 与松手在同一个任务里；contextmenu 在松手的输入事件之后，多等一会儿，下次按下时作废）。
function swallowClick(type: 'click' | 'contextmenu' = 'click', ms = 0): void {
  const kill = (e: Event): void => {
      e.stopImmediatePropagation();
      e.preventDefault();
      off();
    },
    off = (): void => {
      clearTimeout(timer);
      window.removeEventListener(type, kill, true);
      window.removeEventListener('pointerdown', off, true);
    },
    timer = setTimeout(off, ms);
  addEventListener(type, kill, true);
  if (ms) addEventListener('pointerdown', off, true);
}
function fling(g: Gesture, now: number): boolean {
  stop();
  const v = velocity(g.samples, now),
    prev = caught && now - caught.t <= CHAIN ? caught : null,
    f: Flight = {
      x: g.x,
      y: g.y,
      vx: g.x ? stack(prev?.x === g.x ? prev.vx : 0, -v.x) : 0,
      vy: g.y ? stack(prev?.y === g.y ? prev.vy : 0, -v.y) : 0,
      t: now,
      carry: { x: 0, y: 0 },
      frame: 0,
      pend: { x: 0, y: 0 },
    };
  caught = null;
  if (Math.hypot(f.vx, f.vy) < START) return false;
  // 拖动还没写入的位移（重采样、防抖落后于最后位置的部分）交给惯性补上，每帧只写一次。
  if (g.frame) {
    cancelAnimationFrame(g.frame);
    g.frame = 0;
    const last = g.samples.at(-1)!;
    f.pend = { x: g.ax - last.x, y: g.ay - last.y };
    g.ax = last.x;
    g.ay = last.y;
  }
  const live = (el: Element | null): el is Element => !!el && el.isConnected && el.clientHeight > 0;
  const tick = (time: number): void => {
    if (flight !== f) return;
    const dt = Math.max(0, time - f.t);
    f.t = time;
    for (const [axis, prop, key] of [
      ['x', 'scrollLeft', 'vx'],
      ['y', 'scrollTop', 'vy'],
    ] as const) {
      // 拖动留下的没写入的位移：每帧补上剩下的四成，不到一像素时补完。
      const owed = f.pend[axis],
        pend = Math.abs(owed) < 1 ? owed : owed * 0.4;
      f.pend[axis] = owed - pend;
      if (!f[key]) {
        if (pend) scroll(f[axis], prop, pend, f.carry, axis);
        continue;
      }
      if (!live(f[axis])) {
        f[key] = 0;
        continue;
      }
      const step = glide(f[key], dt),
        got = scroll(f[axis], prop, step.d + pend, f.carry, axis) - pend;
      // 到了边缘（这一帧该走一像素以上却没动）就停下这个方向。
      f[key] = Math.abs(step.d) >= 1 && !got ? 0 : step.v;
      if (Math.abs(f[key]) < END) f[key] = 0;
    }
    if (!f.vx && !f.vy && !f.pend.x && !f.pend.y) flight = null;
    else f.frame = requestAnimationFrame(tick);
  };
  flight = f;
  f.frame = requestAnimationFrame(tick);
  return true;
}
// commit：横向定位松手时是否定位（指针取消、丢了捕获时不定位）。
function end(e: PointerEvent, glideOn: boolean, commit = glideOn): void {
  const g = gesture;
  if (!g) return;
  gesture = null;
  if (!g.moved || !glideOn) caught = null; // 按住后没有再甩（点按、移出窗口松开）：不再叠加
  // 右键手势里扣下的 contextmenu（按下时就触发的系统）：不是横向定位就在原处补发。
  const replay = (): void => {
    if (g.menu?.target) g.menu.target.dispatchEvent(new window.MouseEvent('contextmenu', g.menu.init));
  };
  if (!g.moved) return void replay();
  unpress(g);
  if (g.held?.hasPointerCapture(g.id)) g.held.releasePointerCapture(g.id);
  if (g.mask === 2) {
    if (g.mode === 'seek') {
      swallowClick('contextmenu', 400);
      if (!g.cancelled && g.side) commit ? g.side.end() : g.side.cancel();
    } else replay();
    return;
  }
  swallowClick();
  if (g.mode === 'seek') {
    if (!g.cancelled && g.side) commit ? g.side.end() : g.side.cancel();
    return;
  }
  if (glideOn && (!g.side || g.mode === 'scroll')) fling(g, e.timeStamp);
}

export function tap(el: HTMLElement, fn: (e: MouseEvent, down: PointerEvent) => void): () => void {
  let down: PointerEvent | null = null;
  // 每次按下先清掉上一次（拖动后的 click 被拦下，记录会留着）；按下被上层拦下时就不会误用旧记录。
  const reset = (): void => {
    down = null;
  };
  const press = (e: PointerEvent): void => {
    down =
      e.button === 0 &&
      !(e.target instanceof Element && e.target.closest('[data-nodrag]')) &&
      !(e.target === el && onScrollbar(el, e.clientX, e.clientY))
        ? e
        : null;
  };
  const click = (e: MouseEvent): void => {
    const d = down;
    down = null;
    if (d) fn(e, d);
  };
  addEventListener('pointerdown', reset, true);
  el.addEventListener('pointerdown', press);
  el.addEventListener('click', click);
  return () => {
    window.removeEventListener('pointerdown', reset, true);
    el.removeEventListener('pointerdown', press);
    el.removeEventListener('click', click);
  };
}

export function install(): void {
  // 任何按下、滚轮、按键都先停住惯性（按下时记下剩下的速度，供同方向再甩叠加）；滑行较快时按在滑行的列表里，这一下不触发点击。
  addEventListener(
    'pointerdown',
    (e) => {
      if (!flight) return;
      caught = { x: flight.x, y: flight.y, vx: flight.vx, vy: flight.vy, t: e.timeStamp };
      const box = [flight.x, flight.y].filter((el): el is Element => el !== null),
        target = e.target;
      if (isMoving() && target instanceof Node && box.some((el) => el.contains(target)))
        addEventListener('pointerup', () => swallowClick(), { capture: true, once: true });
      stop();
    },
    true,
  );
  for (const type of ['wheel', 'keydown'] as const) addEventListener(type, stop, { capture: true, passive: true });
  // 右键手势进行中的 contextmenu（macOS、Linux 在按下时触发）：先扣下，松手时再定（见 end）。Windows 上它在松开之后才来，不经这里。
  addEventListener(
    'contextmenu',
    (e) => {
      const g = gesture;
      if (g?.mask !== 2) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const { clientX, clientY, screenX, screenY, shiftKey, ctrlKey, altKey, metaKey } = e;
      g.menu = {
        target: e.target,
        init: {
          bubbles: true,
          cancelable: true,
          composed: true,
          button: 2,
          clientX,
          clientY,
          screenX,
          screenY,
          shiftKey,
          ctrlKey,
          altKey,
          metaKey,
        },
      };
    },
    true,
  );
  // 横向定位中按 Esc：取消这次定位（本次手势余下的移动都不再生效，松手也不触发点击）。
  addEventListener(
    'keydown',
    (e) => {
      const g = gesture;
      if (e.key !== 'Escape' || g?.mode !== 'seek' || g.cancelled || !g.side) return;
      g.cancelled = true;
      g.side.cancel();
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
  document.addEventListener('pointerdown', (e) => {
    const right = e.button === 2;
    if (gesture || e.pointerType !== 'mouse' || (e.button !== 0 && !right) || !e.isPrimary || e.defaultPrevented)
      return;
    // 右键：只给横向定位的接手者，不滚动。
    const s = right ? null : start(e);
    let side: SidewaysSession | null = null;
    if (!(e.target instanceof Element) || !e.target.closest(BLOCK))
      for (const h of sides) if ((side = h.grab(e))) break;
    if (!s && !side) return;
    gesture = {
      id: e.pointerId,
      x: s?.x ?? null,
      y: s?.y ?? null,
      side,
      mask: right ? 2 : 1, // e.buttons 位掩码：左键 1、右键 2
      menu: null,
      target: e.target,
      btn: null,
      mode: null,
      cancelled: false,
      x0: e.clientX,
      y0: e.clientY,
      ax: e.clientX, // 已写入滚动位置的坐标
      ay: e.clientY,
      sx: steady(null, e.clientX, e.timeStamp),
      sy: steady(null, e.clientY, e.timeStamp),
      moved: false,
      held: null,
      carry: { x: 0, y: 0 },
      frame: 0,
      samples: [{ t: e.timeStamp, x: e.clientX, y: e.clientY }],
    };
  });
  // 跟随指针滚动：记下轨迹（浏览器把一帧里的多次移动合并成一个事件，逐个取出），下一帧按重采样的位置一次写入；轨迹也供松手时估算速度。
  const follow = (g: Gesture, e: PointerEvent): void => {
    const raw = e.getCoalescedEvents?.() ?? [];
    for (const c of raw.length ? raw : [e]) {
      const last = g.samples.at(-1)!,
        s: PointerSample = { t: c.timeStamp, x: c.clientX, y: c.clientY };
      if (s.t > last.t) g.samples.push(s);
      else if (s.t === last.t) g.samples[g.samples.length - 1] = s;
    }
    if (g.samples.length > 512) g.samples.splice(0, 256);
    if (!g.frame) g.frame = requestAnimationFrame((time) => step(g, time));
  };
  const step = (g: Gesture, time: number): void => {
    g.frame = 0;
    const p = resample(g.samples, time),
      last = g.samples.at(-1)!;
    g.sx = steady(g.sx, p.x, time);
    g.sy = steady(g.sy, p.y, time);
    // 指针停下、滤波后的位置离最后的位置不到半个像素：正好落在它上面，这次拖动的总位移与指针一致。
    const done = p.x === last.x && p.y === last.y && Math.abs(g.sx.v - last.x) < 0.5 && Math.abs(g.sy.v - last.y) < 0.5;
    const x = done ? last.x : g.sx.v,
      y = done ? last.y : g.sy.v;
    scroll(g.x, 'scrollLeft', g.ax - x, g.carry, 'x');
    scroll(g.y, 'scrollTop', g.ay - y, g.carry, 'y');
    g.ax = x;
    g.ay = y;
    // 还落后于最后的位置（指针停下、松手后不带惯性）：下一帧接着追上
    if (!done) g.frame = requestAnimationFrame((t) => step(g, t));
  };
  const scroller = (g: Gesture): Element | null => (g.x && g.y ? (g.x.contains(g.y) ? g.y : g.x) : g.x || g.y);
  const move = (e: PointerEvent): void => {
    const g = gesture;
    if (!g || e.pointerId !== g.id) return;
    // 在窗口外松开、没收到 pointerup：按松开处理，不滑行（横向定位照常定位）。
    if (!(e.buttons & g.mask)) return end(e, false, true);
    const dx = e.clientX - g.x0,
      dy = e.clientY - g.y0;
    if (!g.moved) {
      if (Math.abs(dx) <= SLOP && Math.abs(dy) <= SLOP) return;
      g.moved = true;
      // 指针捕获到滚动容器上（有接手者时先捕获到它的元素，判定为滚动后再移到滚动容器）：移出容器、窗口也继续拖；
      // 拖动期间不选中文字（下面的 selectstart），按下的按钮不保持按压缩放（.dragged）。
      g.held = g.side ? g.side.el : scroller(g);
      g.held?.setPointerCapture(g.id);
      g.btn = g.target instanceof Element ? g.target.closest('button') : null;
      g.btn?.classList.add('dragged');
      window.getSelection()?.removeAllRanges();
    }
    if (g.side && !g.mode) {
      const dir = direction(dx, dy);
      if (!dir) return; // 还没判定：不滚动
      g.mode = dir === 'seek' ? 'seek' : g.side.fixed || g.mask === 2 ? 'idle' : 'scroll';
      if (g.mode === 'scroll') {
        const el = scroller(g);
        if (!el) {
          // 没有可滚动的容器：与没有接手者时一样，这次按下不是拖动。
          unpress(g);
          if (g.held?.hasPointerCapture(g.id)) g.held.releasePointerCapture(g.id);
          gesture = null;
          return;
        }
        g.held = el;
        el.setPointerCapture(g.id);
      }
    }
    if (g.mode === 'seek') {
      if (!g.cancelled) g.side?.move(dx, dy);
      return;
    }
    if (g.mode === 'idle') return;
    follow(g, e);
  };
  addEventListener('pointermove', move, true);
  // 这次按下可能成为拖动（按在可选文字上的不在此列，见 start）：不开始选中文字。
  addEventListener(
    'selectstart',
    (e) => {
      if (gesture) e.preventDefault();
    },
    true,
  );
  addEventListener(
    'pointerup',
    (e) => {
      const g = gesture;
      if (!g || e.pointerId !== g.id) return;
      if (g.moved && (!g.side || g.mode === 'scroll')) follow(g, e);
      end(e, true);
    },
    true,
  );
  addEventListener(
    'pointercancel',
    (e) => {
      if (gesture && e.pointerId === gesture.id) end(e, false);
    },
    true,
  );
  // 滚动容器被移除、隐藏等原因丢了捕获：结束拖动，不滑行。
  document.addEventListener(
    'lostpointercapture',
    (e) => {
      if (gesture?.moved && e.pointerId === gesture.id && e.target === gesture.held) end(e, false);
    },
    true,
  );
}
