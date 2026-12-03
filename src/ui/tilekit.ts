// 图片化列表（格子）的 DOM 小件：规格在 core/tilespec.ts，样式在 ui/tilekit.css，规则正文在 {HiBako_H}/pwa/docs/guide/ui/tile-ui.md。
// 各列表（书架、书签格、全屏缩略图、缩略图栏、折叠块、保险区封面）自己管构造与虚拟化，只调用这里的小件，不另做一套。
// 本文件不含业务、不碰 ctx；不在加载时碰 DOM（被核心测试直接加载的 media/art.ts 会 import 它）。
// 用法（一个格子）：
//   const tile = tileRoot(el, { kind: 'page', av: 'video', profile: 'lite' });   // 加 .tile 与 data-*，返回 el
//   slot(tile, 'bk').append(img);                                                   // 画面
//   slot(tile, 'bl').append(chip('bookmark', '3', { tone: 'accent', fill: true })); // 角标；'br' 同理（先放虚拟书图标，再放类型胶囊）
//   nameBar(tile, nameOf({...}, tier) 的结果);                                       // 名称条（core/tilespec.ts 的 nameOf 决定写什么、常显还是悬停）
//   setPicked(tile, true) / setCur(tile, true, { flash }) / setBad(tile, true) / setLoad(tile, true);
// 用法（一个列表）：
//   setTier(列表根, 格子宽度)                       // 在本来就要重算列宽的地方调用，档位变了才写 data-tier；返回当前档
//   const hot = hotTracker(列表根, { tile: '.cell' }) // 每个列表一份委托监听：pointerover / pointerleave / focusin / focusout + 滚动容器的 scroll
// 公开：tileRoot、slot、chip、nameBar、tickCheck、warnMark、tileButton、progressBar / setProgress、hotTracker、setHot、setCur、setPicked、setBad、setLoad、setTier、countNodes。
// 约定与不做的事：
// - 环层 / 罩层是按需生成的伪元素（tilekit.css）：格子第一次进入 hot / cur / pick 时由 armLayer 加 .t-rg / .t-tn，之后常驻（保证退出的淡出能播完）；
//   从没进入过状态的格子没有伪元素，创建成本小得多（书库 5000 本滚动时样式计算的大头）。直接给格子加 .is-hot 等类也看得到环（只是没有淡入），列表仍应走本文件的函数；
// - 状态变化只改一两个格子的类，不遍历格子；悬停经列表根上的事件委托，不给每格挂监听，不用 pointermove，不读布局（只有滚动停下后核对一次时读一次指针所在元素）；
// - 滚动 / 惯性中不更新悬停、不播一次性提示，停下后（静止 SETTLE_MS）按最后的指针位置核对一次；
// - 不在 html / body 上加减类，只给具体的格子或列表根；
// - 槽位里「悬停才出现」的（.t-tr 按钮层、data-when="hot" 的名称条）必须是格子根的直接子元素（样式用子代选择器）；
// - 回收复用的格子换内容前，先清掉它的状态类（is-hot / is-cur / is-picked / is-bad / is-load），免得旧环淡出叠在新内容上；
// - 不替列表决定「什么是当前、什么被选中」，也不管它的虚拟化与图片读取。
import { STATE, ACTIONS_MAX, tierOf } from '../core/tilespec.ts';
import type { ActiveShowMode, Tier, TileKind } from '../core/tilespec.ts';
import { splitTail } from '../core/model.ts';
import type { PageKind } from '../types/model.ts';

export type TileProfile = 'lite' | 'full';
export interface TileRootOptions {
  kind?: TileKind;
  av?: PageKind;
  profile?: TileProfile;
}
export type SlotContainerName = 'bk' | 'tr' | 'bl' | 'br' | 'el';
export type SlotName = SlotContainerName | 'tl';
export type ChipTone = 'accent' | 'warn' | 'virt';
export interface ChipOptions {
  tone?: ChipTone;
  fill?: boolean;
  keep?: 'icon' | 'text';
  min?: 'm' | 'l';
}
export interface TileButtonOptions {
  danger?: boolean;
}
export interface NameBarSpec {
  main?: string | Node | null;
  mid?: boolean;
  icon?: string | null;
  sub?: string | null;
  tone?: string | null;
  when?: ActiveShowMode;
  min?: 'm' | 'l' | '';
}
export interface SetCurOptions {
  flash?: boolean;
  aria?: string;
}
export interface SetBadOptions {
  mark?: boolean;
  label?: string;
}
export interface HotTrackerOptions {
  tile: string;
  pin?: (tile: HTMLElement) => boolean;
  scroller?: Element;
  scrolling?: () => boolean;
  onHot?: (next: HTMLElement | null, prev: HTMLElement | null) => void;
}
export interface HotTrackerHandle {
  readonly hot: HTMLElement | null;
  set(next: HTMLElement | null): void;
  refresh(): void;
  destroy(): void;
}

