// 悬停 / 聚焦弹出的浮层：总控栏的速率、音量小面板与「⋯」，轮换按钮（ui/cycle.ts）的选项，文件栏与音频卡片的「⋯」，
// 播放器与全屏界面的「筛选」、书架卡片的「⋯」共用。
// - 指针悬停或键盘聚焦按钮时在按钮正上方弹出（水平居中、夹在窗口内，placeAbove；上方放不下时（如窗口顶部标题行里的按钮）改在正下方，
//   浮层带 .below），移开（或焦点离开）后稍等收起。
// - 同一时间只显示一组：弹出一个时收起其他的；嵌套的除外（「⋯」里的速率按钮弹出自己的小面板时「⋯」保持打开，
//   指针停在里层面板上外层不收起，里层收起后外层再按指针位置决定是否收起）。Esc 全部收起。
// - 浮层用 popover="manual"（top layer，显示在 <dialog> 之上，不靠 z-index）；与按钮之间的空隙由浮层朝按钮一侧的透明延伸区
//   （style.css .hover-pop::after）补上，指针经过时不会收起。
// 接口：hoverPop(按钮, 浮层, onShow?) → {show, hide, open}（onShow 在弹出后调用，重画内容）；
//   morePop(按钮, 浮层) → 同上，另外点击按钮也弹出（不收起：悬停已弹出时点击不会把它关掉），点了浮层里的按钮即收起
//   （带 .keep-pop 的除外，如速率按钮：它的小面板接着用）；按钮带 aria-haspopup / aria-expanded。
//   sharedPop(浮层, {fill?, after?}) → {attach(按钮), show(按钮), hide(refocus?), open, owner}：一个浮层由许多按钮共用（书架卡片的「⋯」：
//   卡片随虚拟列表增删，浮层只有一个）；浮层上的监听只挂一次，按钮的监听挂在按钮自己身上、随按钮回收。行为同 morePop（悬停、键盘聚焦、
//   点击即弹出，点击不收起）；换到另一个按钮时先收起再按新按钮弹出，fill(按钮) 在弹出前按按钮重画内容（尺寸随之确定再定位），after(按钮) 在弹出后调用。
//   hide(true) 收起并把焦点还给按钮，这次聚焦不再弹出（Esc、选了浮层里的项之后）。
//   opts.hold()：返回真时浮层不收起（浮层里有不在它的 DOM 里的嵌套弹层开着，如字幕菜单；它收起后调用返回的 check() 让浮层按指针与焦点的位置决定是否收起）。
//   按钮也可以是容器（如文件行的时间：聚焦它里面的按钮等同聚焦它）。
// Esc 的监听只挂一个（模块级，不随实例增加），收起全部打开着的浮层；
// 实例只在打开期间登记在 open 里，收起后不再被任何长期存在的对象引用（随卡片等宿主一起回收）。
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

const CLOSE = 220; // 指针离开后多久收起（毫秒）
const open: OpenPop[] = []; // 打开着的浮层（外层在前）：{btn, pop, hide, check}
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

// 定位：按钮正上方 8px，水平居中，夹在窗口内（浮层已显示，尺寸可读）；上方放不下而下方放得下时改在正下方 8px（.below）。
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

// 浮层的状态与收起规则；me.btn 是当前的按钮（共用浮层时随弹出换）。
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
  // 里层：按钮在这个浮层里的、打开着的浮层。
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
// 菜单的键盘导航：↑ ↓ 循环切换、Home / End 到首 / 尾；项由 selector 选出（如 '[role=menuitem]'）。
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
