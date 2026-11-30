// 当前书与阅读位置：正文视图（view）、选书与切书（select / step）、阅读范围（readingList），
// 阅读位置（停止滚动后写，POS_QUIET）与页尺寸的保存（flush），正文首尾保险区的内容（zone）。
import { Reader } from './view.mjs';
import { needsSort } from '../core/model.mjs';
import { source } from '../core/sources.mjs';
import { t, fmt, title } from '../core/locale.mjs';
import { extend } from '../core/lang.mjs';
import { emit } from '../core/events.mjs';
import { get, put, prefs } from '../core/prefs.mjs';
import { books, persist } from '../core/books.mjs';
import { expired } from '../core/status.mjs';
import { listOf, inList, stepBook, successor } from '../core/reading.mjs';
import { $, main, nav, shelf, safe } from '../ui/dom.mjs';
import { accessState, toolsState, updateProgress } from './shell.mjs';
import { arrange, defaultSort } from './sort.mjs';
extend({
  zoneEnd: ['The end', '已看完', '読了', '다 읽음'],
  zonePrev: ['Previous book: {name}', '上一本：{name}', '前の本：{name}', '이전 책: {name}'],
  zoneNext: ['Next book: {name}', '下一本：{name}', '次の本：{name}', '다음 책: {name}'],
});
let ctx;
export let current = null,
  unavailablePage = null;
// 删除、清空或被别的窗口删除时先把当前书置空再 select，select 就不会为已删除的书保存阅读位置。
export function setCurrent(book) {
  current = book;
}
// 阅读位置：滚动停了 POS_QUIET 才写；一直在滚（如自动滚动）时最长隔 POS_MAX 写一次，浏览器意外退出最多丢这么久的进度。
const POS_QUIET = 400,
  POS_MAX = 5000;
let posTimer,
  posSince = 0,
  dimTimer,
  dirty,
  hudFrame;
