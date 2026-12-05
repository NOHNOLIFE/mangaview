import type { Book, Bookmark, PageKind } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { FoldRunItem, MarkHideFn, MarkItem } from './types.ts';
import type { HotTracker, MarkTileEl, MarksShared, TileItemInfo, TileListEl } from './bookmarks.ts';
import { isMedia, key } from './list.ts';
import { typeChip } from '../media/art.ts';
import { shownName, stem, pageKind } from '../core/model.ts';
import { nameOf as barText } from '../core/tilespec.ts';
import { setLabel } from '../ui/dom.ts';
import { tileRoot, slot, nameBar, setBad, setLoad, hotTracker } from '../ui/tilekit.ts';

export function install(ctx: Ctx, S: MarksShared): void {
  const { main, t, fmt, make, icon } = ctx;
  function face(
    tile: HTMLElement,
    img: HTMLImageElement,
    book: Book,
    x: MarkItem,
    profile: 'lite' | 'full' = 'full',
  ): void {
    const page = x.i >= 0 ? book.pages[x.i] : null,
      media = isMedia(x.bm),
      av: PageKind = media ? (page && pageKind(page) === 'audio' ? 'audio' : 'video') : 'image',
      bk = slot(tileRoot(tile, { kind: 'mark', av, profile }), 'bk');
    bk.classList.add('bm-thumb');
    bk.append(img);
    if (!media) {
      // 仅图片书签等图期间扫光；媒体占位本身即画面，不扫光
      setLoad(tile, true);
      const done = (): void => setLoad(tile, false);
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
      S.paint(bk, img, book, x, (th) => th || done());
    } else {
      S.paint(bk, img, book, x);
      slot(tile, 'br').append(typeChip(av, x.bm.t));
    }
    named(tile, book, x.bm);
  }
  function named(tile: HTMLElement, book: Book, bm: Bookmark): void {
    const media = isMedia(bm),
      page = book.pages.find((p) => p.name === bm.page),
      spec = barText(
        {
          kind: 'mark',
          av: media ? (page && pageKind(page) === 'audio' ? 'audio' : 'video') : 'image',
          named: !!bm.named || (media && !!bm.pbfName), // 用户改过的名称，或 .pbf 里的原名；自动编号的默认名不算
          name: S.name(book, bm),
          file: stem(page ? shownName(page) : bm.page),
        },
        'm',
      );
    nameBar(tile, spec);
  }
  function tile(book: Book, x: MarkItem, withBook = false): MarkTileEl {
    const gone = x.i < 0,
      item: MarkTileEl = make('div', 'bm-item' + (gone ? ' gone' : '')),
      img = make('img');
    item.dataset.id = x.bm.id;
    item.setAttribute('aria-label', labelOf(book, x, withBook));
    item._tk = key(book, x.bm); // 供缩略图更新时局部刷新
    const name = S.name(book, x.bm);
    if (name && !isMedia(x.bm)) item.title = name;
    img.alt = '';
    img.draggable = false;
    face(item, img, book, x, 'lite');
    if (gone) setBad(item, true, { label: t('bmGone') });
    slot(item, 'tr').append(
      button('bm-ren', t('bmRename'), () => S.editItem(item)),
      button('bm-del t-danger', t('bmDelete'), () => S.drop(book, x.bm)),
    );
    item._bare = true;
    return item;
  }
  // 按钮先占位以保聚焦与读屏，svg 图标延迟到首次悬停/聚焦时插入，避免快速滚动掉帧
  function button(cls: string, label: string, action: () => unknown): HTMLButtonElement {
    const b = make('button', 't-btn ' + cls);
    setLabel(b, label);
    b.onclick = ctx.safe(action);
    return b;
  }
  function arm(item: MarkTileEl | null | undefined): void {
    if (!item?._bare) return;
    item._bare = false;
    for (const b of item.querySelectorAll(':scope>.t-tr>button'))
      b.append(icon(b.classList.contains('bm-ren') ? 'pencil' : 'close'));
  }
  const labelOf = (book: Book, x: MarkItem, withBook: boolean): string => {
    const label = S.where(book, x);
    return withBook ? ctx.title(book) + ' · ' + label : label;
  };
  // 签名不变时 vgrid 原样保留节点，避免已加载的书签图闪烁
  const tileSig = (book: Book, x: MarkItem, withBook = false): string =>
    JSON.stringify([x.i, labelOf(book, x, withBook), S.name(book, x.bm)]);
  function arms(box: TileListEl): HotTracker {
    const hot = hotTracker(box, {
      tile: '.bm-item,.bm-fold',
      pin: (el) => el.classList.contains('editing'),
      onHot: (el) => arm(el),
    });
    box.mvHot = hot;
    return hot;
  }
  function itemOf(el: Element | null | undefined): TileItemInfo | null {
    const item = el?.closest<MarkTileEl>('.bm-item,.bm-fold');
    if (!item) return null;
    const group = item.closest<HTMLElement>('.sm-book'),
      book = item.dataset.book
        ? ctx.books.get(item.dataset.book)
        : group
          ? group.dataset.book
            ? ctx.books.get(group.dataset.book)
            : undefined
          : (ctx.current ?? undefined),
      bm = book?.bookmarks?.find((b) => b.id === item.dataset.id);
    return { item, book, bm, id: item.dataset.id, gone: item.classList.contains('gone') };
  }
  function cards(box: TileListEl, opts?: { ready?: () => boolean }): void {
    arms(box);
    ctx.fileCard.attach(
      box,
      (target: Element | null) => {
        const it = itemOf(target);
        if (!it?.book || !it.bm || !it.item.classList.contains('bm-item') || !box.contains(it.item) || !isMedia(it.bm))
          return null;
        const page = it.book.pages.find((p) => p.name === it.bm!.page);
        return page ? { el: it.item, book: it.book, page, mark: { id: it.bm.id } } : null;
      },
      opts,
    );
  }
  // 限制在 3:4 ~ 4:3，避免窄窗口或宽屏下格子变成细长条
  const ratio = (): string =>
    String(Math.min(4 / 3, Math.max(3 / 4, main.clientWidth / Math.max(1, main.clientHeight))));
  function hides(book: Book | null | undefined): MarkHideFn | null {
    const f = ctx.fold;
    if (!book || !f?.on) return null;
    return (x) => x.i >= 0 && !!f.hidden(x.i, book);
  }
  function foldItem(book: Book, run: readonly FoldRunItem[], cls: string): MarkTileEl {
    const first = run[0],
      home = first.book ?? book,
      n = run.length,
      text = foldText(n, foldBooks(book, run)),
      el: MarkTileEl = tileRoot(make(cls.startsWith('ov-') ? 'div' : 'button', cls), {
        kind: 'fold',
        profile: 'lite',
      });
    el.dataset.id = first.bm.id;
    el.dataset.book = home.id;
    el.dataset.fold = String(n);
    setLabel(el, text);
    el.append(ctx.fold.tile(home, foldPages(book, run), { n, label: text }));
    return el;
  }
  const foldBooks = (book: Book, run: readonly FoldRunItem[]): number => new Set(run.map((x) => x.book ?? book)).size,
    foldText = (n: number, books: number): string =>
      books > 1 ? fmt('bmFoldedBooks', { n, m: books }) : fmt('bmFolded', { n });
  function foldPages(book: Book, run: readonly FoldRunItem[]): Array<number | { book: Book; i: number }> {
    const cross = foldBooks(book, run) > 1,
      seen = new Set<string>(),
      out: Array<number | { book: Book; i: number }> = [];
    for (const x of run) {
      const b = x.book ?? book,
        k = b.id + ':' + x.i;
      if (x.i < 0 || seen.has(k)) continue;
      seen.add(k);
      out.push(cross ? { book: b, i: x.i } : x.i);
      if (out.length >= 3) break;
    }
    return out;
  }
  const foldSig = (book: Book, run: readonly FoldRunItem[]): string =>
    JSON.stringify(['fold', run.map((x) => [x.book?.id, x.bm.id, x.i]), foldText(run.length, foldBooks(book, run))]);
  Object.assign(S, {
    tile,
    tileSig,
    face,
    named,
    cards,
    itemOf,
    ratio,
    hides,
    foldItem,
    foldSig,
  } satisfies Partial<MarksShared>);
}
