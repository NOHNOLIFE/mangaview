// 正文与缩略图栏的点按：左右半屏翻屏（screenStep）、点媒体播放 / 暂停、触屏开关工具栏；回到书首 / 滚到书尾（toStart / toEnd）。
// 正文位置一律用书坐标（view.top / height，超长的书窗口化，见 view.mjs）。拖动滚动与惯性由 src/ui/dragscroll.mjs 统一提供；这里只接"没有拖动的点按"（dragscroll 的 tap），程序性滚动前先停住惯性。
import { main, nav, showing } from '../ui/dom.mjs';
import { stop, tap } from '../ui/dragscroll.mjs';
import { step, view } from './session.mjs';
import { bar, showBar } from './toolbar.mjs';
import { flip } from './single.mjs';
let ctx;
// 翻一屏的距离：留 64px 重叠，方便接着读。
export const screenSpan = () => Math.max(1, main.clientHeight - 64);
// 单文件模式下翻屏即翻页（上一个 / 下一个文件，single.mjs）。
export function screenStep(d) {
  if (view.single) return void flip(d);
  stop();
  view.top += d * screenSpan();
}
// 点击正文：左半屏前一屏、右半屏后一屏；点在视频、音频上是播放 / 暂停（media.mjs）；触屏点正文顶部的窄条开关工具栏（触屏没有鼠标悬停）。上 / 下一本、回到书首 / 滚到书尾在底缘弹出的总控栏里（controlbar.mjs）。
export const atStart = () => view.top < 1,
  atEnd = () => view.height - view.top - main.clientHeight <= 1;
export function toStart() {
  stop();
  if (atStart()) step(-1);
  else view.top = 0;
}
export function toEnd() {
  stop();
  if (atEnd()) step(1);
  else view.top = view.height;
}
export function install(c) {
  ctx = c;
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
}
