import type { Book, Bookmark, PageKind } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { TileKind, TileSlot } from '../core/tilespec.ts';
import type { FoldRunItem, MarkHideFn, MarkItem } from './types.ts';
import type { HotTracker, MarkTileEl, MarksShared, TileItemInfo, TileListEl } from './bookmarks.ts';
import { isMedia, key } from './list.ts';
import { typeChip } from '../media/art.ts';
import { shownName, stem, pageKind } from '../core/model.ts';
import { nameOf as barText } from '../core/tilespec.ts';
import { setLabel } from '../ui/dom.ts';
import {
  tileRoot as _tileRoot,
  slot as _slot,
  nameBar,
  setBad as _setBad,
  setLoad,
  hotTracker as _hotTracker,
} from '../ui/tilekit.ts';

const tileRoot = _tileRoot as <T extends HTMLElement>(
  el: T,
  opts?: { kind?: TileKind; av?: PageKind; profile?: 'lite' | 'full' },
) => T;
const slot = _slot as (host: HTMLElement, name: TileSlot) => HTMLElement;
const setBad = _setBad as (tile: HTMLElement, on: boolean, opts?: { mark?: boolean; label?: string }) => void;
const hotTracker = _hotTracker as (
  root: HTMLElement,
  opts?: {
    tile: string;
    pin?: (el: HTMLElement) => boolean;
    scroller?: HTMLElement;
    scrolling?: () => boolean;
    onHot?: (next: HTMLElement | null, prev: HTMLElement | null) => void;
  },
) => HotTracker;

