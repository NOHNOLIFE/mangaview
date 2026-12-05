// 折叠（ctx.fold）：按滚动模式隐藏当前书不匹配的页并缓存结果，负责折叠行、折叠块及重排定位。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Page, ReadingAnchor } from '../types/model.ts';
import type { PlayMode } from '../types/prefs.ts';
import type { FoldResult, FoldTextKey, FoldTileElement, FoldTileEntry, FoldTileOptions } from './types.ts';
import { extend } from '../core/lang.ts';
import { pageKind, at, kindIcon } from '../core/model.ts';
import { stepWhere } from '../core/reading.ts';
import { foldOn, keeps, folded, runsOf, fits as anyKept, FOLD_PAD } from '../core/fold.ts';
import { imageJob, release } from './imagequeue.ts';
import { pageKey } from './thumbs.ts';
import { tileRoot as makeTileRoot, slot as tileSlot, chip as makeChip, nameBar as makeNameBar } from '../ui/tilekit.ts';

interface FoldCache extends FoldResult {
  pages: Page[];
  n: number;
  version: number;
  mode: PlayMode;
}
interface FoldPlan {
  anchor?: ReadingAnchor | null;
  land?: number;
  image?: boolean;
}

extend({
  foldExitImage: ['Exit Image mode', '退出图片模式', '画像モードを終了', '이미지 모드 종료'],
  foldExitMedia: ['Exit Media mode', '退出影音模式', 'メディアモードを終了', '미디어 모드 종료'],
  foldRow: ['{n} files folded', '已折叠 {n} 个文件', '{n} 件を折りたたみ', '{n}개 파일 접힘'],
  foldTile: ['Folded', '已折叠', '折りたたみ', '접힘'],
  foldNoneImage: [
    'All other books are folded. Exit Image mode first',
    '其他书均被折叠，请先退出图片模式',
    '他の本はすべて折りたたまれています。先に画像モードを終了してください',
    '다른 책은 모두 접혀 있습니다. 먼저 이미지 모드를 종료하세요',
  ],
  foldNoneMedia: [
    'All other books are folded. Exit Media mode first',
    '其他书均被折叠，请先退出影音模式',
    '他の本はすべて折りたたまれています。先にメディアモードを終了してください',
    '다른 책은 모두 접혀 있습니다. 먼저 미디어 모드를 종료하세요',
  ],
  foldOthersImage: [
    'The other books are all folded. Exit Image mode?',
    '其他书的内容均被折叠。是否退出图片模式？',
    '他の本の内容はすべて折りたたまれています。画像モードを終了しますか？',
    '다른 책의 내용이 모두 접혀 있습니다. 이미지 모드를 종료할까요?',
  ],
  foldOthersMedia: [
    'The other books are all folded. Exit Media mode?',
    '其他书的内容均被折叠。是否退出影音模式？',
    '他の本の内容はすべて折りたたまれています。メディアモードを終了しますか？',
    '다른 책의 내용이 모두 접혀 있습니다. 미디어 모드를 종료할까요?',
  ],
  foldAllImage: [
    'Everything here is folded. Exit Image mode or switch books',
    '内容已被折叠，请退出图片模式或切换书',
    'すべて折りたたまれています。画像モードを終了するか、本を切り替えてください',
    '내용이 모두 접혔습니다. 이미지 모드를 종료하거나 책을 바꾸세요',
  ],
  foldAllMedia: [
    'Everything here is folded. Exit Media mode or switch books',
    '内容已被折叠，请退出影音模式或切换书',
    'すべて折りたたまれています。メディアモードを終了するか、本を切り替えてください',
    '내용이 모두 접혔습니다. 미디어 모드를 종료하거나 책을 바꾸세요',
  ],
});
// 字面量写全，便于文案检查按字符串找引用；TAIL 按最长语言（日文「メディアモードを終了」）留宽，与 fold.css 一致。
const TEXT: Record<'comic' | 'media', Record<FoldTextKey, string>> = {
  comic: { exit: 'foldExitImage', none: 'foldNoneImage', others: 'foldOthersImage', all: 'foldAllImage' },
  media: { exit: 'foldExitMedia', none: 'foldNoneMedia', others: 'foldOthersMedia', all: 'foldAllMedia' },
};
const CELL = 34,
  GAP = 4,
  PAD = 12,
  TAIL = 40 + 8 + 190;