// 阅读位置所在的卷暂时找不到时，正文退回书首（anchor 为 null）：已保存的位置保留不动，卷找回后回到原处（here）。
// 读者在缺失期间滚到别处阅读（anchor 不为 null）才覆盖为新位置。
const held = () => {
  const pos = current && get('pos:' + current.id);
  return pos && current.parked?.some((p) => p.name === pos.name) ? pos : null;
};
export const here = () => view.anchor() ?? held();
export function savePos() {
  clearTimeout(posTimer);
  posTimer = posSince = 0;
  if (!current) return;
  const pos = view.anchor();
  if (pos || !held()) put('pos:' + current.id, pos);
}
function saveDims() {
  clearTimeout(dimTimer);
  if (dirty) {
    persist(dirty);
    dirty = null;
  }
}
export function flush() {
  savePos();
  saveDims();
}
export let view;
export function createView() {
  view = new Reader(main, nav, {
    file: source,
    invalid: () => t('invalid'),
    error(e, page) {
      if (e.name !== 'EncodingError') {
        unavailablePage = page;
        accessState();
        $('access').hidden = false;
      }
    },
    progress() {
      // 切书、离开页面时 flush 照常写。
      const now = performance.now();
      posSince ||= now;
      if (now - posSince >= POS_MAX) savePos();
      else {
        clearTimeout(posTimer);
        posTimer = setTimeout(savePos, POS_QUIET);
      }
      if (!hudFrame)
        hudFrame = requestAnimationFrame(() => {
          hudFrame = 0;
          updateProgress(true);
        });
    },
    measured() {
      dirty = current;
      clearTimeout(dimTimer);
      dimTimer = setTimeout(saveDims, 800);
    },
    laid() {
      emit('layout');
    }, // 重新排版后（缩略图栏的书签标记据此重新定位）
    zone,
  });
  prefs.add('fit'); // 布局类偏好：适应宽度，各窗口各用各的
  view.fit = get('fit', true);
  return view;
}
// 书架进度按保存的阅读位置估算，当前书使用实时位置。
export function readRatio(book) {
  const pos = book === current ? view.anchor() : get('pos:' + book.id),
    n = book.pages.length;
  if (!pos || !n) return 0;
  const i = book.pages.findIndex((p) => p.name === pos.name);
  return i < 0 ? 0 : Math.min(1, (i + pos.f) / n);
}
export function select(book) {
  flush();
  current = book || null;
  queueMicrotask(() => emit('select', current));
  put('last', current?.id ?? null);
  $('access').hidden = true;
  view.show(current, current ? get('pos:' + current.id) : null);
  toolsState();
  if (book && needsSort(book, defaultSort)) safe(arrange)(book);
}
export function reloadView(anchor = here()) {
  if (!current) return;
  $('access').hidden = true;
  view.show(current, anchor);
  updateProgress();
}
// 阅读列表（规则见 core/reading.mjs）：书架页当前选中的页签（ctx.listView，由 shelf.mjs 提供；选中「过期书籍」时沿用之前的页签）里、
// 符合筛选条件（ctx.matchFilter）的书，按书架页里的顺序（ctx.orderBooks），跳过过期书。与当前书在哪个列表无关。
// 上一本 / 下一本、跨书运行（engine.mjs、media/driver.mjs）、书签快捷键跨书与书架书签列表（marks/dock.mjs）、删除当前书后切书都用它。
export function readingList() {
  const list = ctx.listView?.() ?? listOf();
  return ctx.orderBooks([...books.values()].filter((b) => inList(b, list) && !expired(b) && ctx.matchFilter(b)));
}
// 上一本 / 下一本按钮此刻会切到的书（与 step 同一规则；没有可切的书、或只会切回自己时为 null）。保险区的小封面用它。
function neighbor(d) {
  if (!current) return null;
  const next = ctx.fold.on ? ctx.fold.next(d) : stepBook(readingList(), current, d, ctx.orderBooks);
  return next && next !== current ? next : null;
}
// 正文首尾的保险区（view.mjs 的「保险区」）：顶部中间是书名（单行，过长省略末尾，同作品名的规则；完整书名在提示里），底部中间是「已看完」；
// 两端是上一本（左）/ 下一本（右）的小封面（书架的封面缓存，ctx.coverBg，不读原图），点击即切到那本（同上一本 / 下一本），提示为书名；
// 没有可切的书时那一端空着（仍占位，文字始终居中）。进入视窗、书目或折叠规则变化时由 view 重新调用。
function zone(el, book, which) {
  const side = (d) => {
    const b = neighbor(d),
      btn = ctx.make('button', 'zone-book ' + (d < 0 ? 'prev' : 'next'));
    btn.dataset.nodrag = '';
    if (!b) {
      btn.classList.add('none'); // 不显示，仍占位
      btn.disabled = true;
      btn.setAttribute('aria-hidden', 'true');
      return btn;
    }
    const name = title(b);
    btn.title = name;
    btn.setAttribute('aria-label', fmt(d < 0 ? 'zonePrev' : 'zoneNext', { name }));
    btn.append(ctx.icon(d < 0 ? 'book-prev' : 'book-next')); // 没有封面图（文字封面、还没生成）时显示
    ctx.coverBg?.(btn, b);
    btn.onclick = () => step(d);
    return btn;
  };
  const text = ctx.make('div', 'zone-text');
  if (which === 'top') {
    const name = ctx.make('span', 'zone-title', title(book));
    name.title = title(book);
    text.append(name);
  } else text.textContent = t('zoneEnd');
  el.replaceChildren(side(-1), text, side(1));
}
// 上一本 / 下一本（总控栏按钮、Shift+W / S、PageUp / PageDown、书首 / 书尾处再按）：当前书不在阅读列表里时，从它按排序应在的位置走到最近的一本。
// 有折叠规则生效（ctx.fold.on，reader/fold.mjs）时只在符合的书（ctx.fold.fits）之间切换，到头回绕；
// 找不到别的书（其余的书都被整本折叠）时弹确认框「是否退出折叠模式」，确认即退出折叠（不切书）。
export async function step(d) {
  if (ctx.fold.on) {
    const next = ctx.fold.next(d);
    if (next) select(next);
    else if (await ctx.confirm(t('foldOthers'), { ok: t('foldExit') })) ctx.fold.exit();
    return;
  }
  const next = stepBook(readingList(), current, d, ctx.orderBooks);
  if (next) select(next);
}
// 删除当前书（本窗口删除，或别的窗口删除了它）：在从 books 移除之前取得之后要切到的书——阅读列表里原顺序的下一本，没有则上一本；
// gone：一起删除的书（批量删除），都跳过。
export const successorOf = (book, gone) => successor(readingList(), book, ctx.orderBooks, gone);
// 当前书已从 books 移除：切到 next；没有（阅读列表空了）时回到书架页，一本书都没有时显示欢迎页。
export function leave(next) {
  setCurrent(null);
  select(next ?? null);
  if (!next && books.size && !shelf.open) ctx.actions.shelf();
}

export function install(c) {
  ctx = c;
  window.addEventListener('pagehide', flush);
  // 保险区的书名、前后两本书随书目、折叠规则、界面语言变化（阅读列表的页签与筛选在书架里改，回到阅读时指针移入即重填）。
  for (const type of ['books', 'synced', 'fold', 'lang']) ctx.on(type, () => view?.zonesStale());
  for (const z of view?.zones ?? [])
    z.addEventListener('pointerenter', () => {
      z.mvStale = true;
      view.edgeZones(view.top, main.clientHeight);
    });
}
