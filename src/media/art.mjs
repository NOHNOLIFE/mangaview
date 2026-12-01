// 音频的图：音频卡片右侧的小图、音频书签、缩略图栏 / 全屏缩略图里的音频小块三处共用。
// 占位小块（mediaTile，即 ctx.mediaTile(页, 书?)）：缩略图栏、全屏缩略图里的视频、音频，固定样式，不读文件。两处大小、比例相同（全屏缩略图的格子比例，见 model.mjs cellRatio）。
// 视频：类型图标 + 文件名（不带扩展名，完整文件名在文件详情框与 aria-label 里），类型与时长的角标在右下（之后叠上真实画面，见 reader/frames.mjs）。
// 音频：与书签列表里的音频书签同一种样子（audioArt / typeBadge / fileStrip）：整块是音频的图，文件名在下沿的文件名条上，其上一行右端是音乐图标 + 时长；
// 没有重命名、删除按钮，书签角标在右上。悬停 / 聚焦时显示的是文件详情框（filecard.mjs），不设 title。
// 媒体书签和缩略图里的视频、音频是同一套格子文字：下沿是文件名条（fileStrip，与缩略图同一段代码与样式），其上一行右端是类型角标
// （typeBadge：图标 + 时间点 / 时长；书签在这一行的左端另有书签名，marks/tile.mjs）。图片书签改过名时下沿是名称条（nameStrip）。
// 所在的书有封面时显示书的当前封面（ctx.coverBg，自定义封面优先；封面换了经 'cover' 事件跟着变）；虚拟书的页用原书的封面（artBook），
// 不用虚拟书自己的，免得全部音频一个样、分不出来源。没有封面时是占位图：
// 按文件名自动配色（同名同色）的浅色渐变 + 音符，由 art.css 现场画出，不用图片文件。
import { norm } from '../core/match.mjs';
import { shownName, clock } from '../core/model.mjs';
import { origin } from '../core/virtual.mjs';

// 音频的图取哪本书的封面：虚拟书的页取原书（引用失效为 null，显示占位图），其余就是页所在的书。
export const artBook = (book, page) => (page?.ref ? (origin(page)?.book ?? null) : book);

// 占位图的配色：只看文件名（路径的最后一段，按标签配色的规则归一化），同名的文件颜色相同。
// 与标签配色（match.mjs hue）同样按名称散列，另加一步混合，只差一个序号的文件（01.mp3 / 02.mp3）也互不相关；
// h：主色相（0–359）；d：渐变另一端的色相偏移（±24–60）；a：渐变方向（度）。色相碰巧接近时，渐变的走向和方向通常也不同。
function hash(page) {
  const full = shownName(page);
  let h = 0x811c9dc5;
  for (const ch of norm(full.slice(full.lastIndexOf('/') + 1))) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
export function artLook(page) {
  const x = hash(page),
    y = Math.floor(x / 360);
  return { h: x % 360, d: (y & 1 ? 1 : -1) * (24 + ((y >>> 1) % 37)), a: [45, 135, 225, 315][(y >>> 7) & 3] };
}
export const artHue = (page) => artLook(page).h;
const NS = 'http://www.w3.org/2000/svg',
  NOTE = 'M9 17.2V5.6l11-2.4v11.6';
// 把 el 变成音频的图（类名 .mv-art、配色 --art-h / --art-d / --art-a、音符图形），并让它显示所在书的封面。el 自己负责定位与尺寸。
export function audioArt(ctx, el, book, page) {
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
    head.setAttribute('cx', cx);
    head.setAttribute('cy', cy);
    head.setAttribute('rx', 3.1);
    head.setAttribute('ry', 2.6);
    svg.append(head);
  }
  el.prepend(svg);
  const from = book && artBook(book, page);
  if (from) ctx.coverBg?.(el, from);
  return el;
}