export function install(ctx: Ctx): void {
  const view = ctx.view;
  view.main.style.setProperty('--fold-pad', FOLD_PAD + 'px');
  let version = 0;
  const cache = new WeakMap<Book, FoldCache>();
  const ruling = (): boolean => foldOn(ctx.transport.mode);
  function result(book: Book | null | undefined): FoldCache | null {
    const mode = ctx.transport.mode;
    if (!book || !foldOn(mode)) return null; // 每帧都会问（自动滚动的几何），不为它分配对象
    let c = cache.get(book);
    if (c && c.pages === book.pages && c.n === book.pages.length && c.version === version && c.mode === mode) return c;
    const hide = folded({ kinds: book.pages.map(pageKind), mode }),
      runs = runsOf(hide);
    c = {
      pages: book.pages,
      n: book.pages.length,
      version,
      mode,
      hide,
      runs,
      sig: runs.join(';'),
      fits: anyKept(hide),
    };
    cache.set(book, c);
    return c;
  }
  function fits(book: Book | null | undefined): boolean {
    if (!book?.pages.length) return false;
    const mode = ctx.transport.mode;
    return !foldOn(mode) || book.pages.some((p) => keeps(mode, pageKind(p)));
  }
  const text = (key: FoldTextKey): string => ctx.t(TEXT[ctx.transport.mode === 'comic' ? 'comic' : 'media'][key]);
  const next = (d: number, book: Book | null = ctx.current): Book | null =>
    stepWhere(ctx.readingList(), book, d, fits, ctx.orderBooks);
  view.hooks.fold = (book) => result(book);
  view.hooks.row = (row, book, a, b, visible) => {
    const W = view.main.clientWidth;
    if ((!visible && row.mvW == null) || (row.mvW === W && row.mvBook === book)) return;
    for (const c of row.querySelectorAll('.fold-cell')) release(c);
    row.mvW = W;
    row.mvBook = book;
    const n = b - a,
      room = Math.max(1, Math.floor((W - 2 * PAD - TAIL + GAP) / (CELL + GAP))),
      shown = Math.min(n, room),
      strip = ctx.make('div', 'fold-cells');
    for (let j = a; j < a + shown; j++) strip.append(cell(book, book.pages[j]));
    const more = ctx.make('span', 'fold-more', n > shown ? '+' + (n - shown) : '');
    const exit = ctx.make('button', 'fold-exit');
    exit.dataset.nodrag = '';
    exit.append(ctx.icon('unfold'), ctx.make('span', undefined, text('exit')));
    exit.onclick = () => ctx.fold.exit();
    row.setAttribute('aria-label', ctx.fmt('foldRow', { n }));
    row.replaceChildren(strip, more, exit);
  };
  view.hooks.tile = (slotEl, book, a, b) => {
    if (slotEl.mvBook === book && slotEl.firstChild) return;
    const prev = slotEl.firstChild as (ChildNode & { release?: () => void }) | null;
    prev?.release?.();
    slotEl.mvBook = book;
    const pages: number[] = [];
    for (let j = a; j < b && pages.length < 3; j++) pages.push(j);
    slotEl.replaceChildren(tile(book, pages, { n: b - a }));
  };
  function tile(
    book: Book | null,
    pages: readonly FoldTileEntry[],
    { n = pages.length, caption = false, label }: FoldTileOptions = {},
  ): FoldTileElement {
    const el = makeTileRoot(ctx.make('div', 'fold-tile' + (caption ? ' caption' : '')), {
        kind: 'fold',
        profile: 'lite',
      }) as FoldTileElement,
      stack = ctx.make('div', 'fold-stack'),
      shown = pages
        .slice(0, 3)
        .map((j) => (typeof j === 'number' ? { book, i: j } : j))
        .filter((p): p is { book: Book; i: number } => !!p.book?.pages[p.i]),
      tip = label ?? ctx.fmt('foldRow', { n });
    stack.style.setProperty('--m', String(shown.length));
    for (const [k, p] of shown.entries()) {
      const c = cell(p.book, p.book.pages[p.i]);
      c.style.setProperty('--k', String(k));
      stack.append(c);
    }
    tileSlot(el, 'bk').append(stack);
    const count = makeChip(null, '×' + n);
    count.classList.add('fold-count');
    tileSlot(el, 'bl').append(count);
    // 「已折叠」只在 l 档显示（列表的档位在 data-tier 上，样式按它隐藏）；常驻，角标在它上方。
    if (caption) makeNameBar(el, { main: ctx.t('foldTile'), when: 'on', min: 'l' })?.classList.add('fold-caption');
    el.title = tip;
    el.setAttribute('aria-label', tip);
    el.release = () => {
      for (const c of el.querySelectorAll('.fold-cell')) release(c);
    };
    return el;
  }
  function cell(book: Book, page: Page): HTMLDivElement {
    const c = ctx.make('div', 'fold-cell'),
      kind = pageKind(page);
    c.dataset.kind = kind;
    if (kind === 'image') {
      imageJob(
        c,
        (variant) => view.hooks.image(book, page, { variant }),
        9,
        true,
        null,
        () => c.classList.add('failed'),
        pageKey(book, page),
      );
    } else {
      c.append(ctx.mediaTile(page, book) ?? ctx.icon(kindIcon(kind)));
      if (kind === 'video') ctx.frames.show(c, book, page, true);
    }
    return c;
  }
  // 内容不满一屏时 view.anchor() 为空，回退到阅读焦点或视窗中线处的页
  function anchorNow(): ReadingAnchor | null {
    const a = view.anchor();
    if (a || !view.folded || !ctx.current) return a;
    const f = ctx.media.focus();
    if (f?.book === ctx.current && f.page && !view.folded.hide[f.i]) return { name: f.page.name, f: 0.5 };
    const s = view.panes[0].starts;
    if (s.length !== ctx.current.pages.length + 1) return null;
    const { i, f: y } = at(s, Math.min(view.top + view.main.clientHeight / 2, (s.at(-1) ?? 0) - 0.5));
    return { name: ctx.current.pages[i].name, f: y };
  }
  function plan(): FoldPlan {
    const book = ctx.current;
    if (!book || view.single) return {};
    const old = view.folded,
      s = view.panes[0].starts,
      n = book.pages.length,
      focus = ctx.media.focus();
    let anchor: ReadingAnchor | null, i: number;
    if (focus?.book === book && focus.i >= 0 && !old?.hide[focus.i] && s.length === n + 1) {
      i = focus.i;
      const h = s[i + 1] - s[i];
      anchor = { name: book.pages[i].name, f: h ? (view.top + view.main.clientHeight / 2 - s[i]) / h : 0.5 };
    } else {
      const now = (anchor = anchorNow());
      i = now ? book.pages.findIndex((p) => p.name === now.name) : -1;
    }
    const next = view.hooks.fold?.(book) ?? null;
    if (i < 0 || !next?.hide[i]) return { anchor };
    let j = i + 1;
    while (j < n && next.hide[j]) j++;
    if (j >= n) for (j = i - 1; j >= 0 && next.hide[j];) j--;
    if (j < 0) return { anchor };
    return { anchor: { name: book.pages[j].name, f: 0.5 }, land: j, image: pageKind(book.pages[j]) === 'image' };
  }
  // 合并同一任务里的多次规则变化，只重排一次。
  let queued = false;
  function refresh(): void {
    version++;
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      const p = plan(),
        j = p.land;
      // 落到新位置经运动器（直接到位：重排自己有位移加淡入的过渡），带 focus 即落焦。
      view.refold(
        p.anchor,
        j == null
          ? null
          : () => {
              ctx.motion.to(p.image ? view.panes[0].starts[j] : { i: j, f: 0.5 }, {
                focus: j,
                instant: true,
                owner: 'fold',
              });
            },
      );
      ctx.emit('fold');
    });
  }
  ctx.on('transport', (field) => {
    if (field === 'mode') {
      // 进入、退出、切换折叠即停止自动滚动（W / S 不在 running 里，不受影响）。
      if (ctx.transport.running) ctx.transport.stop();
      refresh();
    } else if (field === 'single') refresh();
  });
  const note = ctx.make('div', 'fold-note'),
    noteText = ctx.make('p', 'fold-note-text'),
    noteExit = ctx.make('button', 'fold-note-exit');
  noteExit.onclick = () => ctx.fold.exit();
  note.id = 'foldNote';
  note.hidden = true;
  note.setAttribute('role', 'status');
  note.append(noteText, noteExit);
  document.body.append(note);
  function noted(): void {
    const book = ctx.current,
      on = !!book?.pages.length && !view.single && ruling() && !fits(book);
    if (on) {
      noteText.textContent = text('all');
      noteExit.replaceChildren(ctx.icon('unfold'), ctx.make('span', undefined, text('exit')));
    }
    note.hidden = !on;
  }
  for (const type of ['fold', 'select', 'books', 'lang'] as const) ctx.on(type, () => queueMicrotask(noted));
  ctx.on('transport', (field) => {
    if (field === 'single') queueMicrotask(noted);
  });
  ctx.fold = {
    get on() {
      return ruling();
    },
    hidden: (i, book = ctx.current) => !view.single && !!result(book)?.hide[i],
    fits,
    next,
    tile,
    text,
    exit() {
      const tr = ctx.transport;
      if (tr.running) tr.stop();
      tr.setMode('mixed');
    },
  };
}
