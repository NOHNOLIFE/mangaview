// 顶部工具栏：鼠标贴近顶缘稍作停留即弹出、移开后收起（showBar），平时不可见的菜单按钮供键盘打开。
// 面板 #bar 是一块与底部总控栏（controlbar.ts）同高（BAR_H）、同宽、同样式的两行面板，工具按钮与名称区一起弹出 / 收起：
// - 上行（.bar-tools，靠窗口边缘）：工具按钮，居中、不换行；放不下时按 COLLAPSE 的顺序（core/overflow.ts）依次把次要按钮收进行尾的「⋯」（悬停 / 聚焦弹出，
//   收进去的按钮带文字），一组全被收起时它前面的分隔线不显示。尺寸变化、按钮显示 / 隐藏、addToolButton 登记新按钮后重排。
// - 下行（#barTitle，靠正文）：名称区，整行是一个块级按钮：书架图标、书名（过长省略末尾）、右端「当前页 / 总页数 · 进度」（内容由 shell.ts 的 updateProgress 写入，
//   按位数预留宽度，数字变化不推动书名）；点击或 Enter / 空格打开书架页（工具栏里没有单独的「书架」按钮，键盘另有 B）；按钮文字不可选中，完整书名在悬停提示里。
//   阅读进度是面板底边内侧的一条细线（.bar-progress）。
// 当前书是虚拟书时「刷新」按钮隐藏（它没有文件夹，select 事件），书名前显示虚拟书的标识（ui/virtmark.ts，--virt 色；不是虚拟书时隐藏）。
// 底部总控栏见 controlbar.ts；T 同时开关两者（keys.ts）。
import type { Ctx } from '../types/ctx.ts';
import type { SyncPrefKey } from '../types/prefs.ts';
import { extend } from '../core/lang.ts';
import { toggle as rawToggle } from '../panels/settings.ts';
import { t } from '../core/locale.ts';
import { $, make as rawMake, icon, fade, showing, openDialog } from '../ui/dom.ts';
import { morePop } from '../ui/hoverpop.ts';
import { virtMark } from '../ui/virtmark.ts';
import { overflow } from '../core/overflow.ts';
import { isVirtual } from '../core/virtual.ts';
import { updateProgress } from './shell.ts';
import {
  edgeReveal as rawEdgeReveal,
  leaveWatch as rawLeaveWatch,
  cachedInset as rawCachedInset,
  atEdge as rawAtEdge,
} from './edge.ts';

export interface ToolButtonOptions {
  act: string;
  icon: string;
  label: string;
  before?: string;
  after?: string;
  pressed?: boolean;
}
const make = rawMake as unknown as Ctx['make'];
const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
const q = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector(sel) as T;
const qa = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelectorAll<T>(sel);
const toggle = rawToggle as unknown as (
  ctx: Ctx,
  opt: {
    id: SyncPrefKey;
    group: string;
    label: string;
    hint?: string;
    def?: boolean;
    apply?: (on: boolean) => void;
  },
) => void;
const edgeReveal = rawEdgeReveal as unknown as (
  ctx: Ctx,
  opts: {
    side: 'top' | 'bottom' | 'left' | 'right';
    inset?: (() => number) | null;
    dwell: number;
    allow(): boolean;
    near?: ((e: PointerEvent) => boolean) | null;
    open(): void;
  },
) => { cancel(): void };
const leaveWatch = rawLeaveWatch as unknown as (opts: {
  leave: number;
  inside(e: PointerEvent): boolean;
  idle(): boolean;
  close(): void;
}) => { stay(): void; watch(e: PointerEvent): void };
const cachedInset = rawCachedInset as unknown as (measure: () => number) => () => number;
const atEdge = rawAtEdge as unknown as (
  side: 'top' | 'bottom' | 'left' | 'right',
  e: PointerEvent,
  inset?: number,
  box?: DOMRect | null,
) => boolean;

extend({
  tbEdgeTop: [
    'Show the toolbar at the top edge',
    '鼠标移到顶缘时弹出工具栏',
    '上端でツールバーを表示',
    '위쪽 가장자리에서 도구 모음 표시',
  ],
});
export const DWELL = 120,
  LEAVE = 450; // 边缘触发区的距离见 edge.ts 的 atEdge（顶、左、右三边相同，底缘宽一些）
export const bar = byId('bar'),
  toolbar = byId('toolbar'),
  tab = byId('tab'),
  heading = byId('barTitle');
const row = q('.bar-tools', bar);
// 按钮（含分隔线）在上行里的固有顺序：收进「⋯」的按钮离开上行，顺序仍以它为准。
const flow: HTMLElement[] = [...row.children] as HTMLElement[];
const isTool = (el: Node): el is HTMLElement => el instanceof HTMLElement && el.classList.contains('tb');
const keyOf = (el: HTMLElement): string | undefined => el.dataset.act ?? el.dataset.id;
// 窄窗口时收进「⋯」的先后（按钮的 data-act，GitHub 链接是 data-id）：GitHub、帮助、窗口副本、添加到散图图集、添加、适应宽度、排序、刷新；
// 书架书签栏、缩略图栏、全屏留到最后；书签、设置（以及别的模块登记、不在此表里的按钮）从不收起。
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
const TB_W = 40, // 按钮宽（toolbar.css 的 .tb）
  GAP = 2, // 上行的间距
  SEP_W = 9 + GAP; // 分隔线（1px + 左右各 4px 外边距）及它多占的一段间距
