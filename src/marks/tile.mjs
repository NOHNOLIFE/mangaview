import { isMedia, key, endKey, pageOf } from './list.mjs';
import { nameStrip, fileStrip } from '../media/art.mjs';
import { midName } from '../ui/names.mjs';
import { shownName, stem } from '../core/model.mjs';
import { setLabel } from '../ui/dom.mjs';
// 书签列表项的绘制（书签面板与书架书签栏共用，全屏书架书签、设置封面用其中的格子内容）：缩略图格子（画面、文件名条、书签名与类型角标、区段标记）、
// 区段的起点与区段书签两项、成对高亮、显示比例，以及列表复用格子用的内容签名（tileSig）。列表只为可见范围建格子（ui/vgrid.mjs）。
// 折叠块（三个书签列表共用）：所在页被折叠的书签（hides），同一本书里连续的一串在列表里合成一项（list.mjs 的 folds；书架书签栏可跨书，crossFolds），
// 画成 reader/fold.mjs 的 ctx.fold.tile（一叠小图 + 数量角标；全屏书签另带「已折叠」字样），外面套一层列表自己的项（foldItem）。
// 列表里它是独占一行的矮横条（core/tilegrid.mjs 的 band，高度见 list.mjs 的 FOLD_TILE），点击跳到这一串的第一个书签（正文落在对应的折叠行上）。
export function install(ctx, S) {
  const { main, t, fmt, make, icon } = ctx;
  // 格子里的内容（书签列表、全屏书架书签、设置封面共用）：画面或媒体占位、媒体的文件名条与书签名 / 类型角标一行、生效区段的起点 / 区段书签标记。
  // holder 为格子，img 为其中的 <img>，end：区段书签那一项。
  function face(holder, img, book, x, end = false) {
    S.paint(holder, img, book, x, end);
    if (isMedia(end ? x.bm.end : x.bm)) fileLine(holder, book, x, end);
    if (x.bm.end && x.live) holder.append(markIcon(end ? 'end' : 'start'));
    named(holder, book, x.bm);
  }
  // 视频、音频书签的文字布局与缩略图里的音频相同：最底下是文件名条（art.mjs fileStrip，与缩略图同一段代码与样式：不带扩展名，过长省略中间；
  // 完整的文件名在读屏说明与文件详情框里），
  // 其上一行左端是书签名（.bm-name，过长省略末尾），右端是类型角标（图标 + 时间点，位置与样式同缩略图的角标）。
  // 文件已不存在的书签用书签记下的页名。读屏的文件名与名称在项的 aria-label 里（names.mjs where）。
  function fileLine(holder, book, x, end) {
    const m = end ? x.bm.end : x.bm,
      i = end ? x.e : x.i,
      page = i >= 0 ? book.pages[i] : null,
      row = make('span', 'bm-row');
    fileStrip(ctx, holder, midName(stem(page ? shownName(page) : m.page)));
    row.setAttribute('aria-hidden', 'true');
    row.append(make('span', 'bm-name'), S.mediaBadge(book, x, end));
    holder.append(row);
  }
  // 书签名（读屏已在 aria-label 里）：媒体书签都有名称，在文件名条上方那一行的左端；图片书签只在改过名时显示，是下沿的名称条（nameStrip）。
  // 改名后原地更新。区段的两项显示同一个名称。
  function named(holder, book, bm) {
    const row = holder.querySelector(':scope>.bm-row');
    if (row) row.firstChild.textContent = S.name(book, bm);
    else nameStrip(ctx, holder, S.name(book, bm));
  }
  // 一项一格，大小相同：缩略图、铅笔（重命名）与删除按钮。区段的起点和区段书签（end，data-end）各是一项，按位置排在列表里（list.mjs 的 entries），
  // 生效时各带一个互相呼应的区段标记（.sec-start / .sec-end）；区段书签那一项的删除按钮只删区段书签（起点变回普通书签）。
  // 区段暂不生效时（页序改变使区段书签排到起点前）区段书签那一项变灰（.off）、两项都不画标记，起点按普通书签显示，数据保留。
  // 页已不存在的项（.gone）不能跳转，仍可删除。媒体书签悬停 / 聚焦时显示文件详情框（filecard.mjs，由列表接上），不设 title；图片书签的提示是它的名称。
  function tile(book, x, withBook = false, end = false) {
    const gone = (end ? x.e : x.i) < 0,
      item = make(
        'div',
        'bm-item' +
          (gone ? ' gone' : '') +
          (x.live ? (end ? ' sec-end' : ' sec-start') : '') +
          (end && !x.live ? ' off' : ''),
      ),
      thumb = make('span', 'bm-thumb'),
      img = make('img');
    item.dataset.id = x.bm.id;
    if (end) item.dataset.end = '';
    item.setAttribute('aria-label', labelOf(book, x, withBook, end));
    item._tk = end ? endKey(book, x.bm) : key(book, x.bm); // 缩略图的键：缩略图换了时列表据此重建这一格
    const name = S.name(book, x.bm);
    if (name && !isMedia(x.bm)) item.title = name;
    img.alt = '';
    img.draggable = false;
    thumb.append(img);
    face(thumb, img, book, x, end);
    item.append(
      thumb,
      button('bm-ren', t('bmRename'), () => S.editItem(item)),
      end
        ? button('bm-del', t('secDelete'), () => S.dropEnd(book, x.bm))
        : button('bm-del', t('bmDelete'), () => S.drop(book, x.bm)),
    );
    item._bare = true;
    return item;
  }
  // 铅笔 / 删除按钮：按钮一开始就在（可聚焦、读屏名称齐全），图标等这一格第一次悬停或聚焦时才画（arm）——它们平时不显示，
  // 列表滚动时每格少建两个图标（svg use），快速滚动不掉帧。
  function button(cls, label, action) {
    const b = make('button', 'icon-btn ' + cls);
    setLabel(b, label);
    b.onclick = ctx.safe(action);
    return b;
  }
  function arm(item) {
    if (!item?._bare) return;
    item._bare = false;
    for (const b of item.querySelectorAll(':scope>.bm-ren,:scope>.bm-del'))
      b.append(icon(b.classList.contains('bm-ren') ? 'pencil' : 'close'));
  }
  function labelOf(book, x, withBook, end) {
    const label = end
      ? t('secEnd') + ' · ' + S.where(book, x, true)
      : S.where(book, x) + (x.bm.end ? ' · ' + t('secStart') : '');
    return withBook ? ctx.title(book) + ' · ' + label : label;
  }
  // 格子内容的签名：页序、区段状态、读屏说明（含位置、名称、书名）、名称变了才重建这一格，否则列表重画时原样保留（已加载的图不闪）。
  const tileSig = (book, x, withBook = false, end = false) =>
    JSON.stringify([x.i, x.e, x.live, end, labelOf(book, x, withBook, end), S.name(book, x.bm)]);
  const markIcon = (kind) => {
    const el = make('span', 'bm-mk ' + kind);
    el.append(icon(kind === 'start' ? 'bm-start' : 'bm-end'));
    return el;
  };
  // 成对高亮：悬停或聚焦生效区段的起点或区段书签，两项一起以区段配色高亮（.mate）。box 为列表容器，sel 为项的选择器。
  // 返回 set(项)，供列表自己管理选中项时调用（全屏书架书签的键盘选中）；set.apply(项) 给之后才建出的格子（滚入可见范围）补上高亮。
  function mates(box, sel = '.bm-item') {
    let hot = null;
    const set = (el) => {
      const id = el && (el.classList.contains('sec-start') || el.classList.contains('sec-end')) ? el.dataset.id : null;
      if (id === hot) return;
      hot = id;
      for (const e of box.querySelectorAll(sel + '.mate')) e.classList.remove('mate');
      if (id) for (const e of box.querySelectorAll(sel + '[data-id="' + CSS.escape(id) + '"]')) e.classList.add('mate');
    };
    box.addEventListener('pointerover', (e) => {
      arm(e.target.closest('.bm-item'));
      set(e.target.closest(sel));
    });
    box.addEventListener('pointerleave', () =>
      set(box.contains(document.activeElement) ? document.activeElement.closest(sel) : null),
    );
    box.addEventListener('focusin', (e) => {
      arm(e.target.closest('.bm-item'));
      set(e.target.closest(sel));
    });
    box.addEventListener('focusout', (e) => {
      if (!box.contains(e.relatedTarget)) set(box.matches(':hover') ? box.querySelector(sel + ':hover') : null);
    });
    set.apply = (el) => el.classList.toggle('mate', !!hot && el.dataset.id === hot);
    return set;
  }
  // 列表里的一项（元素 el 或它里面的元素）→ {item, book, bm, id, end, gone}：书架书签栏的项在各书的分组（.sm-book）里，书签面板的是当前书；
  // 折叠块自带书（data-book：它第一个书签所在的书，跨书折叠块不属于任何分组）；
  // end：区段书签那一项（折叠块是这一串第一个书签的那一项）；gone：所在页已不存在；不在项里为 null，书签已不存在时 bm 为空。
  // 书签列表里的点击、F2 重命名、文件详情框都经它找到书与书签。
  function itemOf(el) {
    const item = el.closest?.('.bm-item,.bm-fold');
    if (!item) return null;
    const group = item.closest('.sm-book'),
      book = item.dataset.book
        ? ctx.books.get(item.dataset.book)
        : group
          ? ctx.books.get(group.dataset.book)
          : ctx.current,
      bm = book?.bookmarks?.find((b) => b.id === item.dataset.id);
    return { item, book, bm, id: item.dataset.id, end: 'end' in item.dataset, gone: item.classList.contains('gone') };
  }
  // 列表（书签面板、书架书签栏）：区段两项的成对高亮；视频、音频书签悬停 / 聚焦时显示文件详情框（filecard.mjs），区段书签那一项是区段书签那一端。
  // opts 原样交给 fileCard.attach（如 ready：浮出的面板淡入完成后才弹）。返回成对高亮的 set（见 mates）。
  function cards(box, opts) {
    const mate = mates(box);
    ctx.fileCard.attach(
      box,
      (target) => {
        const it = itemOf(target);
        if (!it?.bm || !it.item.classList.contains('bm-item') || !box.contains(it.item)) return null;
        const { item, book, bm } = it,
          end = it.end && !!bm.end,
          m = end ? bm.end : bm;
        if (!isMedia(m)) return null;
        const page = book.pages.find((p) => p.name === m.page);
        return page ? { el: item, book, page, mark: { id: bm.id, end } } : null;
      },
      opts,
    );
    return mate;
  }
  // 缩略图按视口形状截取；格子的比例限制在 3:4 ~ 4:3，避免窄窗口或宽屏下变成长条。书签图在格子里完整显示（contain，与缩略图一致，
  // 同样宽度下画面大小相当），比例不同时留边；全屏书签的「填充」模式才裁切（overview.css）。
  const ratio = () => String(Math.min(4 / 3, Math.max(3 / 4, main.clientWidth / Math.max(1, main.clientHeight))));
  // 这本书里所在页被折叠的项：返回判断函数（列表的项 → 是否被折叠），没有折叠时为 null（列表照常逐项显示）。
  // 用 ctx.fold.hidden(i, book)（reader/fold.mjs，任意一本书）；所在页已不存在的项不折叠。
  function hides(book) {
    const f = ctx.fold;
    if (!book || !f?.on) return null;
    return (e) => {
      const i = pageOf(e);
      return i >= 0 && !!f.hidden(i, book);
    };
  }
  // 列表里的折叠块：cls 为列表的项的类名（书签面板、书架书签栏是按钮 .bm-fold，全屏书架书签是选项 .ov-item.ov-fold），run 为这一串项，
  // caption：带「已折叠」字样（全屏）；name：书名（全屏的「整本被折叠的书」一格：小图下方最多两行）。data-id / data-end 是这一串第一个书签（点击跳到它），
  // data-book 是它所在的书。小图取这一串前几个书签所在的页（最多 3 页）。
  // 跨书的一串（书架书签栏，项带 .book，见 list.mjs crossFolds）：小图的页可来自不同的书，提示为「已折叠 N 个书签（M 本书）」。
  function foldItem(book, run, cls, caption = false, name = '') {
    const first = run[0],
      home = first.book ?? book,
      n = run.length,
      books = foldBooks(book, run),
      pages = foldPages(book, run),
      el = make(cls.startsWith('ov-') ? 'div' : 'button', cls),
      text = foldText(n, books);
    el.dataset.id = first.x.bm.id;
    el.dataset.book = home.id;
    if (first.end) el.dataset.end = '';
    el.dataset.fold = String(n);
    setLabel(el, name ? name + ' · ' + text : text);
    el.append(ctx.fold.tile(home, pages, { n, caption, label: text }));
    if (name) el.append(make('span', 'ov-foldname', name));
    return el;
  }
  // 一串项涉及的书数、提示文字、小图取的页（最多 3 个不同的页：同一本书里是页序，跨书时是 {book, i}）。
  const foldBooks = (book, run) => new Set(run.map((e) => e.book ?? book)).size,
    foldText = (n, books) => (books > 1 ? fmt('bmFoldedBooks', { n, m: books }) : fmt('bmFolded', { n }));
  function foldPages(book, run) {
    const cross = foldBooks(book, run) > 1,
      seen = new Set(),
      out = [];
    for (const e of run) {
      const b = e.book ?? book,
        i = pageOf(e),
        k = b.id + ':' + i;
      if (i < 0 || seen.has(k)) continue;
      seen.add(k);
      out.push(cross ? { book: b, i } : i);
      if (out.length >= 3) break;
    }
    return out;
  }
  const foldSig = (book, run, caption = false, name = '') =>
    JSON.stringify([
      'fold',
      caption,
      name,
      run.map((e) => [e.book?.id, e.x.bm.id, e.end, pageOf(e)]),
      foldText(run.length, foldBooks(book, run)),
    ]);
  Object.assign(S, { tile, tileSig, face, named, cards, itemOf, ratio, hides, foldItem, foldSig });
}
