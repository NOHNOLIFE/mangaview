// 右侧缩略图栏开合：常驻停靠 / 浮动弹出、右缘呼出与拖动调宽。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import { get, put } from '../core/prefs.ts';
import { $, fade, showing, openDialog } from '../ui/dom.ts';
import { current } from './session.ts';
import { SIDE_MIN } from '../core/tilegrid.ts';
import { edgeReveal, atEdge } from './edge.ts';
import { toggle } from '../panels/settings.ts';
import { extend } from '../core/lang.ts';

interface FadeElement extends HTMLElement {
  fadeTimer?: ReturnType<typeof setTimeout>;
}
const byId = <T extends HTMLElement = FadeElement>(id: string) => $(id) as T;
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const cur = () => current as Book | null;

extend({
  edgeRight: [
    'Show thumbnails at the right edge',
    '鼠标移到右缘时弹出缩略图栏',
    '右端でサムネイルを表示',
    '오른쪽 가장자리에서 미리보기 표시',
  ],
});
let ctx: Ctx;
export let pinned = false;
export function preview(open: boolean): void {
  const panel = byId('panel'),
    book = cur(),
    floating = !document.body.classList.contains('docked');
  if (open && book) fade(panel, true);
  else if (floating && book) fade(panel, false);
  else {
    clearTimeout(panel.fadeTimer);
    panel.classList.remove('leaving');
    panel.hidden = true;
  }
  document.body.classList.toggle('docked', pinned && !!book);
  q('[data-act="preview"][aria-pressed]').setAttribute('aria-pressed', String(pinned));
}
export function togglePinned(): void {
  pinned = !pinned;
  put('preview', pinned);
  preview(pinned);
}
const SIDE_DWELL = 150;
let resizing = false;
function setWidth(value: number): number {
  const w = Math.max(SIDE_MIN, Math.min(innerWidth * 0.55, value));
  document.documentElement.style.setProperty('--panel', w + 'px');
  return w;
}
const grip = byId('grip');
export function install(c: Ctx): void {
  ctx = c;
  toggle(ctx, { id: 'edgeRight', group: 'edge', label: 'edgeRight' });
  ctx.prefs.add('preview', false); // 布局类偏好：各窗口独立保存停靠状态与栏宽
  ctx.prefs.add('width', 190);
  pinned = get('preview');
  edgeReveal(ctx, {
    side: 'right',
    dwell: SIDE_DWELL,
    allow: () => !!cur() && !pinned && ctx.get('edgeRight') && !showing(byId('panel')) && !openDialog(),
    open: () => preview(true),
  });
  document.addEventListener('pointermove', (e) => {
    // 窄条在静止的指针下弹出时浏览器未必补发 pointerenter，之后也就没有 pointerleave：指针已离开窄条和右缘就直接收起。
    if (
      e.pointerType === 'mouse' &&
      !pinned &&
      !resizing &&
      showing(byId('panel')) &&
      !atEdge('right', e) &&
      !(e.target instanceof Node && byId('panel').contains(e.target))
    )
      preview(false);
  });
  byId('panel').onpointerleave = () => {
    if (!pinned && !resizing) preview(false);
  };
  setWidth(get('width'));
  grip.onpointerdown = (e) => {
    if (e.button !== 0) return;
    resizing = true;
    grip.setPointerCapture(e.pointerId);
  };
  grip.onpointermove = (e) => {
    if (resizing) setWidth(innerWidth - e.clientX);
  };
  grip.onlostpointercapture = () => {
    resizing = false;
    put('width', byId('panel').offsetWidth);
  };
  grip.onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      put('width', setWidth(byId('panel').offsetWidth + (e.key === 'ArrowLeft' ? 16 : -16)));
    }
  };
}
