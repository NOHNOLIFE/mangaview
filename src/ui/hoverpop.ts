// 悬停与聚焦触发的 top-layer 浮层管理（全局单例 Esc 监听，仅在打开期间登记）。
type PopTrigger = HTMLElement & { disabled?: boolean };
interface OpenPop {
  readonly btn: HTMLElement | null;
  readonly pop: HTMLElement;
  hide(refocus?: boolean): void;
  check(): void;
}
export interface HoverPopHandle {
  show(): void;
  hide(): void;
  open(): boolean;
}
export interface SharedPopOptions<T extends HTMLElement = HTMLElement> {
  fill?: (btn: T) => void;
  after?: (btn: T) => void;
  hold?: () => boolean;
}
export interface SharedPopHandle<T extends HTMLElement = HTMLElement> {
  attach(btn: T): void;
  show(btn?: T | null): void;
  hide(refocus?: boolean): void;
  check(): void;
  open(): boolean;
  owner(): T | null;
}

const CLOSE = 220;
const open: OpenPop[] = []; // 仅在打开期间登记（外层在前），收起后移除以允许宿主随虚拟列表回收
let escOn = false;
function listenEsc(): void {
  if (escOn) return;
  escOn = true;
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    for (const o of [...open].reverse()) o.hide();
  });
}

const closestButton = (t: EventTarget | null): HTMLButtonElement | null =>
  t instanceof Element ? t.closest('button') : null;

// 须在 showPopover() 后调用（此时浮层尺寸可读）；上方空间不足时改放下方 (.below)
export function placeAbove(btn: HTMLElement, pop: HTMLElement): void {
  const { innerWidth, innerHeight } = window,
    r = btn.getBoundingClientRect(),
    w = pop.offsetWidth,
    h = pop.offsetHeight,
    below = r.top - h - 8 < 4 && r.bottom + 8 + h <= innerHeight - 4;
  pop.classList.toggle('below', below);
  pop.style.left = Math.round(Math.max(4, Math.min(innerWidth - w - 4, r.left + r.width / 2 - w / 2))) + 'px';
  pop.style.top = Math.round(below ? r.bottom + 8 : Math.max(4, r.top - h - 8)) + 'px';
}

function popCore<T extends HTMLElement = HTMLElement>(
  pop: HTMLElement,
  { fill, after, hold }: SharedPopOptions<T> = {},
) {
  pop.popover = 'manual';
  pop.classList.add('hover-pop');
  let timer = 0,
    muted: T | null = null; // hide(true) 还焦点的那个按钮：这次聚焦不弹出
  const isOpen = (): boolean => pop.matches(':popover-open'),
    active = (): Element | null => document.activeElement;
  const me: { btn: T | null; pop: HTMLElement; hide: (refocus?: boolean) => void; check: () => void } = {
    btn: null,
    pop,
    hide,
    check,
  };
  const inner = (): OpenPop[] => open.filter((o) => o !== me && pop.contains(o.btn));
  const hovered = (o: OpenPop): boolean => !!o.btn?.matches(':hover') || o.pop.matches(':hover');
  const within = (): boolean => {
    const a = active();
    return (!!me.btn && !!a && me.btn.contains(a) && a.matches(':focus-visible')) || pop.contains(a);
  };
  const busy = (): boolean =>
    hovered(me) || within() || !!hold?.() || inner().some((o) => hovered(o) || o.pop.contains(active()));
  function show(btn: T | null = me.btn): void {
    clearTimeout(timer);
    if (!btn || (btn as PopTrigger).disabled || !btn.isConnected) return;
    if (isOpen()) {
      if (btn === me.btn) return;
      hide();
    }
    me.btn = btn;
    for (const o of [...open].reverse()) if (!o.pop.contains(btn)) o.hide();
    open.push(me);
    fill?.(btn);
    pop.showPopover();
    placeAbove(btn, pop);
    after?.(btn);
  }
  function hide(refocus = false): void {
    clearTimeout(timer);
    for (const o of inner().reverse()) o.hide();
    const i = open.indexOf(me);
    if (i >= 0) open.splice(i, 1);
    if (isOpen()) pop.hidePopover();
    const btn = me.btn;
    if (refocus && btn?.isConnected) {
      muted = btn;
      btn.focus({ preventScroll: true });
      muted = null;
    }
  }
  // 里层收起后：外层按指针与焦点的位置决定是否也收起。
  function check(): void {
    if (isOpen() && !busy()) hide();
  }
  function leaveSoon(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (busy()) return;
      const outer = open.filter((o) => o !== me && o.pop.contains(me.btn));
      hide();
      for (const o of outer.reverse()) o.check();
    }, CLOSE);
  }
  // 指针离开当前按钮或浮层时稍等收起；别的（共用浮层的）按钮的离开不算。
  const leave =
    (el: HTMLElement) =>
    (e: PointerEvent): void => {
      if (e.pointerType === 'mouse' && (el === pop || el === me.btn)) leaveSoon();
    };
  const blur = (el: HTMLElement) => (): void =>
    queueMicrotask(() => (el === pop || el === me.btn) && !within() && leaveSoon());
  function bind(btn: T): void {
    btn.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') show(btn);
    });
    btn.addEventListener('pointerleave', leave(btn));
    btn.addEventListener('focusout', blur(btn));
    btn.addEventListener('focusin', (e) => {
      if (muted !== btn && e.target instanceof Element && e.target.matches(':focus-visible')) show(btn);
    });
  }
  pop.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'mouse') clearTimeout(timer);
  });
  pop.addEventListener('pointerleave', leave(pop));
  pop.addEventListener('focusout', blur(pop));
  pop.addEventListener('focusin', () => clearTimeout(timer));
  // 浏览器自己收起（如另一个 popover 打开）时同步记录；不经 show 打开的（按钮的 popovertarget）也登记，Esc 能收起它。
  pop.addEventListener('toggle', (e) => {
    if (e.newState === 'closed' && open.includes(me)) hide();
    else if (e.newState === 'open' && !open.includes(me) && me.btn) {
      open.push(me);
    }
  });
  listenEsc();
  return { me, show, hide, bind, open: isOpen };
}