// 书签列表项的绘制（书签面板与书架书签栏共用，全屏书架书签、设置封面用其中的格子内容）：图片化列表的格子（规则见 {HiBako_H}/pwa/docs/guide/tile-ui.md，样式 ui/tilekit.css、marks/bookmarks.css），
// 显示比例，以及列表复用格子用的内容签名（tileSig）。列表只为可见范围建格子（ui/vgrid.ts）。
// 书签格（根 .bm-item / .ov-mark / .cp-item 同时是 .tile，data-kind="mark"，data-av = image | video | audio）：bk 槽 = 缩略图或媒体占位（.t-bk.bm-thumb）；
// BR 槽 = 类型胶囊（视频 / 音频图标 + 书签时间点，仅媒体书签）；名称条 = 画面不能自证身份的才有，且只放一个主名（tilespec nameOf：已改名 → 书签名，带书签图标；
// 未改名的媒体书签 → 文件名；未改名的图片书签没有名称条，默认名「书签N」不显示）；TR 槽 = 悬停按钮（改名 .bm-ren、删除 .bm-del，按钮常驻但图标在第一次悬停 / 聚焦时才画）；
// 页已不存在的项 = bad（.gone，画面灰化 + 异常标记）；缩略图未到 = load。状态只有 is-hot / is-cur / is-bad / is-load 四个通道，由列表的 hotTracker 与 markGrid 加（本文件只建节点）。
// 折叠块（三个书签列表共用）：所在页被折叠的书签（hides），连续的一串在列表里合成一项（list.ts 的 folds；书架书签栏与全屏书架书签可跨书，crossFolds），
// 占一格，画成 reader/fold.ts 的 ctx.fold.tile（与缩略图列表里的同一个：一叠小图 + 数量角标；尺寸固定、不随格子放大，bookmarks.css），
// 外面套一层列表自己的项（foldItem，同样是格子根 data-kind="fold"，hot / cur 环画在这一层）；点击跳到这一串的第一个书签（正文落在对应的折叠行上）。
export function install(ctx: Ctx, S: MarksShared): void {
  const { main, t, fmt, make, icon } = ctx;
  // 格子里的内容（书签列表、全屏书架书签、设置封面共用）：tile 为格子根（调用方建好的元素），img 为其中的 <img>，profile 'lite'（书签面板、书架书签栏）| 'full'（全屏书签、设置封面）。
  // 画面进 bk 槽（.t-bk.bm-thumb），媒体书签再放 BR 的类型胶囊，名称条见 named。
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
      // 缩略图还没到：load（扫光）；到了或没有缩略图时清掉。视频、音频的占位本身就是画面，不扫光。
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
  // 名称条（读屏已在 aria-label 里）：只放一个主名（见文件开头）；改名后原地更新。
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
  // 一项一格，大小相同：缩略图、改名与删除按钮（TR）。
  // 页已不存在的项（.gone）不能跳转，仍可删除。媒体书签悬停 / 聚焦时显示文件详情框（filecard.ts，由列表接上），不设 title；图片书签的提示是它的名称。
  function tile(book: Book, x: MarkItem, withBook = false): MarkTileEl {
    const gone = x.i < 0,
      item: MarkTileEl = make('div', 'bm-item' + (gone ? ' gone' : '')),
      img = make('img');
    item.dataset.id = x.bm.id;
    item.setAttribute('aria-label', labelOf(book, x, withBook));
    item._tk = key(book, x.bm); // 缩略图的键：缩略图换了时列表据此重建这一格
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
  // 改名 / 删除按钮：按钮一开始就在 TR 槽里（可聚焦、读屏名称齐全），图标等这一格第一次悬停或聚焦时才画（arm）——它们平时不显示，
  // 列表滚动时每格少建两个图标（svg use），快速滚动不掉帧。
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
  // 格子内容的签名：页序、读屏说明（含位置、名称、书名）、名称变了才重建这一格，否则列表重画时原样保留（已加载的图不闪）。
  const tileSig = (book: Book, x: MarkItem, withBook = false): string =>
    JSON.stringify([x.i, labelOf(book, x, withBook), S.name(book, x.bm)]);
  // 列表（书签面板、书架书签栏）里的格子：hot 经列表根上的委托（ui/tilekit.ts hotTracker，每个列表一份监听）；悬停或聚焦时才画按钮的图标（arm），
  // 改名中的格子钉住（不被别的格子抢走 hot，rename.ts）。box 为列表容器（滚动容器），返回 hotTracker；它也挂在 box.mvHot 上，rename.ts 据此钉住。
  function arms(box: TileListEl): HotTracker {
    const hot = hotTracker(box, {
      tile: '.bm-item,.bm-fold',
      pin: (el) => el.classList.contains('editing'),
      onHot: (el) => arm(el),
    });
    box.mvHot = hot;
    return hot;
  }
  // 列表里的一项（元素 el 或它里面的元素）→ {item, book, bm, id, gone}：书架书签栏的项在各书的分组（.sm-book）里，书签面板的是当前书；
  // 折叠块自带书（data-book：它第一个书签所在的书，跨书折叠块不属于任何分组）；gone：所在页已不存在；不在项里为 null，书签已不存在时 bm 为空。
  // 书签列表里的点击、F2 重命名、文件详情框都经它找到书与书签。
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
  // 列表（书签面板、书架书签栏）：悬停 / 聚焦时画出按钮的图标；视频、音频书签悬停 / 聚焦时显示文件详情框（filecard.ts）。
  // opts 原样交给 fileCard.attach（如 ready：浮出的面板淡入完成后才弹）。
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
  // 缩略图按视口形状截取；格子的比例限制在 3:4 ~ 4:3，避免窄窗口或宽屏下变成长条。书签图在格子里完整显示（contain，与缩略图一致，
  // 同样宽度下画面大小相当），比例不同时留边；全屏书签的「填充」模式才裁切（overview.css）。
  const ratio = (): string => String(Math.min(4 / 3, Math.max(3 / 4, main.clientWidth / Math.max(1, main.clientHeight))));
  // 这本书里所在页被折叠的项：返回判断函数（列表的项 → 是否被折叠），没有折叠时为 null（列表照常逐项显示）。
  // 用 ctx.fold.hidden(i, book)（reader/fold.ts，任意一本书）；所在页已不存在的项不折叠。
  function hides(book: Book | null | undefined): MarkHideFn | null {
    const f = ctx.fold;
    if (!book || !f?.on) return null;
    return (x) => x.i >= 0 && !!f.hidden(x.i, book);
  }
  // 列表里的折叠块：cls 为列表的项的类名（书签面板、书架书签栏是按钮 .bm-fold，全屏书架书签是选项 .ov-item.ov-fold），run 为这一串项。
  // data-id 是这一串第一个书签（点击跳到它），data-book 是它所在的书。小图取这一串前几个书签所在的页（最多 3 页）。
  // 跨书的一串（项带 .book，见 list.ts crossFolds）：小图的页可来自不同的书，提示为「已折叠 N 个书签（M 本书）」。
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
  // 一串项涉及的书数、提示文字、小图取的页（最多 3 个不同的页：同一本书里是页序，跨书时是 {book, i}）。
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
