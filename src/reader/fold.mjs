// 折叠（ctx.fold）：按滚动模式与两个区段开关（图片区段、音视频区段）把当前书里要跳过的页折叠起来，规则在 core/fold.mjs；正文里连续的一段折成一行（.fold-row，view.mjs）。
// - 折叠没有独立的状态：模式、区段开关、区段书签（本窗口或别的窗口）变化后重算，结果变了即重排（view.refold，变化发生在视野内时有位移加淡入的过渡），
//   之后派发 ctx.emit('fold')。单文件模式不折叠。重排时（plan）：
//   阅读位置（阅读焦点所在的页，没有时为视窗中线处的页）没被折叠的，保持它在画面上的位置不动（取消折叠时同样）；
//   被折叠了的，定位到其后最近的未折叠的页（没有则取其前最近的；都没有才停在折叠行上）：媒体居中、图片上沿对齐视窗顶，
//   经 ctx.motion.to（带 focus，直接到位：重排自己有过渡）定位并落焦。
//   每本书的结果按页序、规则缓存（页表换了、规则或书签变了即作废），排版时不重算。
// - 折叠行：一行紧凑的小图，不换行，放不下的显示「+N」。图片用缩略图缓存（小图的读取队列，view.mjs imageJob），视频用 ctx.frames 的可见档，
//   音频用它的图（ctx.mediaTile）；只为可见的行、且只为一行放得下的数量读图，宽度变了才重建。
//   不可操作：不挂播放器、不响应中键（不是 .page），点击照常翻屏；悬停该行或键盘聚焦到按钮时最右端显示「退出折叠」按钮，点击即 exit()。
// - 跳到被折叠的页（书签、缩略图、文件名定位）落在它所在的折叠行上（view.onRow：view.place 与 ctx.motion.to 都经它），不改模式。缩略图栏照常显示全部页，被折叠的变暗。
// 接口 ctx.fold：
// - on：当前是否有折叠规则生效（滚动模式不是混合，或任一区段开关开着）。
// - hidden(i)：当前书第 i 页是否被折叠（单文件模式下恒为假）。
// - fits(书)：这本书在当前规则下至少有一页没被折叠（规则不生效时：有页即可）。
// - next(d, 书?)：阅读列表里该书（默认当前书）之后（d = 1）/ 之前（-1）第一本 fits 的书，首尾循环，不含它自己；没有为 null。
//   上一本 / 下一本（session.mjs step）与开始自动滚动（transport.mjs start）用它。
// - exit()：退出折叠：停止自动滚动，滚动模式切回混合，两个区段开关都关；阅读位置不变。
import { extend } from '../core/lang.mjs';
import { pageKind, at } from '../core/model.mjs';
import { imageSpans } from '../core/engine.mjs';
import { stepWhere } from '../core/reading.mjs';
import { foldOn, keeps, folded, runsOf, fits as anyKept } from '../core/fold.mjs';
import { addIcons } from '../ui/icons.mjs';
import { imageJob, release } from './view.mjs';
import { pageKey } from './thumbs.mjs';

extend({
  foldExit: ['Exit folding', '退出折叠', '折りたたみを解除', '접기 해제'],
  foldRow: ['{n} files folded', '已折叠 {n} 个文件', '{n} 件を折りたたみ', '{n}개 파일 접힘'],
  foldNone: [
    'No books match the current scroll mode',
    '没有符合要求的书籍',
    '条件に合う本がありません',
    '조건에 맞는 책이 없습니다',
  ],
});
// 折叠行里的小图（与 fold.css 一致）：宽、间距、左右内边距；右端留给「+N」与「退出折叠」按钮。
const CELL = 34,
  GAP = 4,
  PAD = 12,
  TAIL = 40 + 36;

export function install(ctx) {
  addIcons({ unfold: '<path d="M12 3v6M9 6l3 3 3-3M12 21v-6M9 18l3-3 3 3M4 12h16"/>' });
  const view = ctx.view;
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
    const r = rules();
    if (!book || !ruling(r)) return null;
    let c = cache.get(book);
    if (c && c.pages === book.pages && c.n === book.pages.length && c.version === version) return c;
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
    const exit = ctx.iconButton('unfold', ctx.t('foldExit'), () => ctx.fold.exit(), 'fold-exit');
    exit.dataset.nodrag = '';
    row.setAttribute('aria-label', ctx.fmt('foldRow', { n }));
    row.replaceChildren(strip, more, exit);
  };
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
      c.append(ctx.mediaTile?.(page) ?? ctx.icon(kind === 'video' ? 'film' : 'music'));
      if (kind === 'video') ctx.frames?.show?.(c, book, page, true);
    }
    return c;
  }
  // 重排的锚点：阅读位置（view.anchor）。折叠后的内容不满一屏时视窗停在书首、阅读位置为空：取阅读焦点（ctx.media.focus，
  // 落焦的那一页，如刚跳到、正在播放的媒体），没有时取视窗中线处（夹在内容之内）的页。
  function anchorNow() {
    const a = view.anchor();
    if (a || !view.folded || !ctx.current) return a;
    const f = ctx.media?.focus?.();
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
      focus = ctx.media?.focus?.();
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
    if (field === 'mode' || field === 'sectionsImage' || field === 'sectionsMedia' || field === 'single') refresh();
  });
  const marked = (book) => {
    if (!marking(rules())) return void version++;
    if (book === ctx.current) refresh();
    else version++;
  };
  ctx.on('marks', marked);
  ctx.on('synced', (book, keys) => keys?.includes?.('bookmarks') && marked(book));
  ctx.fold = {
    get on() {
      return ruling(rules());
    },
    hidden: (i) => !view.single && !!result(ctx.current)?.hide[i],
    fits,
    next,
    exit() {
      const tr = ctx.transport;
      if (tr.running) tr.stop();
      tr.setMode('mixed');
      tr.setSectionsImage(false);
      tr.setSectionsMedia(false);
    },
  };
}
