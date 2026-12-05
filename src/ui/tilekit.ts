// 格子 DOM 小件（规则见 {HiBako_H}/pwa/docs/rules/tile-ui.md；不在模块加载时碰 DOM，供核心测试导入的 media/art.ts 复用）。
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
export function tickCheck(): HTMLSpanElement {
  const el = h('span', 't-tl t-tick');
  el.setAttribute('aria-hidden', 'true');
  return el;
}
export function warnMark(label?: string): HTMLSpanElement {
  const el = h('span', 't-warn');
  el.append(svg('alert'));
  if (label) el.title = label;
  return el;
}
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

const has = (el: Element, cls: string): boolean => el.classList.contains(cls);
// 仅用户主动跳转时传 flash: true；被动跟随、挂载或批量更新不要闪烁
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
// 须通过此函数切换 .is-hot（勿直接操作 classList），以确保先启用 .t-rg 伪元素层
export function setHot(tile: Element, on: boolean): void {
  if (on) armLayer(tile, 't-rg');
  tile.classList.toggle(STATE.hot, !!on);
}
const states = new WeakMap<Element, TrackerState>();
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
export function setPicked(tile: Element, on: boolean): void {
  on = !!on;
  if (on) slot(tile, 'tl');
  if (has(tile, STATE.picked) !== on) {
    if (on) armLayer(tile, 't-tn');
    tile.classList.toggle(STATE.picked, on);
  }
}
export function setBad(tile: Element, on: boolean, { mark = true, label }: SetBadOptions = {}): void {
  on = !!on;
  if (has(tile, STATE.bad) !== on) tile.classList.toggle(STATE.bad, on);
  const m = tile.querySelector(':scope > .t-warn');
  if (on && mark && !m) tile.append(warnMark(label));
  else if (m && (!on || !mark)) m.remove();
}
export function setLoad(tile: Element, on: boolean): void {
  on = !!on;
  if (has(tile, STATE.load) !== on) tile.classList.toggle(STATE.load, on);
}

// 传入计算后的列宽而非读取 DOM 尺寸，避免触发布局重排与 ResizeObserver 开销
export function setTier(root: HTMLElement, width: number): Tier {
  const prev = root.dataset.tier,
    next = tierOf(width, prev);
  if (next !== prev) root.dataset.tier = next;
  return next;
}

export const SETTLE_MS = 140;
// 滚动/惯性中忽略 pointerover（防止内容从指针下滑过触发闪烁），静止 SETTLE_MS 后再以 elementFromPoint 核对一次；pin 期间不切换热态。
export function hotTracker(
  root: HTMLElement,
  { tile, pin = () => false, scroller = root, scrolling, onHot }: HotTrackerOptions,
): HotTrackerHandle {
  root.classList.add('tile-list');
  const st: TrackerState = { busy: false, later: null };
  states.set(root, st);
  let hot: HTMLElement | null = null,
    under: HTMLElement | null = null,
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

// 节点预算计数规则（与核心测试同步）：排除 svg、画面容器及其媒体子元素、以及 .t-tr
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
