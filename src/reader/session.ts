// 当前书与阅读位置：正文视图（view）、选书与切书（select / step）、阅读范围（readingList），
// 阅读位置（停止滚动后写，POS_QUIET）与页尺寸的保存（flush）。
// 打开书慢时的全屏加载弹窗在 bookload.ts：select 换正文前通知它，取消即回到之前的书（同 leave：不为没打开完的书保存阅读位置）。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId, DefaultSort, Page, ReadingAnchor } from '../types/model.ts';
import type { ReadingPosKey } from '../types/prefs.ts';
import type { SelectOptions } from './types.ts';
import { Reader } from './view.ts';
import { needsSort } from '../core/model.ts';
import { t } from '../core/locale.ts';
import { emit } from '../core/events.ts';
import { get, put, prefs } from '../core/prefs.ts';
import { books, persist } from '../core/books.ts';
import { expired } from '../core/status.ts';
import { listOf, inList, stepBook, successor, around } from '../core/reading.ts';
import { $, main, nav, shelf, safe } from '../ui/dom.ts';
import { accessState as syncAccessState, toolsState, updateProgress } from './shell.ts';
import { arrange as arrangeBook, defaultSort } from './sort.ts';
import { extend } from '../core/lang.ts';
import { install as bookLoad, opening, pageSpinner } from './bookload.ts';

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => $(id) as T;
const mainEl = main as HTMLElement,
  navEl = nav as HTMLElement,
  shelfEl = shelf as HTMLDialogElement;
const getPos = (id: BookId): ReadingAnchor | null => (get as (key: ReadingPosKey) => ReadingAnchor | null)(`pos:${id}`);
const putPos = (id: BookId, pos: ReadingAnchor | null): void =>
  (put as (key: ReadingPosKey, value: ReadingAnchor | null) => void)(`pos:${id}`, pos);

extend({
  invalid: ['Cannot display image', '图片无法显示', '画像を表示できません', '이미지를 표시할 수 없음'],
});
let ctx: Ctx;
export let current: Book | null = null;
export let unavailablePage: Page | null = null;
// 删除、清空或被别的窗口删除时先把当前书置空再 select，select 就不会为已删除的书保存阅读位置。
export function setCurrent(book: Book | null): void {
  current = book;
}
// 阅读位置：滚动停了 POS_QUIET 才写；一直在滚（如自动滚动）时最长隔 POS_MAX 写一次，浏览器意外退出最多丢这么久的进度。
const POS_QUIET = 400,
  POS_MAX = 5000;
let posTimer = 0,
  posSince = 0,
  dimTimer = 0,
  dirty: Book | null = null,
  hudFrame = 0;
