// 通用 DOM 小工具：取元素与三个主要区域（正文、缩略图栏、书架页）、建元素 / 图标 / 图标按钮（make 建的 button 默认 type=button）、
// 换图标与提示（setIcon / setLabel）、可多选按钮的小勾（pickCheck）、鼠标点击不夺焦点（keepFocus）、有没有打开的对话框（openDialog）、浮动面板的淡出，
// 提示条（say / sayKey）、异步动作的统一出错提示（safe）、复制到剪贴板、长按进度环（holdRing）。
import { t } from '../core/locale.ts';
import type { HoldRing } from './types.ts';

type FadeElement = HTMLElement & { fadeTimer?: number };

const all = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string): NodeListOf<T> =>
  root.querySelectorAll<T>(sel);

// 按 id 取元素：调用方用类型参数声明它是什么元素（页面里一定有，找不到才是 null）；整个应用里按 id 取元素的类型断言只在这里。
export const $ = <T extends Element = HTMLElement>(id: string): T => document.getElementById(id) as unknown as T,
  main = $('reader'),
  nav = $('preview'),
  shelf = $<HTMLDialogElement>('shelf');
// 把 root 里带本地化标注的元素写成当前语言：data-t（文字）、data-label（悬停提示与读屏名称）、data-title（只有悬停提示）、
// data-aria（只给读屏）、data-placeholder（占位文字与读屏名称）。静态标签随界面语言刷新（reader/shell.ts 的 localize），新建的块一建好就调用一次。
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
// 换掉图标按钮的图标（icon / iconButton 建出来的 <use>）。
export const setIcon = (el: ParentNode, name: string): void =>
  el.querySelector('use')?.setAttribute('href', '#i-' + name);
// 提示与读屏名称一起换（title 与 aria-label），值没变不写。
export function setLabel(el: HTMLElement, text: string): void {
  if (el.title !== text) el.title = text;
  if (el.getAttribute('aria-label') !== text) el.setAttribute('aria-label', text);
}
// 可多选的图标按钮：在图标右上角加一个小勾（.pick-check，按下 aria-pressed 时才显示，样式 reader/controlbar.css）。返回 el。
export function pickCheck<T extends Element>(el: T): T {
  const check = icon('check');
  check.classList.add('pick-check');
  el.append(check);
  return el;
}
// 鼠标点击不夺键盘焦点（键盘照常能聚焦）：播放器面板、音频卡片上不该把焦点从正文抢走的按钮。返回 el。
export function keepFocus<T extends HTMLElement>(el: T): T {
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') e.preventDefault();
  });
  return el;
}
// 当前打开着的对话框（没有为 null）：边缘呼出、全局快捷键据此让路。
export const openDialog = (): HTMLDialogElement | null => document.querySelector<HTMLDialogElement>('dialog[open]');
// 长按进度环（长按 F / Enter 添加书签）：show 开始填充，done 显示完成后自动消失。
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
// 提示条两个入口：say(文字, 毫秒?) 显示已经翻译好的文字，sayKey(文案 key, 毫秒?) 显示文案表里的一条。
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
// 浮动面板淡出后再隐藏，鼠标快速划过时不会一闪；淡出途中再次打开会直接取消淡出（淡入是各面板自己的进场动画）。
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
// 浮动面板已完全显示：可见、不在淡出，自身的进场动画 / 过渡已结束（固定停靠、没有动画的面板显示即为真）。
// 面板里的悬停提示（文件详情框）等它为真才弹出，免得面板还没显示完整就先单独弹出来。
export const settled = (el: HTMLElement): boolean =>
  showing(el) && !el.getAnimations().some((a) => a.playState === 'running' || (a.playState as string) === 'pending');
export async function copy(value: string): Promise<void> {
  await navigator.clipboard.writeText(value);
  sayKey('copied');
}
