// 打开书的全屏加载弹窗（规则见 {HiBako_H}/pwa/docs/guide/ui/interaction.md「加载要看得见」）：选书、跨书、启动时打开上次的书都经 session.ts 的 select，
// 它在换正文之前调用 opening(书, 之前的书)。过了 DELAY（约 0.3 秒）第一屏还没显示出来（view.loading()：视窗里还有没画出或仍在读取的图片页）时，
// 盖住阅读区弹出：书名、加载动画（ui/spinner.ts）与当前步骤、「取消」；第一屏显示出来（读到图或读不出）即收起，读不出的照旧在页上提示。
// - 步骤取打开流程里已有的阶段：还没读完一页、等着的页在压缩包里时为「正在打开压缩包」（先要打开包、读索引），其余为「正在读取页面」。
// - 取消（按钮或 Esc）：经 install 给的 back(之前的书) 回到之前显示着的书（连续选书、上一本还没打开完时取更早那本；没有就回到空状态 / 书架），
//   晚到的读取结果随正文换书丢弃（imagequeue 的 release）。回到之前的书又慢时同样弹出，那时再取消就回到空状态。
// - 层级：popover（top layer），不抢焦点；有模态对话框开着（书架等）时放进最上面的那个对话框里（模态对话框之外的元素不可点）再弹出，始终在最上层。
// - 打开中每 POLL 毫秒检查一次（只在这段时间），不给读图另挂回调。样式在 bookload.css。
import type { Book, Page } from '../types/model.ts';
import type { ReaderView } from './types.ts';
import { t, title } from '../core/locale.ts';
import { extend } from '../core/lang.ts';
import { sourceOf } from '../core/sources.ts';
import { make } from '../ui/dom.ts';
import { spinner, setSpinText } from '../ui/spinner.ts';

extend({
  loadBookLoading: ['Loading', '正在加载', '読み込み中', '불러오는 중'],
  loadBookPack: ['Opening the archive', '正在打开压缩包', 'アーカイブを開いています', '압축 파일을 여는 중'],
  loadBookPages: ['Reading pages', '正在读取页面', 'ページを読み込んでいます', '페이지를 읽는 중'],
});

const DELAY = 300, // 第一屏超过这么久（毫秒）还没显示出来才弹出：快的打开不闪
  POLL = 100;
interface Watch {
  book: Book;
  /** 取消时回到的书。 */
  prev: Book | null;
  timer: number;
  poll: number;
}
let view: ReaderView,
  back: (prev: Book | null) => void,
  cur: Watch | null = null,
  canceling = false,
  box: HTMLElement | null = null;

const isOpen = (): boolean => !!box?.matches(':popover-open');
const isPack = (book: Book, page: Page): boolean =>
  (sourceOf(book, page)?.locator?.provider ?? ('locator' in page ? page.locator?.provider : undefined)) === 'pack';
// 这次打开已经有一页显示出来了（正文里的图片页换上了图）。
const anyShown = (): boolean => [...view.panes[0].slots.values()].some((n) => !!n.querySelector(':scope > img'));

// 正文图片页读取中的加载动画（view.ts 的 hooks.spin）：延迟约 0.3 秒出现，写「正在加载」。
export const pageSpinner = (): HTMLElement => spinner({ text: t('loadBookLoading') });

/** back(之前的书)：取消时回到它（session.ts 提供；null 即回到空状态）。 */
export function install(v: ReaderView, onCancel: (prev: Book | null) => void): void {
  view = v;
  back = onCancel;
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !isOpen()) return;
      e.preventDefault(); // 也不让开着的对话框收到关闭请求
      e.stopImmediatePropagation();
      cancel();
    },
    true,
  );
}

/** 换正文之前调用（session.ts 的 select）：book 为 null 或没有页时只收起之前的弹窗。 */
export function opening(book: Book | null, prev: Book | null): void {
  const was = cur;
  // 上一本还没打开完（第一屏没显示出来）又换书：取消时回到更早那本。
  let from = canceling ? null : was && view.loading() ? was.prev : prev;
  stop();
  if (!book?.pages.length) return;
  if (from === book) from = null;
  const w: Watch = { book, prev: from, timer: 0, poll: 0 };
  cur = w;
  w.timer = setTimeout(() => {
    w.timer = 0;
    if (cur !== w) return;
    w.poll = setInterval(() => tick(w), POLL);
    tick(w);
  }, DELAY);
}

function tick(w: Watch): void {
  if (cur !== w) return;
  const page = view.book === w.book ? view.loading() : null;
  if (!page) return stop();
  show(w, page);
}

function show(w: Watch, page: Page): void {
  if (!box) {
    box = make('div', 'load-book');
    box.popover = 'manual';
    const card = make('div', 'lb-card'),
      cancelBtn = make('button', 'lb-cancel');
    cancelBtn.onclick = cancel;
    card.append(make('div', 'lb-title'), spinner({ delay: 0 }), cancelBtn);
    box.append(card);
  }
  box.querySelector<HTMLElement>('.lb-title')!.textContent = title(w.book);
  box.querySelector<HTMLElement>('.lb-cancel')!.textContent = t('cancel');
  setSpinText(
    box.querySelector<HTMLElement>('.mv-spin')!,
    t(isPack(w.book, page) && !anyShown() ? 'loadBookPack' : 'loadBookPages'),
  );
  // 放进最上面的模态对话框（没有就是 body）；对话框关了或换了，下一次检查时挪过去重新弹出。
  const host = [...document.querySelectorAll('dialog')].filter((d) => d.matches(':modal')).at(-1) ?? document.body;
  if (box.parentElement !== host) {
    if (isOpen()) box.hidePopover();
    host.append(box);
  }
  if (!isOpen()) box.showPopover();
}

function stop(): void {
  const w = cur;
  cur = null;
  if (w) {
    clearTimeout(w.timer);
    clearInterval(w.poll);
  }
  if (!box || !isOpen()) return;
  const focused = box.contains(document.activeElement);
  box.hidePopover();
  if (focused) view.main.focus({ preventScroll: true });
}

/** 取消打开：回到之前的书（见文件头）。 */
export function cancel(): void {
  const w = cur;
  if (!w) return;
  stop();
  canceling = true;
  try {
    back(w.prev);
  } finally {
    canceling = false;
  }
}