type NameBarElement = HTMLElement & { mvKey?: string | null };
interface TrackerState {
  busy: boolean;
  later: Element | null;
}

const NS = 'http://www.w3.org/2000/svg';
// 与 ui/dom.ts 的 make / icon 同一种写法；自带一份是因为 dom.ts 加载时就读 document，核心测试里的模块（media/art.ts）不能 import 它。
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string | null,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (tag === 'button') (el as HTMLButtonElement).type = 'button';
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function svg(id: string): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg'),
    use = document.createElementNS(NS, 'use');
  s.setAttribute('class', 'i');
  s.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-' + id);
  s.append(use);
  return s;
}
const reduced = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- 格子根与槽位 ----
// tileRoot(el, {kind, av, profile}) → el：加 .tile，data-kind（book | page | mark | fold）、data-av（video | audio | image，可省）、
// data-profile（lite | full：节点预算，见 tilespec 的 BUDGET）。可重复调用。
export function tileRoot<T extends HTMLElement>(el: T, { kind, av, profile = 'full' }: TileRootOptions = {}): T {
  el.classList.add('tile');
  if (kind) el.dataset.kind = kind;
  if (av) el.dataset.av = av;
  el.dataset.profile = profile;
  return el;
}
const CONTAINERS: Record<SlotContainerName, 'div' | 'span'> = {
  bk: 'div',
  tr: 'span',
  bl: 'span',
  br: 'span',
  el: 'span',
};
// slot(host, 名称) → 槽位元素，没有就建出来（'bk'、'tr'、'bl'、'br'、'el' 是容器，按需创建；'tl' 即多选勾，见 tickCheck；
// 名称条与进度条另有 nameBar / progressBar）。host 通常是格子根；媒体占位（art.ts 的 mediaTile）把槽位建在自己里面。
export function slot(host: Element, name: SlotName): HTMLElement {
  if (name === 'tl') return host.querySelector<HTMLElement>(':scope > .t-tl') ?? host.appendChild(tickCheck());
  const tag = CONTAINERS[name];
  if (!tag) throw Error('slot: unknown slot ' + name);
  let el = host.querySelector<HTMLElement>(':scope > .t-' + name);
  if (!el) {
    el = h(tag, 't-' + name);
    if (name === 'bk') host.prepend(el);
    else host.append(el);
  }
  return el;
}
// chip(图标 id | null, 文字 | null, {tone, fill, keep, min}) → 角标（.t-chip，放进 'bl' / 'br'）。tone：'accent' | 'warn' | 'virt'（图标与文字的颜色）；
// fill：图标实心（书签数）；keep：s 档保留哪一样（有图标时默认留图标；'text' 留文字，如书签数只留数字）；min：'m' | 'l'，小档里不显示。
// 文字是角标里的文字节点（不多建一个元素）；只有图标时是方形的 .t-ico。
export function chip(
  iconId: string | null | undefined,
  text: string | number | null | undefined,
  { tone, fill = false, keep, min }: ChipOptions = {},
): HTMLSpanElement {
  const el = h('span', 't-chip'),
    hasText = text != null && text !== '';
  if (iconId) el.append(svg(iconId));
  if (hasText) el.append(document.createTextNode(String(text)));
  else if (iconId) el.classList.add('t-ico');
  if (tone) el.classList.add('t-tone-' + tone);
  if (fill) el.classList.add('t-fill');
  if (iconId && hasText) el.classList.add(keep === 'text' ? 't-k-text' : 't-k-icon');
  if (min) el.classList.add('t-min-' + min);
  return el;
}
// tickCheck() → 多选勾（.t-tl.t-tick，TL）。setPicked 在第一次选中时自动建，通常不必直接调用。
export function tickCheck(): HTMLSpanElement {
  const el = h('span', 't-tl t-tick');
  el.setAttribute('aria-hidden', 'true');
  return el;
}
// warnMark(label?) → 异常标记（.t-warn，TR 静态；hot 时让位给按钮层）。setBad 自动建。label 给提示文字。
export function warnMark(label?: string): HTMLSpanElement {
  const el = h('span', 't-warn');
  el.append(svg('alert'));
  if (label) el.title = label;
  return el;
}
// tileButton(图标 id, 提示, {danger}) → 悬停按钮（.t-btn）；放进 slot(tile, 'tr')，顺序固定、个数不超过 ACTIONS_MAX[档]。
export function tileButton(
  iconId: string,
  label: string,
  { danger = false }: TileButtonOptions = {},
): HTMLButtonElement {
  const el = h('button', 't-btn' + (danger ? ' t-danger' : ''));
  el.title = label;
  el.setAttribute('aria-label', label);
  el.append(svg(iconId));
  return el;
}
export { ACTIONS_MAX };
// progressBar(比例) → 阅读进度条（.t-pg，最底 3px，一个元素）；setProgress(条, 比例) 更新。读完 = 满条；没有进度时隐藏。
export function progressBar(ratio = 0): HTMLSpanElement {
  const el = h('span', 't-pg');
  el.setAttribute('aria-hidden', 'true');
  return setProgress(el, ratio);
}
export function setProgress<T extends HTMLElement>(el: T, ratio: number): T {
  const r = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  el.style.setProperty('--pg', String(r));
  el.hidden = r <= 0;
  return el;
}
// nameBar(host, spec) → 名称条元素 | null：spec 是 tilespec.nameOf 的结果 {main, mid, icon, sub, tone, when}（main 也可以是元素）；
// 传 null / 没有 main 时移除条。host 带 t-nm-on（常驻：角标上移到条上方）或 t-nm-hot（悬停 / 当前时才出现：出现时角标淡出让位）。
// spec.min 'm' | 'l'：这个条在小档里不显示（调用方不知道所在列表的档位时用，如折叠块的「已折叠」只在 l 档；知道档位的用 nameOf(info, 档位) 决定建不建）。
// 内容没变不重写。条是 host 的子元素；S 档由样式隐藏（列表在档位变化时重建格子，新建的按新档位决定要不要条）。
export function nameBar(host: Element, spec: NameBarSpec | null | undefined): HTMLElement | null {
  let el = host.querySelector<NameBarElement>(':scope > .t-nm');
  if (!spec || spec.main == null || spec.main === '') {
    el?.remove();
    host.classList.remove('t-nm-on', 't-nm-on-m', 't-nm-on-l', 't-nm-hot');
    return null;
  }
  const when = spec.when === 'hot' ? 'hot' : 'on',
    min = spec.min === 'm' || spec.min === 'l' ? spec.min : '',
    cls = 't-nm-on' + (min ? '-' + min : '');
  if (!el) host.append((el = h('span', 't-nm')));
  el.dataset.when = when;
  for (const c of ['t-nm-on', 't-nm-on-m', 't-nm-on-l']) host.classList.toggle(c, when === 'on' && c === cls);
  host.classList.toggle('t-nm-hot', when === 'hot');
  const main = spec.main,
    key = typeof main === 'string' ? [main, spec.mid, spec.icon, spec.sub, spec.tone, min].join('|') : null;
  if (key !== null && el.mvKey === key) return el;
  el.mvKey = key;
  const two = !!spec.sub;
  el.className =
    't-nm' + (two ? ' t-rows2' : '') + (spec.mid && !two ? ' mid-name' : '') + (min ? ' t-min-' + min : '');
  const nodes: (Node | string)[] = [];
  if (spec.icon) nodes.push(svg(spec.icon));
  if (typeof main !== 'string') nodes.push(main);
  else if (two) nodes.push(h('span', spec.mid ? 'mid-name' : '', main));
  else if (spec.mid) {
    // 与 ui/names.ts 的 midName 同一种结构（开头按宽度省略，结尾的序号 / 扩展名始终完整），条本身就是 .mid-name，少建一个元素。
    const [a, b] = splitTail(main);
    nodes.push(h('span', '', a), document.createTextNode(b));
  } else nodes.push(document.createTextNode(main));
  if (two) nodes.push(h('span', 't-nm-sub' + (spec.tone === 'warn' ? ' t-tone-warn' : ''), spec.sub));
  el.replaceChildren(...nodes);
  return el;
}

