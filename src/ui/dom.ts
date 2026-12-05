// 通用 DOM 工具（模块加载时即读取 #reader / #preview / #shelf，Node 核心测试不可直接 import）。
import { t } from '../core/locale.ts';
import type { HoldRing } from './types.ts';

type FadeElement = HTMLElement & { fadeTimer?: number };

const all = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string): NodeListOf<T> =>
  root.querySelectorAll<T>(sel);

// 仅用于页面固定存在的元素：集中此处做类型断言，调用方通过泛型参数声明具体元素类型
export const $ = <T extends Element = HTMLElement>(id: string): T => document.getElementById(id) as unknown as T,
  main = $('reader'),
  nav = $('preview'),
  shelf = $<HTMLDialogElement>('shelf');
export function localizeTree(root: ParentNode = document): void {
  for (const el of all(root, '[data-t]')) el.textContent = t(el.dataset.t!);
  for (const el of all(root, '[data-label]')) {
    el.title = t(el.dataset.label!);
    el.setAttribute('aria-label', el.title);
  }
  for (const el of all(root, '[data-title]')) el.title = t(el.dataset.title!);
  for (const el of all(root, '[data-aria]')) el.setAttribute('aria-label', t(el.dataset.aria!));
  for (const el of all<HTMLInputElement>(root, '[data-placeholder]')) {
    el.placeholder = t(el.dataset.placeholder!);
    el.setAttribute('aria-label', el.placeholder);
  }
}
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string | null,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (tag === 'button') (el as HTMLButtonElement).type = 'button'; // 表单里的提交按钮由调用方显式改成 submit
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}
export function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
    use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
export function iconButton(
  name: string,
  label: string,
  action: (e: MouseEvent) => unknown,
  className = '',
): HTMLButtonElement {
  const el = make('button', 'icon-btn ' + className);
  setLabel(el, label);
  el.append(icon(name));
  el.onclick = safe(action);
  return el;
}
export const setIcon = (el: ParentNode, name: string): void =>
  el.querySelector('use')?.setAttribute('href', '#i-' + name);
export function setLabel(el: HTMLElement, text: string): void {
  if (el.title !== text) el.title = text;
  if (el.getAttribute('aria-label') !== text) el.setAttribute('aria-label', text);
}
export function pickCheck<T extends Element>(el: T): T {
  const check = icon('check');
  check.classList.add('pick-check');
  el.append(check);
  return el;
}
// 仅阻止鼠标点击抢走正文焦点，键盘仍可正常聚焦
export function keepFocus<T extends HTMLElement>(el: T): T {
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') e.preventDefault();
  });
  return el;
}
export const openDialog = (): HTMLDialogElement | null => document.querySelector<HTMLDialogElement>('dialog[open]');
export function holdRing(): HoldRing {
  const el = make('div', 'hold'),
    dial = make('span', 'hold-dial'),
    text = make('span', 'hold-text'),
    glyph = icon('bookmark');
  let timer = 0;
  dial.innerHTML =
    '<svg class="hold-ring" viewBox="0 0 40 40" aria-hidden="true"><circle class="track" cx="20" cy="20" r="17"/><circle class="fill" cx="20" cy="20" r="17" pathLength="100"/></svg>';
  dial.append(glyph);
  el.append(dial, text);
  el.hidden = true;
  el.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  function set(name: string, label: string, done: boolean): void {
    clearTimeout(timer);
    el.hidden = true;
    void el.offsetWidth; // 先隐藏再显示，重新开始填充动画
    el.classList.toggle('done', done);
    if (!done) el.classList.toggle('virt', name === 'bm-section'); // 标记范围：--virt 配色，完成时沿用
    glyph.firstElementChild?.setAttribute('href', '#i-' + name);
    text.textContent = label;
    el.hidden = false;
    if (done)
      timer = setTimeout(() => {
        el.hidden = true;
      }, 900);
  }
  return {
    show: (name, label) => set(name, label, false),
    done: (name, label) => set(name, label, true),
    hide() {
      clearTimeout(timer);
      el.hidden = true;
    },
  };
}
let noticeTimer: number | undefined;
export function say(text: string, ms = 3800): void {
  clearTimeout(noticeTimer);
  $('notice').textContent = text;
  noticeTimer = setTimeout(() => ($('notice').textContent = ''), ms);
}
export const sayKey = (key: string, ms?: number): void => say(t(key), ms);
export function safe<A extends unknown[]>(fn: (...args: A) => unknown): (...args: A) => Promise<void> {
  return (...args: A) =>
    Promise.resolve()
      .then(async () => {
        await fn(...args);
      })
      .catch((e: unknown) => {
        if ((e as { name?: string } | null)?.name !== 'AbortError') {
          console.warn(e);
          sayKey('failed');
        }
      });
}
// 延迟隐藏以播放淡出动画，避免鼠标快速划过时闪烁；重开时取消淡出
export function fade(el: FadeElement, show: boolean): void {
  if (show) {
    clearTimeout(el.fadeTimer);
    el.classList.remove('leaving');
    el.hidden = false;
    return;
  }
  if (el.hidden || el.classList.contains('leaving')) return;
  el.classList.add('leaving');
  el.fadeTimer = setTimeout(() => {
    el.hidden = true;
    el.classList.remove('leaving');
  }, 170);
}
export const showing = (el: HTMLElement): boolean => !el.hidden && !el.classList.contains('leaving');
// 等待面板自身进场动画结束后再弹出内部悬停提示，避免面板未到位时提示先单独弹出
export const settled = (el: HTMLElement): boolean =>
  showing(el) && !el.getAnimations().some((a) => a.playState === 'running' || (a.playState as string) === 'pending');
export async function copy(value: string): Promise<void> {
  await navigator.clipboard.writeText(value);
  sayKey('copied');
}