// 阅读位置所在的卷暂时找不到时，正文退回书首（anchor 为 null）：已保存的位置保留不动，卷找回后回到原处（here）。
// 读者在缺失期间滚到别处阅读（anchor 不为 null）才覆盖为新位置。
const held = (): ReadingAnchor | null => {
  const cur = current,
    pos = cur && getPos(cur.id);
  return cur && pos && cur.parked?.some((p) => p.name === pos.name) ? pos : null;
};
export const here = (): ReadingAnchor | null => view.anchor() ?? held();
export function savePos(): void {
  clearTimeout(posTimer);
  posTimer = posSince = 0;
  if (!current) return;
  const pos = view.anchor();
  if (pos || !held()) putPos(current.id, pos);
}
function saveDims(): void {
  clearTimeout(dimTimer);
  if (dirty) {
    persist(dirty);
    dirty = null;
  }
}
export function flush(): void {
  savePos();
  saveDims();
}
export let view: Reader;
export function createView(): Reader {
  view = new Reader(mainEl, navEl, {
    image: (book, page, opts) => ctx.resolver.openImage(book, page, opts),
    invalid: () => t('invalid'),
    spin: pageSpinner,
    error(e, page) {
      // 压缩包里的条目解不了（错误上带 pack，media/player.ts）不是文件找不到：不弹提示条
      if ((e as { pack?: unknown } | null)?.pack) return;
      if ((e as { name?: string } | null)?.name !== 'EncodingError') {
        unavailablePage = page;
        syncAccessState();
        byId('access').hidden = false;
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
  });
  prefs.add('fit', true); // 布局类偏好：适应宽度，各窗口各用各的
  view.fit = get('fit');
  return view;
}
// 书架进度按保存的阅读位置估算，当前书使用实时位置。
export function readRatio(book: Book): number {
  const pos = book === current ? view.anchor() : getPos(book.id),
    n = book.pages.length;
  if (!pos || !n) return 0;
  const i = book.pages.findIndex((p) => p.name === pos.name);
  return i < 0 ? 0 : Math.min(1, (i + pos.f) / n);
}
// opts.auto：不是用户的操作（跨书运行、删除后接着读、导航历史的恢复）；'select' 事件的第二个参数，导航历史据此只改写栈顶、不新增。
export function select(book: Book | null, opts?: SelectOptions): void {
  if (ctx.packPass.gate(book, () => select(book, opts), opts?.quiet)) return; // 加密压缩包：先解锁（shelf/packpass.ts），取消则不打开
  flush();
  const prev = current;
  current = book || null;
  const auto = !!opts?.auto;
  queueMicrotask(() => emit('select', current, auto));
  put('last', current?.id ?? null);
  byId('access').hidden = true;
  opening(current, prev); // 第一屏慢时弹出加载弹窗（bookload.ts）
  view.show(current, current ? getPos(current.id) : null);
  toolsState();
  if (book && needsSort(book, defaultSort as DefaultSort)) safe(arrangeBook)(book);
}
export function reloadView(anchor: ReadingAnchor | null = here()): void {
  if (!current) return;
  byId('access').hidden = true;
  view.show(current, anchor);
  updateProgress();
}
// 阅读列表（规则见 core/reading.ts）：书架页当前选中的页签（ctx.listView，由 shelf.ts 提供；选中「过期书籍」时沿用之前的页签）里、
// 符合筛选条件（ctx.matchFilter）的书，按书架页里的顺序（ctx.orderBooks），跳过过期书。与当前书在哪个列表无关。
// 上一本 / 下一本、跨书运行（engine.ts、media/driver.ts）、书签快捷键跨书与书架书签列表（marks/dock.ts）、删除当前书后切书都用它。
export function readingList(_book?: Book | null): Book[] {
  const list = ctx.listView?.() ?? listOf(undefined);
  return ctx.orderBooks([...books.values()].filter((b) => inList(b, list) && !expired(b) && ctx.matchFilter(b)));
}
// 上一本 / 下一本按钮此刻会切到的书（与 step 同一规则；没有可切的书、或只会切回自己时为 null）。总控栏的这两个按钮弹出书详情框时用它。
export function neighbor(d: number): Book | null {
  if (!current) return null;
  const next = ctx.fold.on ? ctx.fold.next(d) : stepBook(readingList(), current, d, ctx.orderBooks);
  return next && next !== current ? next : null;
}
// 保险区的一整行封面（zones.ts）：当前书两侧各至多 n 本，{prev, next} 由近到远；next[k - 1] 即连按 k 次「下一本」到的书（规则同 neighbor / step，见 core/reading.ts 的 around）。
export function neighbors(n: number): { prev: Book[]; next: Book[] } {
  return around(readingList(), current, n, ctx.fold.on ? ctx.fold.fits : undefined, ctx.orderBooks);
}
// 上一本 / 下一本（总控栏按钮、Shift+W / S、PageUp / PageDown、书首 / 书尾处再按）：当前书不在阅读列表里时，从它按排序应在的位置走到最近的一本。
// 有折叠规则生效（ctx.fold.on，reader/fold.ts）时只在符合的书（ctx.fold.fits）之间切换，到头回绕；
// 找不到别的书（其余的书都被整本折叠）时弹确认框「是否退出……模式」，确认即退出图片 / 影音模式（切回混合，不切书）。
export async function step(d: number): Promise<void> {
  if (ctx.fold.on) {
    const next = ctx.fold.next(d);
    if (next) select(next);
    else if (await ctx.confirm(ctx.fold.text('others'), { ok: ctx.fold.text('exit') })) ctx.fold.exit();
    return;
  }
  const next = stepBook(readingList(), current, d, ctx.orderBooks);
  if (next) select(next);
}
// 删除当前书（本窗口删除，或别的窗口删除了它）：在从 books 移除之前取得之后要切到的书——阅读列表里原顺序的下一本，没有则上一本；
// gone：一起删除的书（批量删除），都跳过。
export const successorOf = (book: Book, gone?: ReadonlySet<Book>): Book | null =>
  successor(readingList(), book, ctx.orderBooks, gone);
// 当前书已从 books 移除：切到 next；没有（阅读列表空了）时回到书架页，一本书都没有时显示欢迎页。
export function leave(next: Book | null | undefined): void {
  setCurrent(null);
  select(next ?? null, { auto: true });
  if (!next && books.size && !shelfEl.open) ctx.actions.shelf();
}

export function install(c: Ctx): void {
  ctx = c;
  window.addEventListener('pagehide', flush);
  // 取消打开：回到之前的书（期间被删掉了就当没有）。
  bookLoad(view, (prev) => leave(prev && books.get(prev.id) === prev ? prev : null));
}
