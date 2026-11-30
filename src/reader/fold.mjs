// 折叠（ctx.fold）：按滚动模式与两个折叠模式（图片折叠模式、影音折叠模式）把当前书里要跳过的页折叠起来，规则在 core/fold.mjs；正文里连续的一段折成一行（.fold-row，view.mjs）。
// - 折叠没有独立的状态：滚动模式、两个折叠模式、区段书签（本窗口或别的窗口）变化后重算，结果变了即重排（view.refold，变化发生在视野内时有位移加淡入的过渡），
//   之后派发 ctx.emit('fold')。单文件模式不折叠。重排时（plan）：
//   阅读位置（阅读焦点所在的页，没有时为视窗中线处的页）没被折叠的，保持它在画面上的位置不动（取消折叠时同样）；
//   被折叠了的，定位到其后最近的未折叠的页（没有则取其前最近的；都没有才停在折叠行上）：媒体居中、图片上沿对齐视窗顶，
//   经 ctx.motion.to（带 focus，直接到位：重排自己有过渡）定位并落焦。
//   每本书的结果按页序、规则缓存（页表换了、规则或书签变了即作废），排版时不重算。
// - 折叠行：上下各留 FOLD_PAD 的外边距（core/fold.mjs，经 --fold-pad 交给 fold.css），没有背景与边线；一行紧凑的小图，不换行，放不下的显示「+N」。
//   图片用缩略图缓存（小图的读取队列，imagequeue.mjs imageJob），视频用 ctx.frames 的可见档，音频用它的图（ctx.mediaTile）；
//   只为可见的行、且只为一行放得下的数量读图，宽度变了才重建。
//   不可操作：不挂播放器、不响应中键（不是 .page），点击照常翻屏；悬停该行或键盘聚焦到按钮时最右端显示强调色的「退出折叠」胶囊按钮（图标 + 文字），点击即 exit()。
// - 跳到被折叠的页（书签、缩略图、文件名定位）落在它所在的折叠行上（view.onRow：view.place 与 ctx.motion.to 都经它），不改模式。
// - 折叠块（tile）：缩略图栏（view.mjs 的 .fold-slot）、全屏缩略图（overview-pages.mjs）、书签列表里代表「一段连续被折叠的内容」的一格：
//   一叠错开的小图（最多 3 张）+ 右下角的「×N」，带说明（caption）时下方另有「已折叠」字样；提示为「已折叠 N 个文件」。
// - 滚动模式或任一折叠模式变化（本窗口或别的窗口同步过来的，即任何进入、退出、切换折叠的操作）时停止正在进行的自动滚动；W / S 不受影响。
// - 当前书整本被折叠（从书架打开、书签跨书跳转等强行进入）时，阅读区中央显示说明「内容已被折叠……」与醒目的「退出折叠」按钮（#foldNote），
//   折叠行照常在；折叠退出或换到别的书后消失。原因是排序（开着图片折叠模式、书不是文件名正序，图片区段暂不生效而图片全部折叠）时说明里多一句 ctx.marks.sectionHint(书)。上一本 / 下一本找不到别的书时（其余的书都被整本折叠）：手动的弹确认框是否退出折叠
//   （reader/session.mjs step，文案 foldOthers），自动的（开始自动滚动）只提示 foldNone 并停止。
// 接口 ctx.fold：
// - on：当前是否有折叠规则生效（滚动模式不是混合，或开着任一折叠模式）。
// - hidden(i, 书 = 当前书)：该书第 i 页在当前规则下是否被折叠（单文件模式下恒为假；每本书的结果带缓存）。
// - tile(书, 页序号数组, {n, caption, label}) → 元素（.fold-tile，样式在 fold.css）：建一个折叠块，页序号数组为要显示小图的页（取前 3 个；
//   元素是数字时为「书」的页序号，也可以是 {book, i}，跨书的折叠块（书架书签栏）的页来自不同的书），
//   n 为角标数量（默认为数组长度），caption 为真时带「已折叠」字样，label 替换提示文字（默认「已折叠 N 个文件」）。
//   元素不再使用时调用它的 release()（停止小图的读取）。
// - fits(书)：这本书在当前规则下至少有一页没被折叠（规则不生效时：有页即可）。
// - next(d, 书?)：阅读列表里该书（默认当前书）之后（d = 1）/ 之前（-1）第一本 fits 的书，首尾循环，不含它自己；没有为 null。
//   上一本 / 下一本（session.mjs step）与开始自动滚动（transport.mjs start）用它。
// - exit()：退出折叠：停止自动滚动，滚动模式切回混合，两个折叠模式都关；阅读位置不变。
import { extend } from '../core/lang.mjs';
import { pageKind, at, kindIcon } from '../core/model.mjs';
import { imageSpans } from '../core/engine.mjs';
import { stepWhere } from '../core/reading.mjs';
import { foldOn, keeps, folded, runsOf, fits as anyKept, FOLD_PAD } from '../core/fold.mjs';
import { imageJob, release } from './imagequeue.mjs';
import { pageKey } from './thumbs.mjs';