// 类型角标（书签与缩略图里的视频、音频共用）：视频 / 音频图标 + 时间（书签的时间点或文件的时长，没有就只有图标），叠在格子右下角，不改变排布。
export function typeBadge(ctx, kind, s) {
  const el = ctx.make('span', 'mv-badge bm-type');
  el.setAttribute('aria-hidden', 'true');
  el.append(ctx.icon(kind === 'audio' ? 'music' : 'film'));
  if (Number.isFinite(s)) el.append(ctx.make('span', '', clock(s)));
  return el;
}
// 下沿的文字条（.mv-strip，一行，超出省略）：名称条 nameStrip（.bm-name，图片书签的名称，格子带 .named）与文件名条 fileStrip
// （.mv-fname，视频、音频的文件名，格子带 .filed）。content 为文字或元素；为空时移除。返回文字条（没有为 null）。
function strip(ctx, holder, cls, flag, content) {
  let el = holder.querySelector(':scope>.' + cls);
  holder.classList.toggle(flag, !!content);
  if (!content) {
    el?.remove();
    return null;
  }
  if (!el) {
    el = ctx.make('span', cls + ' mv-strip');
    el.setAttribute('aria-hidden', 'true');
    holder.append(el);
  }
  if (typeof content === 'string') el.textContent = content;
  else el.replaceChildren(content);
  return el;
}
export const nameStrip = (ctx, holder, content) => strip(ctx, holder, 'bm-name', 'named', content);
// 文件名条（缩略图里的音频、媒体书签共用）：name 为 ui/names.mjs 的 midName(shownName(页))，即带扩展名（散图带相对目录）、过长省略中间。
// 有文件名条时类型角标移到它上方（样式在 bookmarks.css 的 .mv-strip / .filed）。
export const fileStrip = (ctx, holder, name) => strip(ctx, holder, 'mv-fname', 'filed', name);

// 音频的图的比例（高 / 宽），全屏缩略图、全屏书签的瀑布流按它排：有封面时是封面图的比例，没有封面时是占位图的固有比例（正方形，
// 与音频卡片的小图一致）。封面图是已在内存里的小缩略图（ctx.bookCover），只解码取尺寸，结果按地址缓存。
export const ART_RATIO = 1;
const RATIO_MIN = 0.4,
  RATIO_MAX = 2.5,
  byUrl = new Map(), // 封面地址 → Promise<比例>（最多 64 项；同一张封面只解码一次）
  byBook = new Map(); // 书 id → 最近一次得到的比例（再次打开时先用它，不跳动）
function ratioOf(url) {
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
  if (byUrl.size >= 64) byUrl.delete(byUrl.keys().next().value);
  byUrl.set(url, p);
  return p;
}
// artRatio(ctx, 书) → Promise<比例>；knownRatio(书) → 已知的比例（还没取过为 undefined）。封面换了（'cover' 事件）后重新调用即得新比例。
export async function artRatio(ctx, book) {
  const url = book && ctx.bookCover ? await ctx.bookCover(book).catch(() => null) : null,
    r = url ? await ratioOf(url) : ART_RATIO;
  if (book) byBook.set(book.id, r);
  return r;
}
export const knownRatio = (book) => (book ? byBook.get(book.id) : undefined);

// 占位小块（见文件开头）：book 是页所在的书（音频的图要用它的封面），省略为当前书；name 是文件名元素（midName(stem(shownName(页)))，
// 由 media.mjs 给出，使本文件不依赖界面层，核心测试可以直接加载）。
export function mediaTile(ctx, page, kind, book, name) {
  const { t, make, icon } = ctx,
    el = make('div', 'mv-tile ' + kind);
  el.setAttribute('aria-label', t(kind === 'video' ? 'kindVideo' : 'kindAudio') + ' · ' + shownName(page));
  if (kind === 'audio') {
    audioArt(ctx, el, book, page);
    el.append(typeBadge(ctx, 'audio', page.d || undefined));
    fileStrip(ctx, el, name);
  } else el.append(icon('film'), name, typeBadge(ctx, 'video', page.d || undefined));
  return el;
}
