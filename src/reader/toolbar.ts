// 顶部工具栏（#bar）：边缘呼出、动态溢出收起进「⋯」及名称进度区。
import type { Ctx } from '../types/ctx.ts';
import { extend } from '../core/lang.ts';
import { toggle } from '../panels/settings.ts';
import { t } from '../core/locale.ts';
import { $, make, icon, fade, showing, openDialog } from '../ui/dom.ts';
import { morePop } from '../ui/hoverpop.ts';
import { virtMark } from '../ui/virtmark.ts';
import { overflow } from '../core/overflow.ts';
import { isVirtual } from '../core/virtual.ts';
import { updateProgress } from './shell.ts';
import { edgeReveal, leaveWatch, cachedInset, atEdge } from './edge.ts';

export interface ToolButtonOptions {
  act: string;
  icon: string;
  label: string;
  before?: string;
  after?: string;
  pressed?: boolean;
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
const q = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector(sel) as T;
const qa = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelectorAll<T>(sel);

extend({
  tbEdgeTop: [
    'Show the toolbar at the top edge',
    '鼠标移到顶缘时弹出工具栏',
    '上端でツールバーを表示',
    '위쪽 가장자리에서 도구 모음 표시',
  ],
});
export const DWELL = 120,
  LEAVE = 450;
export const bar = byId('bar'),
  toolbar = byId('toolbar'),
  tab = byId('tab'),
  heading = byId('barTitle');
const row = q('.bar-tools', bar);
// 按钮（含分隔线）的固有顺序：收进「⋯」后仍据此定位还原位置。
const flow: HTMLElement[] = [...row.children] as HTMLElement[];
const isTool = (el: Node): el is HTMLElement => el instanceof HTMLElement && el.classList.contains('tb');
const keyOf = (el: HTMLElement): string | undefined => el.dataset.act ?? el.dataset.id;
export const COLLAPSE = [
  'github',
  'help',
  'clone',
  'files',
  'folder',
  'fit',
  'sort',
  'refresh',
  'shelfmarks',
  'preview',
  'full',
];
const TB_W = 40,
  GAP = 2,
  SEP_W = 9 + GAP;
// 「⋯」弹层作为 #bar 后代挂载，使指针在弹层上时仍视为在工具栏内。
const moreBtn = make('button', 'tb bar-more'),
  morePanel = make('div', 'bar-more-pop');
moreBtn.dataset.id = 'more';
{
  const label = make('span', '', t('more'));
  label.dataset.t = 'more';
  moreBtn.append(icon('more'), label);
}
bar.append(morePanel);
const moreH = morePop(moreBtn, morePanel);
export function addToolButton({
  act,
  icon: name,
  label,
  before,
  after,
  pressed = false,
}: ToolButtonOptions): HTMLButtonElement {
  const b = make('button', 'tb'),
    text = make('span', '', t(label));
  b.dataset.act = act;
  if (pressed) b.setAttribute('aria-pressed', 'false');
  text.dataset.t = label;
  b.append(icon(name), text);
  const ref = q(`[data-act="${before ?? after}"]`, bar);
  if (before) ref.before(b);
  else ref.after(b);
  flow.splice(flow.indexOf(ref) + (before ? 0 : 1), 0, b);
  layout();
  return b;
}
// 分隔线数量取决于剩余组数故需迭代求解；仅显示时排布且签名未变时不重排 DOM 以保住焦点。
let placed = '';
function layout(): void {
  if (bar.hidden || !row.clientWidth) return;
  const live = flow.filter((el) => isTool(el) && !el.hidden),
    order = COLLAPSE.map((k) => live.findIndex((el) => keyOf(el) === k)).filter((i) => i >= 0),
    seps = flow.filter((el): boolean => !isTool(el)),
    groups: HTMLElement[][] = [[]]; // 被分隔线隔开的各组（显示着的按钮），groups[i + 1] 前面是 seps[i]
  for (const el of flow) {
    if (!isTool(el)) groups.push([]);
    else if (!el.hidden) groups.at(-1)!.push(el);
  }
  const kept = (out: Set<number>, x: HTMLElement[]) => x.filter((el) => !out.has(live.indexOf(el))),
    sepCount = (out: Set<number>) => Math.max(0, groups.filter((x) => kept(out, x).length).length - 1),
    solve = (out: Set<number>) =>
      overflow({
        widths: live.map(() => TB_W),
        order,
        avail: row.clientWidth - sepCount(out) * SEP_W,
        gap: GAP,
        more: TB_W,
      });
  let out = new Set<number>();
  for (let n = 0; n < 5; n++) {
    const next = solve(out);
    if (next.size === out.size && [...next].every((i) => out.has(i))) break;
    out = next;
  }
  const place = () => {
    const sig = flow
      .map((el) => (!isTool(el) ? '|' : el.hidden ? 'h' : out.has(live.indexOf(el)) ? 'c' : 'v'))
      .join('');
    if (sig === placed) return;
    placed = sig;
    let any = false;
    groups.forEach((x, i) => {
      const has = kept(out, x).length > 0;
      if (i) seps[i - 1].hidden = !(any && has);
      any ||= has;
    });
    const focus =
      bar.contains(document.activeElement) && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    row.replaceChildren(
      ...flow.filter((el) => !isTool(el) || !out.has(live.indexOf(el))),
      ...(out.size ? [moreBtn] : []),
    );
    morePanel.replaceChildren(...flow.filter((el) => isTool(el) && out.has(live.indexOf(el))));
    if (!out.size) moreH.hide();
    if (focus?.isConnected) focus.focus({ preventScroll: true });
  };
  place();
  for (const k of order) {
    if (row.scrollWidth <= row.clientWidth) break;
    if (!out.has(k)) {
      out.add(k);
      place();
    }
  }
}
let barTimer: ReturnType<typeof setTimeout> | undefined;
export function showBar(open: boolean): void {
  clearTimeout(barTimer);
  fade(bar, open);
  if (!open) moreH.hide();
  toolbar.classList.toggle('open', open);
  tab.setAttribute('aria-expanded', String(open));
  if (open) updateProgress();
}
export function bindBar(): void {
  // 平时隐藏的菜单按钮专供键盘 Tab 聚焦呼出，打开后焦点移至首个可用按钮。
  tab.onclick = () => {
    const keyboard = document.activeElement === tab;
    showBar(true);
    if (keyboard) bar.querySelector<HTMLElement>('.tb:not([hidden])')?.focus();
  };
  toolbar.onpointerenter = (e) => {
    clearTimeout(barTimer);
    if (e.pointerType === 'mouse' && !showing(bar)) showBar(true);
  };
  toolbar.onpointerleave = () => {
    clearTimeout(barTimer);
    if (!toolbar.querySelector(':focus-visible')) barTimer = setTimeout(() => showBar(false), 450);
  };
  // lib.dom 未声明 HTMLElement.onfocusout，转为 ToolbarFocusOut 以挂载自有属性（浏览器不触发此属性）。
  (toolbar as ToolbarFocusOut).onfocusout = () =>
    queueMicrotask(() => {
      if (!toolbar.contains(document.activeElement) && !toolbar.matches(':hover')) showBar(false);
    });
}
// 打开副本前先把位置与设置刷盘；Web 端带 noopener 隔离进程与 sessionStorage。
type ToolbarFocusOut = HTMLElement & { onfocusout?: () => void };
function cloneWindow(ctx: Ctx): void {
  ctx.flush();
  ctx.prefs.save();
  ctx.host.windows.openCopy();
}
export function install(ctx: Ctx): void {
  ctx.actions.clone = () => cloneWindow(ctx);
  // 图标按钮依赖 title 提供悬停提示。
  const tips = () => {
    for (const el of qa('.tb', bar)) el.title = el.querySelector('span')?.textContent ?? '';
  };
  tips();
  new ResizeObserver(layout).observe(row);
  new MutationObserver((list) => {
    if (list.some((m) => isTool(m.target))) layout();
  }).observe(bar, { attributes: true, attributeFilter: ['hidden'], subtree: true });
  const topInset = cachedInset(() => tab.getBoundingClientRect().top - 8);
  // 正在显示的侧栏顶部为「打开全屏」按钮区，排除该段以免悬停侧栏按钮时误触工具栏。
  const sides = [$('panel'), $('shelfmarks')];
  const overSide = (x: number): boolean =>
    sides.some((el) => {
      if (!el || el.hidden) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right;
    });
  let auto = false;
  const leaving = leaveWatch({
    leave: LEAVE,
    inside: (e) => e.target instanceof Node && toolbar.contains(e.target),
    idle: () => !toolbar.matches(':hover') && !toolbar.querySelector(':focus-visible'),
    close: () => showBar(false),
  });
  const { stay } = leaving;
  new MutationObserver(() => {
    if (bar.hidden) {
      auto = false;
      stay();
    } else layout();
  }).observe(bar, { attributes: true, attributeFilter: ['hidden'] });

  edgeReveal(ctx, {
    side: 'top',
    dwell: DWELL,
    allow: () => bar.hidden && !openDialog() && ctx.get('edgeTop', true),
    near: (e) => atEdge('top', e, topInset()) && !overSide(e.clientX),
    open() {
      showBar(true);
      auto = true;
    },
  });
  // 面板在指针下方出现时浏览器未必补发 pointerenter，由 pointermove 兜底延时收起。
  document.addEventListener('pointermove', (e) => {
    if (auto && !bar.hidden && e.pointerType === 'mouse') leaving.watch(e);
  });
  const openShelf = () => ctx.actions.shelf?.();
  heading.addEventListener('click', openShelf);
  heading.addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat) return;
    e.preventDefault();
    e.stopPropagation(); // 阻止冒泡以免触发书签（Enter）或播放（空格）快捷键
    openShelf();
  });
  ctx.on('lang', tips);
  // 虚拟书无实体文件夹可刷新，隐藏刷新按钮。
  const refresh = q('.tb[data-act="refresh"]', bar);
  const virt: HTMLElement = virtMark('bar-virt');
  virt.hidden = true;
  byId('bookTitle').before(virt);
  ctx.on('select', (book) => {
    refresh.hidden = isVirtual(book);
    virt.hidden = !isVirtual(book);
    byId('bookTitle').classList.toggle('virt-name', isVirtual(book));
  });
  toggle(ctx, { id: 'edgeTop', group: 'edge', label: 'tbEdgeTop' });
}