export function hoverPop(btn: HTMLElement, pop: HTMLElement, onShow?: () => void): HoverPopHandle {
  const c = popCore(pop, { after: onShow && (() => onShow()) });
  c.me.btn = btn;
  c.bind(btn);
  return { show: () => c.show(btn), hide: () => c.hide(), open: c.open };
}

export function morePop(btn: HTMLButtonElement, pop: HTMLElement): HoverPopHandle {
  btn.popoverTargetElement = pop; // 浮层与按钮的关联（读屏、键盘）；点击只弹出、不收起
  btn.popoverTargetAction = 'show';
  btn.setAttribute('aria-haspopup', 'true');
  btn.setAttribute('aria-expanded', 'false');
  pop.addEventListener('toggle', (e) => btn.setAttribute('aria-expanded', String(e.newState === 'open')));
  const h = hoverPop(btn, pop);
  btn.addEventListener('click', () => h.show());
  pop.addEventListener('click', (e) => {
    const hit = closestButton(e.target);
    if (hit?.parentElement === pop && !hit.matches('.keep-pop')) h.hide();
  });
  return h;
}

export function sharedPop<T extends HTMLElement = HTMLElement>(
  pop: HTMLElement,
  opts?: SharedPopOptions<T>,
): SharedPopHandle<T> {
  const c = popCore<T>(pop, opts);
  pop.addEventListener('click', (e) => {
    const hit = closestButton(e.target);
    if (hit?.parentElement === pop && !hit.matches('.keep-pop')) c.hide();
  });
  return {
    attach(btn) {
      btn.setAttribute('aria-haspopup', 'true');
      btn.setAttribute('aria-expanded', String(c.open() && c.me.btn === btn));
      c.bind(btn);
      btn.addEventListener('click', () => c.show(btn));
    },
    show: (btn) => c.show(btn),
    hide: (refocus) => c.hide(refocus),
    check: c.me.check,
    open: c.open,
    owner: () => (c.open() ? c.me.btn : null),
  };
}
export function menuKeys(menu: HTMLElement, selector: string): void {
  menu.addEventListener('keydown', (e) => {
    const items = [...menu.querySelectorAll<HTMLElement>(selector)],
      i = items.indexOf(document.activeElement as HTMLElement),
      n = items.length;
    if (!n) return;
    const j = (
      { ArrowDown: (i + 1) % n, ArrowUp: (i - 1 + n) % n, Home: 0, End: n - 1 } as Record<string, number | undefined>
    )[e.key];
    if (j == null) return;
    e.preventDefault();
    e.stopPropagation();
    items[j].focus();
  });
}