// ---- 状态：四个通道，只改这一格的类 ----
const has = (el: Element, cls: string): boolean => el.classList.contains(cls);
// 当前。flash：用户主动跳转到它时环的内光闪一次（520ms；被动跟随、挂载、滚动 / 惯性中、一次改很多格时都不要传）。aria：aria-current 的值。
// 减少动态效果下不闪；列表正在滚动时先记下，停下后在它仍是当前时闪一次。
export function setCur(tile: Element, on: boolean, { flash = false, aria = 'true' }: SetCurOptions = {}): void {
  on = !!on;
  if (has(tile, STATE.cur) !== on) {
    if (on) armLayer(tile, 't-rg');
    tile.classList.toggle(STATE.cur, on);
    if (on) tile.setAttribute('aria-current', aria);
    else tile.removeAttribute('aria-current');
  }
  if (on && flash) playFlash(tile);
}
// 启用状态层的伪元素（见 tilekit.css 的「按需生成」）：第一次启用时加类；格子已在文档里时刷新一次样式，让它以「透明」先存在一帧，随后加的状态类才有淡入。
function armLayer(tile: Element, cls: string): void {
  if (tile.classList.contains(cls)) return;
  tile.classList.add(cls);
  if (tile.isConnected) tile.getAnimations(); // 只为让浏览器先算一次样式（getAnimations 会刷新这一格的样式），读返回值无意义
}
// 悬停：加 / 去 is-hot（hotTracker 内部用；列表自己决定悬停格的——如全屏的选中项——也走这里，不要直接 classList.toggle('is-hot')）。
export function setHot(tile: Element, on: boolean): void {
  if (on) armLayer(tile, 't-rg');
  tile.classList.toggle(STATE.hot, !!on);
}
const states = new WeakMap<Element, TrackerState>(); // 列表根 → {busy, later}（hotTracker 登记）
function playFlash(tile: Element): void {
  if (reduced()) return;
  const root = tile.closest('.tile-list'),
    st = root && states.get(root);
  if (st?.busy) return void (st.later = tile);
  tile.animate?.([{ boxShadow: 'var(--t-cur-flash)' }], {
    duration: 520,
    easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    pseudoElement: '::after',
  });
}
// 多选：罩层与 TL 的勾（第一次选中时才建勾，之后常驻、由样式显隐）。
export function setPicked(tile: Element, on: boolean): void {
  on = !!on;
  if (on) slot(tile, 'tl');
  if (has(tile, STATE.picked) !== on) {
    if (on) armLayer(tile, 't-tn');
    tile.classList.toggle(STATE.picked, on);
  }
}
// 异常：画面灰化 + TR 异常标记（mark = false 不建标记；label 为提示文字）。
export function setBad(tile: Element, on: boolean, { mark = true, label }: SetBadOptions = {}): void {
  on = !!on;
  if (has(tile, STATE.bad) !== on) tile.classList.toggle(STATE.bad, on);
  const m = tile.querySelector(':scope > .t-warn');
  if (on && mark && !m) tile.append(warnMark(label));
  else if (m && (!on || !mark)) m.remove();
}
// 加载中：灰底 + 扫光（.t-bk 里还没有图时的占位；不再用 :empty 判断）。
export function setLoad(tile: Element, on: boolean): void {
  on = !!on;
  if (has(tile, STATE.load) !== on) tile.classList.toggle(STATE.load, on);
}

