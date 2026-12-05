// 仅引用 ui/tilekit.ts（加载时不碰 DOM），核心测试可直接加载。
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

// 虚拟书取原书封面，避免所有虚拟书音频共用同一封面。
export const artBook = (book: Book | null | undefined, page: Page | null | undefined): Book | null =>
  page?.ref ? (origin(page)?.book ?? null) : (book ?? null);

// 仅对文件名归一化散列并二次混合，使仅有末尾序号差异的文件（如 01.mp3 / 02.mp3）配色也各不相同。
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

export function typeChip(kind: MediaKind | PageKind, s?: Seconds | null): HTMLSpanElement {
  const el = chip(
    kind === 'audio' ? 'music' : 'film',
    typeof s === 'number' && Number.isFinite(s) ? clock(s) : null,
  ) as HTMLSpanElement;
  el.classList.add('t-type');
  el.setAttribute('aria-hidden', 'true');
  return el;
}
export const ART_RATIO = 1;
const RATIO_MIN = 0.4,
  RATIO_MAX = 2.5,
  byUrl = new Map<string, Promise<number>>(), // 上限 64 项，避免重复解码同一封面
  byBook = new Map<string, number>(); // 再次打开先用已知比例，防止布局跳动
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
export async function artRatio(ctx: Pick<Ctx, 'bookCover'>, book: Book | null | undefined): Promise<number> {
  const url = book && ctx.bookCover ? await (ctx.bookCover(book) as Promise<string | null>).catch(() => null) : null,
    r = url ? await ratioOf(url) : ART_RATIO;
  if (book) byBook.set(book.id, r);
  return r;
}
export const knownRatio = (book: Book | null | undefined): number | undefined =>
  book ? byBook.get(book.id) : undefined;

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