extend({
  foldExit: ['Exit folding', '退出折叠', '折りたたみを解除', '접기 해제'],
  foldRow: ['{n} files folded', '已折叠 {n} 个文件', '{n} 件を折りたたみ', '{n}개 파일 접힘'],
  foldTile: ['Folded', '已折叠', '折りたたみ', '접힘'],
  // 自动的切书（开始自动滚动时当前书不符合、又没有别的书）找不到书时的提示（reader/transport.mjs）。
  foldNone: [
    'All other books are folded. Exit folding first',
    '其他书均被折叠，请先退出折叠模式',
    '他の本はすべて折りたたまれています。先に折りたたみを解除してください',
    '다른 책은 모두 접혀 있습니다. 먼저 접기를 해제하세요',
  ],
  // 手动切书（上一本 / 下一本）找不到别的书时的确认框（reader/session.mjs step）。
  foldOthers: [
    'The other books are all folded. Exit folding?',
    '其他书的内容均被折叠。是否退出折叠模式？',
    '他の本の内容はすべて折りたたまれています。折りたたみを解除しますか？',
    '다른 책의 내용이 모두 접혀 있습니다. 접기를 해제할까요?',
  ],
  // 当前书整本被折叠时正文中央的说明。
  foldAll: [
    'Everything here is folded. Exit folding or switch books',
    '内容已被折叠，请退出折叠模式或者切换书',
    '内容はすべて折りたたまれています。折りたたみを解除するか、本を切り替えてください',
    '내용이 모두 접혔습니다. 접기를 해제하거나 책을 바꾸세요',
  ],
});
// 折叠行里的小图（与 fold.css 一致）：宽、间距、左右内边距；右端留给「+N」与「退出折叠」按钮（图标 + 文字的胶囊，按最长的语言留宽）。
const CELL = 34,
  GAP = 4,
  PAD = 12,
  TAIL = 40 + 8 + 150;