// ---- 档位 ----
// setTier(列表根, 格子宽度) → 当前档：在列表本来就要重算列宽的地方调用（书架重排、栏宽拖动、窗口缩放）；带迟滞，档位变了才写 data-tier。
// 格子宽度来自列宽的计算，不读 DOM 尺寸，不用 ResizeObserver，不用容器查询。
export function setTier(root: HTMLElement, width: number): Tier {
  const prev = root.dataset.tier,
    next = tierOf(width, prev);
  if (next !== prev) root.dataset.tier = next;
  return next;
}

// ---- 悬停 ----
export const SETTLE_MS = 140;
// hotTracker(列表根, {tile, pin, scroller, scrolling, onHot}) → {hot, set(格 | null), refresh(), destroy()}
//   tile：格子的选择器（用 closest 找）；pin(格)：返回真时这一格保持 hot（菜单打开、改名中）；
//   scroller：发 scroll 事件的滚动容器（默认列表根）；scrolling()：列表自己的「正在滚动 / 惯性」判断（可选，自写滚动用）；
//   onHot(新, 旧)：hot 变化时（建悬停层、预热之类）。
// 一个列表四五个监听（根上的 pointerover / pointerleave / focusin / focusout、滚动容器的 scroll），不给每格挂；hot 同一时刻只有一格，类 is-hot。
// 鼠标 / 笔的 pointerover 驱动悬停，键盘焦点（:focus-visible）经 focusin 驱动；触屏没有悬停。
// 滚动 / 惯性中指针下的格子会变（内容在指针下滑过），这时忽略；停下 SETTLE_MS 后按最后的指针位置核对一次（读一次 elementFromPoint）。
// 被钉住的格子（pin）不被别的格子抢走，钉住结束后调用 refresh() 回到指针所在格。
export function hotTracker(
  root: HTMLElement,
  { tile, pin = () => false, scroller = root, scrolling, onHot }: HotTrackerOptions,
): HotTrackerHandle {
  root.classList.add('tile-list');
  const st: TrackerState = { busy: false, later: null };
  states.set(root, st);
  let hot: HTMLElement | null = null,
    under: HTMLElement | null = null, // 指针最后一次所在的格
    px = 0,
    py = 0,
    inside = false,
    timer = 0;
  const find = (n: EventTarget | null): HTMLElement | null =>
    n instanceof Element ? n.closest<HTMLElement>(tile) : null;
  const pinned = (): boolean => !!hot && hot.isConnected && pin(hot);
  function set(next: HTMLElement | null): void {
    if (next === hot || pinned()) return;
    const prev = hot;
    hot = next;
    if (prev) setHot(prev, false);
    if (next) setHot(next, true);
    onHot?.(next, prev);
  }
  const busy = (): boolean => st.busy || !!scrolling?.();
  function arm(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (scrolling?.()) return arm();
      st.busy = false;
      settle();
    }, SETTLE_MS);
  }
  function settle(): void {
    if (inside) {
      const el = document.elementFromPoint(px, py);
      under = el && root.contains(el) ? find(el) : null;
      set(under);
    }
    const t = st.later;
    st.later = null;
    if (t?.isConnected && has(t, STATE.cur)) playFlash(t);
  }
  const over = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    inside = true;
    px = e.clientX;
    py = e.clientY;
    under = find(e.target);
    if (busy()) return arm();
    set(under);
  };
  const leave = (): void => {
    inside = false;
    under = null;
    if (!busy()) set(null);
  };
  const focusin = (e: FocusEvent): void => {
    const t = find(e.target);
    if (t && e.target instanceof Element && e.target.matches(':focus-visible')) set(t);
  };
  const focusout = (e: FocusEvent): void => {
    if (hot && find(e.target) === hot && !(e.relatedTarget instanceof Node && hot.contains(e.relatedTarget)))
      set(inside ? under : null);
  };
  const scroll = (): void => {
    st.busy = true;
    arm();
  };
  root.addEventListener('pointerover', over);
  root.addEventListener('pointerleave', leave);
  root.addEventListener('focusin', focusin);
  root.addEventListener('focusout', focusout);
  scroller.addEventListener('scroll', scroll, { passive: true });
  return {
    get hot() {
      return hot;
    },
    set,
    refresh: () => (busy() ? arm() : settle()),
    destroy() {
      clearTimeout(timer);
      root.removeEventListener('pointerover', over);
      root.removeEventListener('pointerleave', leave);
      root.removeEventListener('focusin', focusin);
      root.removeEventListener('focusout', focusout);
      scroller.removeEventListener('scroll', scroll);
      hot?.classList.remove(STATE.hot);
      hot = null;
      states.delete(root);
      root.classList.remove('tile-list');
    },
  };
}

// 节点预算的计数规则（tests/tilecheck.mjs 用同一规则）：格子里的元素个数，不计 svg 图标、画面（.t-bk 及里面的内容、直接放在格子里的图片 / 画布 / 视频）与悬停按钮层 .t-tr。
export function countNodes(tile: Element): number {
  let n = 0;
  const walk = (el: Element): void => {
    for (const c of el.children) {
      if (
        c.localName === 'svg' ||
        c.classList.contains('t-tr') ||
        c.classList.contains('t-bk') ||
        /^(?:img|canvas|video)$/.test(c.localName)
      )
        continue;
      n++;
      walk(c);
    }
  };
  walk(tile);
  return n;
}
