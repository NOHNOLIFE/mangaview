// 正文首尾的保险区的内容（view.ts 的「保险区」，由 Reader 在进入视窗、换书、过期时经 hooks.zone 调用）。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import type { EdgeZoneElement, ZoneSide } from './types.ts';
import { t, fmt, title } from '../core/locale.ts';
import { extend } from '../core/lang.ts';
import { main, make } from '../ui/dom.ts';
import { view, select, neighbors } from './session.ts';
import { BAR_H } from './limits.ts';
import { virtChip, bookName } from '../ui/virtmark.ts';
import { tileRoot, slot, setCur, setTier, hotTracker } from '../ui/tilekit.ts';
import { isVirtual } from '../core/virtual.ts';

const mainEl = main as HTMLElement;
const makeEl = make as Ctx['make'];
const makeTileRoot = tileRoot as <T extends HTMLElement>(
  el: T,
  opts?: { kind?: string; av?: string; profile?: string },
) => T;
const tileSlot = slot as (host: HTMLElement, name: string) => HTMLElement;
const trackHot = hotTracker as (root: HTMLElement, opts: { tile: string; scroller?: HTMLElement }) => void;

extend({
  zoneEnd: ['The end', '已看完', '読了', '다 읽음'],
  zonePrev: ['Previous book: {name}', '上一本：{name}', '前の本：{name}', '이전 책: {name}'],
  zoneNext: ['Next book: {name}', '下一本：{name}', '次の本：{name}', '다음 책: {name}'],
});
// 封面的宽：高 BAR_H、按书架封面的默认比例（shelf/bookcover.ts 的 COVER_RATIO = 1.42；reader/ 不引用 shelf/，tests/zones 核对这一对数）；
// 间距、两端的内边距。
export const COVER_W = Math.round(BAR_H / 1.42),
  COVER_GAP = 10,
  PAD = 16;
// 宽度 width 放得下的、当前书两侧各几本（总数取奇数，两侧对称；一本也放不下时为 0，只显示当前书）。
export const sideCount = (width: number): number => {
  const n = Math.floor((width - 2 * PAD + COVER_GAP) / (COVER_W + COVER_GAP));
  return Math.max(0, Math.floor((n - 1) / 2));
};
let ctx: Ctx;
// 正文首尾的保险区（view.ts 的「保险区」）：一整行书的封面（高 BAR_H，上下各留 BAR_GAP），当前书在正中（缩小、强调色描边，不是按钮、不可点；
// 底部保险区里它的封面上沿带「已看完」，不被底部居中的页码浮标盖住），左边依次是往前的书、右边依次是往后的书（右边第 k 本 = 连按 k 次「下一本」会到的书，规则见
// core/reading.ts 的 around、session.ts 的 neighbors；其余的书不够多时每本书只出现一次，短的一边补空位），按宽度能放几本放几本、不滚动不换行；
// 点击其他书即切到那本。
// 封面是图片化列表的格子（{HiBako_H}/pwa/docs/guide/tile-ui.md，S 档 76×108，lite 轮廓）：画面 .t-bk（兼 .zone-cover），虚拟书的标识在 BR 槽（virtChip，书名只着 --virt 色），
// 当前书是 cur 环（不缩放）加 aria-current，悬停 / 键盘聚焦是 hot 环（每个保险区一份委托监听）。「已看完」（.zone-done）是正文流程的提示，不属于格子。
// 封面图放在按钮里的子元素（.zone-cover）上（按钮悬停时的背景不会盖住它），没有封面图时是书名文字封面；不设 title，悬停 / 键盘聚焦弹出书详情框
// （ctx.bookPeek，shelf/bookpeek.ts；第一次填充时才接上）。进入视窗、书目、折叠规则、语言变化或宽度改变了能放几本时由 view 重新调用。
function zone(el: EdgeZoneElement, book: Book, which: ZoneSide): void {
  const k = sideCount(el.clientWidth);
  el.mvK = k;
  if (!el.mvPeek && ctx.bookPeek) {
    el.mvPeek = true;
    ctx.bookPeek.attach(el, (target: EventTarget | null) => {
      const btn = target instanceof Element ? target.closest<HTMLElement>('.zone-book') : null,
        id = btn?.dataset.book,
        b = id ? ctx.books.get(id) : undefined;
      return btn && b ? { el: btn, book: b } : null;
    });
  }
  const { prev, next } = neighbors(k);
  const cover = (b: Book, d: number, nth: number): HTMLElement => {
    const btn = makeTileRoot(makeEl(d ? 'button' : 'span', 'zone-book' + (d ? '' : ' cur')), {
        kind: 'book',
        profile: 'lite',
      }), // 当前书不是控件：不可点、不在 Tab 顺序里，也不挡住边缘呼出
      pic = makeEl('span', 't-bk zone-cover'),
      name = title(b);
    btn.append(pic);
    if (d && btn instanceof HTMLButtonElement) btn.type = 'button';
    btn.dataset.nodrag = '';
    btn.dataset.book = b.id;
    btn.style.width = COVER_W + 'px';
    btn.setAttribute('aria-label', d && nth === 1 ? fmt(d < 0 ? 'zonePrev' : 'zoneNext', { name }) : name);
    const plain = makeEl('span'); // 没有封面图（文字封面、还没生成）时显示
    bookName(plain, name, isVirtual(b), { icon: false });
    pic.append(plain);
    ctx.coverBg?.(pic, b);
    if (isVirtual(b)) tileSlot(btn, 'br').append(virtChip());
    if (d) btn.onclick = () => select(b);
    else {
      setCur(btn, true);
      if (which === 'end') btn.append(makeEl('span', 'zone-done', t('zoneEnd')));
    }
    return btn;
  };
  // 两边的书不一样多（其余的书不够）时，短的一边在最外侧补空位，当前书始终在正中。
  const gap = (n: number): HTMLSpanElement[] =>
    Array.from({ length: n }, () => {
      const g = makeEl('span', 'zone-gap');
      g.style.width = COVER_W + 'px';
      g.setAttribute('aria-hidden', 'true');
      return g;
    });
  el.replaceChildren(
    ...gap(next.length - prev.length),
    ...prev.map((b, i) => cover(b, -1, i + 1)).reverse(),
    cover(book, 0, 0),
    ...next.map((b, i) => cover(b, 1, i + 1)),
    ...gap(prev.length - next.length),
  );
}
export function install(c: Ctx): void {
  ctx = c;
  view.hooks.zone = zone;
  // 保险区的各本书随书目、折叠规则、界面语言变化（阅读列表的页签与筛选在书架里改，回到阅读时指针移入即重填）。
  for (const type of ['books', 'synced', 'fold', 'lang'] as const) ctx.on(type, () => view.zonesStale());
  const widths = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const z = target as EdgeZoneElement;
      if (!z.hidden && z.clientWidth && z.mvK !== sideCount(z.clientWidth)) view.zonesStale(); // 窗口宽度变了，能放的本数不同
    }
  });
  for (const z of view.zones) {
    setTier(z, COVER_W); // 封面宽 76：S 档（一次，宽度是常量）
    trackHot(z, { tile: '.zone-book', scroller: mainEl });
    z.addEventListener('pointerenter', () => {
      z.mvStale = true;
      view.edgeZones(view.top, mainEl.clientHeight);
    });
    widths.observe(z);
  }
}