// 「⋯」与它的弹层（收起的按钮放在里面；弹层是 #bar 的后代，指针在弹层上也算在工具栏内）。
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
// 其他模块往工具栏里登记自己的按钮（与它的 ctx.actions 条目一起）：act 是 data-act，label 是文案 key（悬停提示与读屏名称取自它），
// before / after 是紧邻的已有按钮的 data-act，pressed 为 true 时按钮带 aria-pressed（初始未按下）。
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
// 上行的排布：先按按钮宽度与可用宽度算出要收起的（overflow）：分隔线占的宽度取决于还剩哪些组，迭代到稳定；再按真实排版校验一次，
// 仍然溢出就接着按顺序多收几个。只有面板显示时才排（隐藏时没有宽度）；没有变化时不动 DOM（焦点不丢）。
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
    // 每个有按钮留在上行的组（第一个除外）前面一条分隔线，其余隐藏。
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
  // 校验：真实排版仍溢出时再多收一个。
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
  // 菜单按钮平时不可见，只供键盘（Tab 聚焦后回车）打开，打开后焦点移到第一个按钮。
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
  // TODO(type): onfocusout 不是 HTMLElement 的标准属性（浏览器里不会触发），保持原样赋值
  (toolbar as HTMLElement & { onfocusout?: () => void }).onfocusout = () =>
    queueMicrotask(() => {
      if (!toolbar.contains(document.activeElement) && !toolbar.matches(':hover')) showBar(false);
    });
}
// 窗口副本：新开一个同样的应用窗口。先把阅读位置与本窗口的整套播放设置写入存档（ctx.flush、ctx.prefs.save），新窗口照常启动，读到的就是这本书、这个位置和这套设置
// （播放列表、播放器模式不复制）。应用窗口里（不是浏览器标签页）新窗口为 popup，宽高与当前窗口相同、位置向右下偏移 OFFSET；浏览器标签页里开新标签页。
// 都带 noopener：新窗口不带打开者的 sessionStorage、不与它共用进程，两个窗口互不拖累。
const OFFSET = 32;
function cloneWindow(ctx: Ctx): void {
  ctx.flush();
  ctx.prefs.save();
  const app = !matchMedia('(display-mode: browser)').matches;
  window.open(
    location.href,
    '_blank',
    app
      ? `noopener,popup,width=${innerWidth},height=${innerHeight},left=${window.screenX + OFFSET},top=${window.screenY + OFFSET}`
      : 'noopener',
  );
}
export function install(ctx: Ctx): void {
  ctx.actions.clone = () => cloneWindow(ctx);
  // 按钮只显示图标（操作栏放不下时也只显示图标）：把（已本地化的）文字写进 title 作为悬停提示，切换语言时同步。
  const tips = () => {
    for (const el of qa('.tb', bar)) el.title = el.querySelector('span')?.textContent ?? '';
  };
  tips();
  // 窗口宽度变化、面板显示时重排；按钮显示 / 隐藏时也重排（收进「⋯」的按钮在弹层里，同样观察）。
  new ResizeObserver(layout).observe(row);
  new MutationObserver((list) => {
    if (list.some((m) => isTool(m.target))) layout();
  }).observe(bar, { attributes: true, attributeFilter: ['hidden'], subtree: true });
  // 顶缘：窗口控件覆盖区（--top）以下的边缘触发区内。菜单按钮平时不可见，但位置仍在左上角（--top + 8px）。
  const topInset = cachedInset(() => tab.getBoundingClientRect().top - 8);
  // 正在显示的侧栏（常驻或浮动弹出）顶部是它们的头部行（含“打开全屏”按钮），这一段不算顶缘，避免在按钮上停留时误弹工具栏。
  const sides = [$('panel'), $('shelfmarks')];
  const overSide = (x: number): boolean =>
    sides.some((el) => {
      if (!el || el.hidden) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right;
    });
  let auto = false;
  // 指针移开后延时收起（只收由边缘呼出的）；在工具栏上就保持。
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

  // 顶缘弹出工具栏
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
  // 面板在指针下方出现时浏览器未必补发 pointerenter，指针直接移走就收不到 pointerleave，这里兜底收起。
  document.addEventListener('pointermove', (e) => {
    if (auto && !bar.hidden && e.pointerType === 'mouse') leaving.watch(e);
  });
  // 名称区：打开书架。
  const openShelf = () => ctx.actions.shelf?.();
  heading.addEventListener('click', openShelf);
  heading.addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat) return;
    e.preventDefault();
    e.stopPropagation(); // 不再当作书签（Enter）、播放（空格）快捷键
    openShelf();
  });
  ctx.on('lang', tips);
  // 虚拟书没有文件夹可刷新：工具栏的「刷新」只在别的书上出现（书架里的「刷新」检查全部书，照常）。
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
