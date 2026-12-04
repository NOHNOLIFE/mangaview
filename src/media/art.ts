// 音频的图：音频卡片右侧的小图、音频书签、缩略图栏 / 全屏缩略图里的音频小块三处共用。
// 占位小块（mediaTile，即 ctx.mediaTile(页, 书?)）：缩略图栏、全屏缩略图里的视频、音频，固定样式，不读文件。两处大小、比例相同（全屏缩略图的格子比例，见 model.ts cellRatio）。
// 槽位形态（图片化列表，规则见 {HiBako_H}/pwa/docs/guide/ui/tile-ui.md，样式 ui/tilekit.css）：画面 = 视频的类型图标 / 音频的图（之后叠上真实画面，见 reader/frames.ts）；
// BR 槽 = 类型胶囊（typeChip：图标 + 时长，没有时长只有图标；s 档只留图标）；名称条（nameBar，常驻，m 档起）= 文件名（不带扩展名，省略中间，
// 完整文件名在文件详情框与 aria-label 里），有名称条时胶囊在它上方。小块自己带这两个槽位（建在 .mv-tile 里），所在格子的根只管环与状态。
// 音频的图与书签列表里的音频书签同一种（audioArt）；悬停 / 聚焦时显示的是文件详情框（filecard.ts），不设 title。
// 音频没有自己的图（不另存）：所在的书有封面时显示书的当前封面（ctx.coverBg，自定义封面优先；设置 / 重置封面、默认封面重新生成后经 'cover' 事件跟着变）；虚拟书的页用原书的封面（artBook），
// 不用虚拟书自己的，免得全部音频一个样、分不出来源。没有封面时是占位图：
// 按文件名自动配色（同名同色）的浅色渐变 + 音符，由 art.css 现场画出，不用图片文件。
import type { Book, MediaKind, Page, PageKind, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import { norm } from '../core/match.ts';
import { shownName, clock } from '../core/model.ts';
import { origin } from '../core/virtual.ts';
import { slot, chip, nameBar } from '../ui/tilekit.ts';

export interface ArtLook {
  h: number;
  d: number;
  a: number;
}

// 音频的图取哪本书的封面：虚拟书的页取原书（引用失效为 null，显示占位图），其余就是页所在的书。
export const artBook = (book: Book | null | undefined, page: Page | null | undefined): Book | null =>
  page?.ref ? (origin(page)?.book ?? null) : (book ?? null);

// 占位图的配色：只看文件名（路径的最后一段，按标签配色的规则归一化），同名的文件颜色相同。
// 与标签配色（match.ts hue）同样按名称散列，另加一步混合，只差一个序号的文件（01.mp3 / 02.mp3）也互不相关；
// h：主色相（0–359）；d：渐变另一端的色相偏移（±24–60）；a：渐变方向（度）。色相碰巧接近时，渐变的走向和方向通常也不同。
function hash(page: Page): number {
  const full = shownName(page);
  let h = 0x811c9dc5;
  for (const ch of norm(full.slice(full.lastIndexOf('/') + 1))) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
export function artLook(page: Page): ArtLook {
  const x = hash(page),
    y = Math.floor(x / 360);
  return { h: x % 360, d: (y & 1 ? 1 : -1) * (24 + ((y >>> 1) % 37)), a: [45, 135, 225, 315][(y >>> 7) & 3] };
}
export const artHue = (page: Page): number => artLook(page).h;
const NS = 'http://www.w3.org/2000/svg',
  NOTE = 'M9 17.2V5.6l11-2.4v11.6';
// 把 el 变成音频的图（类名 .mv-art、配色 --art-h / --art-d / --art-a、音符图形），并让它显示所在书的封面。el 自己负责定位与尺寸。
export function audioArt<T extends HTMLElement>(
  ctx: Pick<Ctx, 'coverBg'>,
  el: T,
  book: Book | null | undefined,
  page: Page,
): T {
  el.classList.add('mv-art');
  const { h, d, a } = artLook(page);
  el.style.setProperty('--art-h', String(h));
  el.style.setProperty('--art-d', String(d));
  el.style.setProperty('--art-a', a + 'deg');
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'mv-note');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const stem = document.createElementNS(NS, 'path');
  stem.setAttribute('d', NOTE);
  svg.append(stem);
  for (const [cx, cy] of [
    [6.2, 17.4],
    [17.2, 15],
  ]) {
    const head = document.createElementNS(NS, 'ellipse');
    head.setAttribute('cx', String(cx));
    head.setAttribute('cy', String(cy));
    head.setAttribute('rx', '3.1');
    head.setAttribute('ry', '2.6');
    svg.append(head);
  }
  el.prepend(svg);
  const from = book && artBook(book, page);
  if (from) ctx.coverBg?.(el, from);
  return el;
}

// 类型胶囊（槽位形态，放进 BR 槽）：视频 / 音频图标 + 时间（书签的时间点或文件的时长，没有就只有图标）；样式随档位（ui/tilekit.css）。
export function typeChip(kind: MediaKind | PageKind, s?: Seconds | null): HTMLSpanElement {
  const el = chip(
    kind === 'audio' ? 'music' : 'film',
    typeof s === 'number' && Number.isFinite(s) ? clock(s) : null,
  ) as HTMLSpanElement;
  el.classList.add('t-type');
  el.setAttribute('aria-hidden', 'true');
  return el;
}
// 音频的图的比例（高 / 宽），全屏缩略图、全屏书签的瀑布流按它排：有封面时是封面图的比例，没有封面时是占位图的固有比例（正方形，
// 与音频卡片的小图一致）。封面图是已在内存里的小缩略图（ctx.bookCover），只解码取尺寸，结果按地址缓存。
export const ART_RATIO = 1;
const RATIO_MIN = 0.4,
  RATIO_MAX = 2.5,
  byUrl = new Map<string, Promise<number>>(), // 封面地址 → Promise<比例>（最多 64 项；同一张封面只解码一次）
  byBook = new Map<string, number>(); // 书 id → 最近一次得到的比例（再次打开时先用它，不跳动）
function ratioOf(url: string): Promise<number> {
  let p = byUrl.get(url);
  if (p) return p;
  const img = new Image();
  img.src = url;
  p = img.decode().then(
    () =>
      img.naturalWidth && img.naturalHeight
        ? Math.min(RATIO_MAX, Math.max(RATIO_MIN, img.naturalHeight / img.naturalWidth))
        : ART_RATIO,
    () => ART_RATIO,
  );
  if (byUrl.size >= 64) {
    const first = byUrl.keys().next().value;
    if (first !== undefined) byUrl.delete(first);
  }
  byUrl.set(url, p);
  return p;
}
// artRatio(ctx, 书) → Promise<比例>；knownRatio(书) → 已知的比例（还没取过为 undefined）。封面换了（'cover' 事件）后重新调用即得新比例。
export async function artRatio(ctx: Pick<Ctx, 'bookCover'>, book: Book | null | undefined): Promise<number> {
  const url = book && ctx.bookCover ? await (ctx.bookCover(book) as Promise<string | null>).catch(() => null) : null,
    r = url ? await ratioOf(url) : ART_RATIO;
  if (book) byBook.set(book.id, r);
  return r;
}
export const knownRatio = (book: Book | null | undefined): number | undefined =>
  book ? byBook.get(book.id) : undefined;

// 占位小块（见文件开头）：book 是页所在的书（音频的图要用它的封面），省略为当前书；name 是文件名（midName(stem(shownName(页))) 的元素或其文字，
// 由 media.ts 给出；只取文字，条里按名称条的规则重新排版）。本文件只引用 ui/tilekit.ts（加载时不碰 DOM），核心测试可以直接加载。
export function mediaTile(
  ctx: Pick<Ctx, 't' | 'make' | 'icon' | 'coverBg'>,
  page: Page,
  kind: MediaKind | PageKind,
  book: Book | null | undefined,
  name?: string | Node | null,
): HTMLDivElement {
  const { t, make, icon } = ctx,
    el = make('div', 'mv-tile ' + kind);
  el.setAttribute('aria-label', t(kind === 'video' ? 'kindVideo' : 'kindAudio') + ' · ' + shownName(page));
  if (kind === 'audio') audioArt(ctx, el, book, page);
  else el.append(icon('film'));
  slot(el, 'br').append(typeChip(kind, page.d || undefined));
  nameBar(el, { main: typeof name === 'string' ? name : (name?.textContent ?? ''), mid: true, when: 'on' });
  return el;
}
