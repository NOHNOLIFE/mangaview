// 正文与缩略图栏的点按：左右半屏翻屏（screenStep）、点媒体播放 / 暂停、点缩略图定位、触屏开关工具栏；回到书首 / 滚到书尾（toStart / toEnd）。
// 安装正文的运动器（ctx.motion，motion.mjs）：翻屏、点缩略图（view.fromPreview 经 view.go）、回到书首 / 滚到书尾都经它滑过去（单书内的跳转，不瞬移）。
// 中键：正文与缩略图栏里的视频、音频上按中键在画中画里打开并播放（media/pip.mjs middle），不触发中键自动滚动；其他地方照旧。
// 正文位置一律用书坐标（view.top / height，超长的书窗口化，见 view.mjs）。拖动滚动与惯性由 src/ui/dragscroll.mjs 统一提供；这里只接"没有拖动的点按"（dragscroll 的 tap），程序性滚动前先停住惯性。
import { main, nav, showing } from '../ui/dom.mjs';
import { stop, tap } from '../ui/dragscroll.mjs';
import { step, view } from './session.mjs';
import { bar, showBar } from './toolbar.mjs';
import { flip } from './single.mjs';
import { motion } from './motion.mjs';
import { middle } from '../media/pip.mjs';
let ctx, M;
// 正在滑向的翻屏位置（没有为 null）：连续翻屏时从它累计，从当前位置带着速度接着滑过去。
export const turnTarget = () => (M?.owner === 'turn' ? M.goal : null);
// 滑到 y（书坐标的视窗顶部，翻屏、翻屏对齐视频用）：距离再远也整段滑过去。
export function turnTo(y) {
  M.to(y, { far: false, owner: 'turn' });
}
// 翻一屏的距离：留 64px 重叠，方便接着读。
export const screenSpan = () => Math.max(1, main.clientHeight - 64);
// 单文件模式下翻屏即翻页（上一个 / 下一个文件，single.mjs）。
export function screenStep(d) {
  if (view.single) return void flip(d);
  turnTo((turnTarget() ?? view.top) + d * screenSpan());
}
// 点击正文：左半屏前一屏、右半屏后一屏；点在视频、音频上是播放 / 暂停（media.mjs）；触屏点正文顶部的窄条开关工具栏（触屏没有鼠标悬停）。上 / 下一本、回到书首 / 滚到书尾在底缘弹出的总控栏里（controlbar.mjs）。
export const atStart = () => view.top < 1,
  atEnd = () => view.height - view.top - main.clientHeight <= 1;
// 已在书首 / 书尾时再按切到上一本 / 下一本；否则滑过去（远的先定位到目标前半屏再滑入）。
export function toStart() {
  stop();
  if (atStart()) step(-1);
  else M.to(0, { owner: 'edge' });
}
export function toEnd() {
  stop();
  if (atEnd()) step(1);
  else M.to(view.height, { owner: 'edge' });
}
export function install(c) {
  ctx = c;
  M = ctx.motion = motion(ctx);
  view.go = (pos, i) => M.to(pos, { focus: i, owner: 'thumb' }); // 点缩略图（view.fromPreview）
  tap(main, (e, down) => {
    const r = main.getBoundingClientRect();
    if (down.pointerType !== 'mouse' && e.clientY - r.top <= 40) {
      showBar(!showing(bar));
      return;
    }
    if (ctx.media?.tap(down.target)) return;
    screenStep(e.clientX - r.left < main.clientWidth / 2 ? -1 : 1);
  });
  tap(nav, (e) => view.fromPreview(e.clientY - nav.getBoundingClientRect().top));
  // 正文的页节点与缩略图栏的格子都带页名（data-name），显示的都是 view.book。
  const fileAt = (el) => {
    const name = el.closest('.page[data-name]')?.dataset.name,
      book = view.book;
    const page = name != null ? book?.pages.find((p) => p.name === name) : null;
    return page ? { book, page } : null;
  };
  for (const box of [main, nav]) middle(box, fileAt, ctx);
}
