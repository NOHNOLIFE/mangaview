// 打开书延迟加载弹窗（挂在最上层模态框或 body 的 top-layer popover）。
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

const DELAY = 300, // 超过 DELAY 仍未出首屏才弹出，避免快加载闪烁
  POLL = 100;
interface Watch {
  book: Book;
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
const anyShown = (): boolean => [...view.panes[0].slots.values()].some((n) => !!n.querySelector(':scope > img'));

export const pageSpinner = (): HTMLElement => spinner({ text: t('loadBookLoading') });

export function install(v: ReaderView, onCancel: (prev: Book | null) => void): void {
  view = v;
  back = onCancel;
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !isOpen()) return;
      e.preventDefault(); // 阻止开着的模态对话框一并收到关闭请求
      e.stopImmediatePropagation();
      cancel();
    },
    true,
  );
}

export function opening(book: Book | null, prev: Book | null): void {
  const was = cur;
  // 上一本尚未出首屏又切书：取消时回退到更早那本。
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
  // 放进最上层模态对话框（模态框外不可点），对话框关闭或切换时重新挂靠。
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