export function install(ctx) {
  const view = ctx.view;
  view.main.style.setProperty('--fold-pad', FOLD_PAD + 'px');
  let version = 0;
  const cache = new WeakMap();
  const rules = () => ({
    mode: ctx.transport.mode,
    sectionsImage: ctx.transport.sectionsImage,
    sectionsMedia: ctx.transport.sectionsMedia,
  });
  const ruling = (r) => foldOn(r.mode, r.sectionsImage, r.sectionsMedia),
    marking = (r) => r.sectionsImage || r.sectionsMedia;
  // 当前规则下这本书的折叠结果 {hide, runs, sig, fits}；规则不生效时为 null。
  function result(book) {
    const tr = ctx.transport;
    if (!book || !foldOn(tr.mode, tr.sectionsImage, tr.sectionsMedia)) return null; // 每帧都会问（自动滚动的几何），不为它分配对象
    let c = cache.get(book);
    if (c && c.pages === book.pages && c.n === book.pages.length && c.version === version) return c;
    const r = rules();
    let spans = [],
      own = new Set();
    if (marking(r) && ctx.marks) {
      const items = ctx.marks.list(book);
      if (r.sectionsImage) spans = imageSpans(items);
      if (r.sectionsMedia) own = new Set(items.filter((x) => x.live && ctx.marks.isMedia(x.bm)).map((x) => x.i));
    }
    const hide = folded({ kinds: book.pages.map(pageKind), ...r, spans, own }),
      runs = runsOf(hide);
    c = { pages: book.pages, n: book.pages.length, version, hide, runs, sig: runs.join(';'), fits: anyKept(hide) };
    cache.set(book, c);
    return c;
  }
  function fits(book) {
    if (!book?.pages.length) return false;
    const r = rules();
    if (!ruling(r)) return true;
    if (!marking(r)) return book.pages.some((p) => keeps(r.mode, pageKind(p)));
    return result(book).fits;
  }
  const next = (d, book = ctx.current) => stepWhere(ctx.readingList(), book, d, fits, ctx.orderBooks);
  view.hooks.fold = (book) => result(book);
  // ---- 折叠行的内容（view.mjs row 每次重画时调用；宽度没变就不动）。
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
    exit.append(ctx.icon('unfold'), ctx.make('span', null, ctx.t('foldExit')));
    exit.onclick = () => ctx.fold.exit();
    row.setAttribute('aria-label', ctx.fmt('foldRow', { n }));
    row.replaceChildren(strip, more, exit);
  };
  // ---- 缩略图栏里的折叠块（view.mjs 的 .fold-slot）：书或段变了才重建。
  view.hooks.tile = (slot, book, a, b) => {
    if (slot.mvBook === book && slot.firstChild) return;
    slot.firstChild?.release?.();
    slot.mvBook = book;
    const pages = [];
    for (let j = a; j < b && pages.length < 3; j++) pages.push(j);
    slot.replaceChildren(tile(book, pages, { n: b - a }));
  };
  // 折叠块（见文件开头）：小图与折叠行同一套（cell），叠放的次序由 --k 决定（0 在最上面）。
  function tile(book, pages, { n = pages.length, caption = false, label } = {}) {
    const el = ctx.make('div', 'fold-tile' + (caption ? ' caption' : '')),
      stack = ctx.make('div', 'fold-stack'),
      shown = pages
        .slice(0, 3)
        .map((j) => (typeof j === 'number' ? { book, i: j } : j))
        .filter((p) => p.book?.pages[p.i]),
      text = label ?? ctx.fmt('foldRow', { n });
    stack.style.setProperty('--m', shown.length);
    for (const [k, p] of shown.entries()) {
      const c = cell(p.book, p.book.pages[p.i]);
      c.style.setProperty('--k', k);
      stack.append(c);
    }
    el.append(stack, ctx.make('span', 'fold-count', '×' + n));
    if (caption) el.append(ctx.make('span', 'fold-caption', ctx.t('foldTile')));
    el.title = text;
    el.setAttribute('aria-label', text);
    el.release = () => {
      for (const c of el.querySelectorAll('.fold-cell')) release(c);
    };
    return el;
  }
  function cell(book, page) {
    const c = ctx.make('div', 'fold-cell'),
      kind = pageKind(page);
    c.dataset.kind = kind;
    if (kind === 'image') {
      imageJob(
        c,
        () => view.hooks.file(book, page),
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
  // 重排的锚点：阅读位置（view.anchor）。折叠后的内容不满一屏时视窗停在书首、阅读位置为空：取阅读焦点（ctx.media.focus，
  // 落焦的那一页，如刚跳到、正在播放的媒体），没有时取视窗中线处（夹在内容之内）的页。
  function anchorNow() {
    const a = view.anchor();
    if (a || !view.folded || !ctx.current) return a;
    const f = ctx.media.focus();
    if (f?.book === ctx.current && f.page && !view.folded.hide[f.i]) return { name: f.page.name, f: 0.5 };
    const s = view.panes[0].starts;
    if (s.length !== ctx.current.pages.length + 1) return null;
    const { i, f: y } = at(s, Math.min(view.top + view.main.clientHeight / 2, s.at(-1) - 0.5));
    return { name: ctx.current.pages[i].name, f: y };
  }
  // 这次重排的锚点与落点（见文件开头）：{anchor, land?, image?}。在新的规则已生效（version 已变）、正文还是旧排版时调用。
  function plan() {
    const book = ctx.current;
    if (!book || view.single) return {};
    const old = view.folded,
      s = view.panes[0].starts,
      n = book.pages.length,
      focus = ctx.media.focus();
    let anchor, i;
    if (focus?.book === book && focus.i >= 0 && !old?.hide[focus.i] && s.length === n + 1) {
      i = focus.i;
      const h = s[i + 1] - s[i];
      anchor = { name: book.pages[i].name, f: h ? (view.top + view.main.clientHeight / 2 - s[i]) / h : 0.5 };
    } else {
      anchor = anchorNow();
      i = anchor ? book.pages.findIndex((p) => p.name === anchor.name) : -1;
    }
    const next = view.hooks.fold(book);
    if (i < 0 || !next?.hide[i]) return { anchor };
    let j = i + 1;
    while (j < n && next.hide[j]) j++;
    if (j >= n) for (j = i - 1; j >= 0 && next.hide[j];) j--;
    if (j < 0) return { anchor };
    return { anchor: { name: book.pages[j].name, f: 0.5 }, land: j, image: pageKind(book.pages[j]) === 'image' };
  }
  // ---- 规则变化：同一任务里的几处变化（exit 同时改模式与两个开关）合并成一次重排。
  let queued = false;
  function refresh() {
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
          : () =>
              ctx.motion.to(p.image ? view.panes[0].starts[j] : { i: j, f: 0.5 }, {
                focus: j,
                instant: true,
                owner: 'fold',
              }),
      );
      ctx.emit('fold');
    });
  }
  ctx.on('transport', (field) => {
    if (field === 'mode' || field === 'sectionsImage' || field === 'sectionsMedia') {
      // 进入、退出、切换折叠即停止自动滚动（W / S 不在 running 里，不受影响）。
      if (ctx.transport.running) ctx.transport.stop();
      refresh();
    } else if (field === 'single') refresh();
  });
  const marked = (book) => {
    if (!marking(rules())) return void version++;
    if (book === ctx.current) refresh();
    else version++;
  };
  ctx.on('marks', marked);
  // ---- 整本被折叠时的说明（见文件开头）：挂在 body 上、位于阅读区中央，不随正文滚动。
  const note = ctx.make('div', 'fold-note'),
    noteText = ctx.make('p', 'fold-note-text'),
    noteHint = ctx.make('p', 'fold-note-hint'),
    noteExit = ctx.make('button', 'fold-note-exit');
  noteExit.onclick = () => ctx.fold.exit();
  note.id = 'foldNote';
  note.hidden = true;
  note.setAttribute('role', 'status');
  note.append(noteText, noteHint, noteExit);
  document.body.append(note);
  function noted() {
    const book = ctx.current,
      on = !!book?.pages.length && !view.single && ruling(rules()) && !fits(book);
    if (on) {
      noteText.textContent = ctx.t('foldAll');
      // 整本被折叠的原因是排序时多一句说明：开着图片折叠模式、书有图片而排序不是文件名正序（图片区段暂不生效，图片全部折叠）。
      const why =
        ctx.transport.sectionsImage && book.pages.some((p) => pageKind(p) === 'image')
          ? (ctx.marks?.sectionHint(book) ?? '')
          : '';
      noteHint.textContent = why;
      noteHint.hidden = !why;
      noteExit.replaceChildren(ctx.icon('unfold'), ctx.make('span', null, ctx.t('foldExit')));
    }
    note.hidden = !on;
  }
  for (const type of ['fold', 'select', 'books', 'lang']) ctx.on(type, () => queueMicrotask(noted));
  ctx.on('transport', (field) => field === 'single' && queueMicrotask(noted));
  ctx.on('synced', (book, keys) => keys?.includes?.('bookmarks') && marked(book));
  ctx.fold = {
    get on() {
      return ruling(rules());
    },
    hidden: (i, book = ctx.current) => !view.single && !!result(book)?.hide[i],
    fits,
    next,
    tile,
    exit() {
      const tr = ctx.transport;
      if (tr.running) tr.stop();
      tr.setMode('mixed');
      tr.setSectionsImage(false);
      tr.setSectionsMedia(false);
    },
  };
}
