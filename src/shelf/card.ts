// 书卡片（图片化列表的格子，规则见 {HiBako_H}/pwa/docs/guide/ui/tile-ui.md）：卡片根 .book 同时是 .tile（data-kind="book"，full 轮廓），按槽位放内容：
//   bk 封面（.cover.t-bk，加载中 .is-load）、BL 书签数 + 评分（评分只在 L 档）、BR 虚拟书图标 + 类型图标、pg 阅读进度、
//   nm 名称条（L 档悬停 / 当前时出现：书名 + 第二行「N 页 · 进度」，当前书前缀「在读」，异常时第二行是异常说明；文字封面不建）、
//   TR 操作按钮（actions.ts）与异常标记（过期、缺卷：.is-bad）或锁（.t-lock：加密压缩包还没解开，ctx.packPass.locked；点卡片先解锁，shelf/packpass.ts）、
//   TL 多选勾（select.ts）；当前书 .is-cur，悬停 / 键盘选中 .is-hot（layout.ts）。
//   标签与评分明细不在卡片上，经 ctx.bookPeek 弹出（S.peek）。按钮 .pick（铺满卡片的透明按钮，读屏名称 = 书名）是点击与键盘焦点所在。
// 卡片内容按内容摘要增量更新，以及封面的显示（进入视窗时加载；取不到缩略图时一律退回作品名文字封面，如过期且没有封面图的书）。
// 卡片的位置与挂载见 layout.ts，卡片上的操作按钮与「更多」菜单见 actions.ts，封面的后台生成见 covercache.ts。
// 点过期的虚拟书说明原因（virtualGone），不走恢复。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId } from '../types/model.ts';
import type { Tier } from '../core/tilespec.ts';
import type { CardEl, ShelfState } from './state.ts';
import { extend } from '../core/lang.ts';
import { KIND_LABEL, marksOf, pagesOf, kindsOf, ratingOf, rateText, rateColor } from './criteria.ts';
import { $, say } from '../ui/dom.ts';
import { virtChip, bookName } from '../ui/virtmark.ts';
import {
  tileRoot,
  slot,
  chip as tchip,
  nameBar,
  progressBar,
  setProgress,
  setCur,
  setBad,
  setLoad,
} from '../ui/tilekit.ts';
import { nameOf } from '../core/tilespec.ts';
import { lostSources } from '../core/status.ts';
import { kindIcon } from '../core/model.ts';
import { COVER_RATIO, customKey, defaultKey, coverSig as shownSig, bookOfKey } from './bookcover.ts';
import { readRatio as readOf } from '../reader/session.ts';

extend({
  bmCount: ['{n} bookmarks', '{n} 个书签', 'しおり {n} 件', '책갈피 {n}개'],
  nowReading: ['Reading', '在读', '閲覧中', '읽는 중'],
  unread: ['New', '未读', '未読', '새 책'],
  lostN: ['{n} folders missing', '缺 {n} 个文件夹', '{n} 個のフォルダーが不足', '폴더 {n}개 없음'],
  partN: [
    "{n} folders can't be found for now; their contents are hidden until they're back",
    '有 {n} 个文件夹暂时找不到，其中的内容暂不显示，找回后自动恢复',
    '{n} 個のフォルダーが一時的に見つかりません。戻ると中身も自動で表示されます',
    '폴더 {n}개를 지금 찾을 수 없습니다. 다시 찾으면 내용이 자동으로 표시됩니다',
  ],
});
const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
export function install(ctx: Ctx, S: ShelfState): void {
  const { books, t, fmt, make, icon, safe } = ctx,
    shelf = ctx.shelf as HTMLDialogElement,
    getThumb = ctx.getThumb,
    holder = byId('books'),
    { nodes } = S;
  const needs = (...a: Parameters<ShelfState['needs']>) => S.needs(...a);
  const queue = <T>(fn: () => T | PromiseLike<T>) => S.queue(fn);
  const ensureCover = (...a: Parameters<ShelfState['ensureCover']>) => S.ensureCover(...a);
  const picFresh = (...a: Parameters<ShelfState['picFresh']>) => S.picFresh(...a);
  const relayoutSoon = () => S.relayoutSoon();
  const mark = (...a: Parameters<ShelfState['mark']>) => S.mark(...a);
  const restoreOne = (...a: Parameters<ShelfState['restoreOne']>) => S.restoreOne(...a);
  const cardActions = (...a: Parameters<ShelfState['cardActions']>) => S.cardActions(...a);
  // 阅读进度（读 localStorage）按重画缓存：每次重画（shelf.ts 的 draw）清空，同一次里每本书只读一次。
  const ratios = new Map<BookId, number>();
  S.freshProgress = () => ratios.clear();
  const readRatio = (b: Book): number => {
    let r = ratios.get(b.id);
    if (r === undefined) ratios.set(b.id, (r = readOf(b)));
    return r;
  };
  const coverOf = new WeakMap<Element, BookId>(); // 封面槽 → 书 id
  // 自定义封面（cover.ts）优先于默认封面；默认封面照常在后台生成，它的摘要用于识别，与自定义封面无关。
  // 默认封面的画面过期（如封面所在的页变了）时签名带 ~：卡片换一个封面槽，进入视窗时重新生成；过期书不带（照常显示已有的封面）。
  const coverSig = (b: Book): string =>
    b.customCover
      ? shownSig(b)
      : [
          shownSig(b),
          b.fp?.cover?.hash ?? '',
          b.fp?.text ? ctx.title(b) : '',
          ctx.expired(b) || picFresh(b) ? '' : '~',
        ].join('|');
  const ratioOf = (b: Book): number => b.customCover?.r || b.coverRatio || COVER_RATIO;
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting) {
          io.unobserve(e.target);
          const id = coverOf.get(e.target),
            b = id ? books.get(id) : undefined;
          if (b) safe(showCover)(e.target as HTMLSpanElement, b);
        }
    },
    { root: holder, rootMargin: '400px 0px' },
  );
  // 文字封面：作品名（长名称换行，超出行数末尾省略），不存图。
  // 封面加载完（图或文字封面）：去掉加载中的扫光（.is-load 在卡片根上，封面槽是它的子元素）。
  function loaded(slotEl: HTMLElement): void {
    slotEl.classList.add('ready');
    if (slotEl.parentElement) setLoad(slotEl.parentElement, false);
  }
  function textCover(slotEl: HTMLElement, b: Book): void {
    if (slotEl.querySelector('.text-cover')) return;
    const s = make('span', 'text-cover');
    const text = make('span');
    bookName(text, ctx.title(b), ctx.virtual.is(b), { icon: false }); // 虚拟书的标识在 BR，书名只着 --virt 色
    s.append(text);
    slotEl.append(s);
    loaded(slotEl);
    // 文字封面自己写着书名：不再有悬停名称条（回退到文字封面的也一样）。
    const el = slotEl.parentNode as CardEl | null;
    if (el && !el._text) {
      el._text = true;
      nameBar(el, null);
    }
  }
  // 顶替自定义封面的封面槽：记录里有自定义封面而缩略图还没有（读回随书存档后正按书签重新截取，cover.ts recoverCover），先显示默认封面或文字封面；
  // 截好后 refreshCard 换掉这样的槽（签名没变，不换槽就一直是顶替的）。
  const standIns = new WeakSet<Element>();
  async function showCover(slotEl: HTMLElement, b: Book): Promise<void> {
    const custom = b.customCover ? await getThumb(customKey(b.id)) : null,
      plain = !custom; // 显示默认封面（没有自定义封面，或它的缩略图还没有）
    if (b.customCover && plain) standIns.add(slotEl);
    // 带锁的书（加密压缩包、还没解开）不读盘：已有的封面照常显示，没有的用文字封面占位，解锁后打开时补上。
    if (plain && !ctx.expired(b) && !ctx.packPass.locked(b) && needs(b, true)) await queue(() => ensureCover(b, true));
    if (b.fp?.text && plain) return textCover(slotEl, b);
    const th = custom ?? (await getThumb(defaultKey(b.id)));
    if (!th) return textCover(slotEl, b); // 取不到缩略图（过期且没有封面图、媒体封面还没有画面、旧记录）：作品名文字封面，不留空白
    if (slotEl.querySelector('img')) return;
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.src = th.url;
    slotEl.append(img);
    loaded(slotEl);
    if (b.customCover && plain) return; // 顶替的默认封面不改自定义封面的比例
    if (Math.abs(ratioOf(b) - th.h / th.w) > 0.01) {
      if (b.customCover) b.customCover.r = th.h / th.w;
      else b.coverRatio = th.h / th.w;
      if (S.viewMode === 'masonry') relayoutSoon();
    }
  }
  // 设置 / 重置封面后只更新这一张卡片（cover.ts），其余卡片不动；瀑布流里比例变了才重排。
  ctx.refreshCard = (b) => {
    const el = nodes.get(b.id);
    if (el?._cover && standIns.has(el._cover)) el._hash = ''; // 顶替的封面槽换成截好的自定义封面
    if (el) fill(el, b);
    if (S.viewMode === 'masonry' && shelf.open && S.shown.includes(b)) relayoutSoon();
  };
  // 当前档位（列表根的 data-tier，layout.ts 的 place 设）：L 档才有悬停名称条与评分，档位进内容摘要，变了重填一次。
  const tierNow = (): Tier => (S.grid.dataset.tier || 'l') as Tier;
  // 卡片显示的内容摘要：变了才重建卡片内容（封面节点保留，不重新加载）。
  const sig = (b: Book): string =>
    [
      ctx.title(b),
      pagesOf(b),
      [...kindsOf(b)].join(),
      ctx.expired(b) ? 'x' : Math.round(readRatio(b) * 100) + '/' + lostSources(b),
      b.place,
      b === ctx.current,
      marksOf(b),
      ratingOf(b),
      coverSig(b),
      ctx.virtual.is(b),
      ctx.lang,
      tierNow(),
      ctx.packPass.locked(b),
    ].join('|');
  function card(b: Book): CardEl {
    const el = tileRoot(make('article', 'book'), { kind: 'book', profile: 'full' }) as CardEl,
      pick = make('button', 'pick');
    el.dataset.id = b.id;
    el.setAttribute('role', 'listitem');
    pick.type = 'button';
    pick.tabIndex = -1;
    el.append(pick);
    const open = (x: Book): void => {
      ctx.select(x);
      shelf.close();
      ctx.main.focus();
    };
    pick.onclick = safe(() => {
      const x = el.dataset.id ? books.get(el.dataset.id) : undefined;
      if (!x) return;
      if (ctx.expired(x)) return ctx.virtual.is(x) ? say(t('virtualGone')) : restoreOne(x); // 虚拟书没有文件夹可恢复，原书恢复后内容自己回来
      // 加密压缩包（含锁）：先解锁（密码框在书架之上），取消则留在书架。
      if (ctx.packPass.pending(x)) return void ctx.packPass.unlock(x).then((ok) => ok && open(x));
      open(x);
    });
    el._pick = pick;
    fill(el, b);
    return el;
  }
  // 角标槽（bl / br）：有内容就写，没有就拆掉槽。
  function put(el: CardEl, name: 'bl' | 'br', kids: HTMLElement[]): void {
    if (kids.length) slot(el, name).replaceChildren(...kids);
    else el.querySelector(':scope > .t-' + name)?.remove();
  }
  function fill(el: CardEl, b: Book): void {
    const ex = ctx.expired(b),
      hash = coverSig(b),
      cur = b === ctx.current,
      virtual = ctx.virtual.is(b),
      tier = tierNow(),
      lost = ex ? 0 : lostSources(b),
      ratio = ex ? 0 : readRatio(b),
      pct = Math.round(ratio * 100),
      marks = marksOf(b),
      r = ratingOf(b),
      media = (['video', 'audio'] as const).filter((k) => kindsOf(b).has(k));
    el._sig = sig(b);
    // 只改本卡片自己的几个类：根上还有 tilekit 的 .tile / is-hot / is-cur / is-picked / is-bad / is-load，不能整体覆盖；
    // current / expired / menu-open 是旧类名，留作测试与样式的钩子。
    el.classList.toggle('current', cur);
    el.classList.toggle('expired', ex);
    el.classList.toggle('menu-open', S.menuFor() === b.id);
    setCur(el, cur);
    // 封面换了（例如文件夹内容变化）才重新加载，否则保留已显示的图。
    if (!el._cover || el._hash !== hash) {
      const cover = make('span', 'cover t-bk');
      if (el._cover) el._cover.replaceWith(cover);
      else el.prepend(cover);
      el._cover = cover;
      el._hash = hash;
      el._text = false;
      coverOf.set(cover, b.id);
      io.observe(cover);
      setLoad(el, true);
    }
    el._pick.setAttribute('aria-label', ctx.title(b));
    // 异常（过期、缺卷）：画面灰化 + TR 异常标记；原因写在标记的提示与读屏名称里，L 档悬停条第二行也有。
    const why = ex ? t('viewExpired') : lost ? fmt('partN', { n: lost }) : '';
    setBad(el, !!why, { label: why } as { mark?: boolean });
    const warn = el.querySelector<HTMLElement>(':scope > .t-warn');
    if (warn) {
      warn.title = why;
      warn.setAttribute('role', 'img');
      warn.setAttribute('aria-label', why);
    }
    // 锁（加密压缩包、还没解开）：TR 静态标记，与异常标记同位（异常时让位给它），hot 时让位给按钮；点卡片即解锁（pick.onclick）。
    const lock = !why && ctx.packPass.locked(b);
    let lk = el.querySelector<HTMLElement>(':scope > .t-lock');
    if (lock && !lk) {
      lk = make('span', 't-lock');
      lk.append(icon('lock'));
      lk.setAttribute('role', 'img');
      el.append(lk);
    } else if (!lock) lk?.remove();
    if (lk && lock) {
      lk.title = t('packPassLocked');
      lk.setAttribute('aria-label', lk.title);
    }
    // BL：书签数，评分（只在 L 档）。
    const bl: HTMLElement[] = [];
    if (marks) {
      const m = tchip('bookmark', String(marks), { tone: 'accent', fill: true, keep: 'text' } as {
        fill?: boolean;
      }) as HTMLSpanElement;
      m.title = fmt('bmCount', { n: marks });
      m.setAttribute('aria-label', m.title);
      bl.push(m);
    }
    if (r != null) {
      const f = tchip('star', rateText(r), { fill: true, min: 'l' } as { fill?: boolean }) as HTMLSpanElement;
      f.title = fmt('rateSet', { n: rateText(r) });
      f.setAttribute('aria-label', f.title);
      (f.firstChild as SVGElement).style.color = rateColor(r); // 星的颜色按分数
      bl.push(f);
    }
    put(el, 'bl', bl);
    // BR：虚拟书图标在前，类型图标（含视频 / 音频的书；两种都有时同一个胶囊里两个图标）在后；S 档每角只留第一项。
    const br: HTMLElement[] = [];
    if (virtual) {
      const v = virtChip() as HTMLElement;
      v.title = t('virtualName');
      v.setAttribute('role', 'img');
      v.setAttribute('aria-label', v.title);
      br.push(v);
    }
    if (media.length) {
      const k = tchip(kindIcon(media[0]), null) as HTMLSpanElement;
      for (const x of media.slice(1)) k.append(icon(kindIcon(x)));
      if (media.length > 1) k.classList.remove('t-ico');
      k.title = media.map((x) => t(KIND_LABEL[x])).join(' · ');
      k.setAttribute('aria-label', k.title);
      br.push(k);
    }
    put(el, 'br', br);
    // nm：L 档悬停 / 当前时出现的名称条（书名 + 第二行「N 页 · 进度」；当前书前缀「在读」；异常时第二行是异常说明）；文字封面不建。
    const nm = nameBar(
      el,
      nameOf(
        {
          kind: 'book',
          title: ctx.title(b),
          pages: (cur ? t('nowReading') + ' · ' : '') + pagesOf(b) + ' ' + t('pages'),
          progress: ex ? '' : pct ? pct + '%' : t('unread'),
          warn: ex ? t('viewExpired') : lost ? fmt('lostN', { n: lost }) : '',
          textCover: el._text || (!!b.fp?.text && !b.customCover),
        },
        tier,
      ),
    ) as HTMLElement | null;
    if (nm) {
      const two = nm.classList.contains('t-rows2');
      nm.classList.toggle('virt-name', virtual && !two); // 虚拟书的书名只着 --virt 色，不带图标（图标在 BR）
      nm.firstElementChild?.classList.toggle('virt-name', virtual && two);
    }
    // pg：阅读进度，贴最底边，叠在名称条之上（同层里在它之后）。
    let pg = el.querySelector<HTMLElement>(':scope > .t-pg');
    if (ratio > 0) {
      if (pg) setProgress(pg, ratio);
      else el.append((pg = progressBar(ratio) as HTMLElement));
    } else pg?.remove();
    if (pg && nm && pg.compareDocumentPosition(nm) & 4 /* nm 在 pg 之后 */) el.append(pg);
    if (el._act != null) S.tools?.(el); // 按钮层建过的卡片：状态变了才重建（没悬停过的卡片没有按钮层）
    mark(el, el.dataset.id === S.activeId);
    S.paintPick(el); // 多选的选中样式（select.ts）
  }
  // 操作按钮层（TR）按需建：卡片第一次悬停 / 键盘选中（setActive、onHot）时才建，之后只在状态（过期、缺卷、书架 / 书库、语言、档位）变化时重建，
  // 其余更新不动按钮和打开着的「更多」菜单（actions.ts）；没悬停过的卡片没有按钮、没有它们的监听器。
  S.tools = (el) => {
    const b = el.dataset.id ? books.get(el.dataset.id) : undefined;
    if (!b) return;
    const ex = ctx.expired(b),
      lost = ex ? 0 : lostSources(b),
      act = S.actionKey(b, ex, lost);
    if (el._act === act) return;
    const tools = cardActions(b, ex, lost),
      old = el.querySelector(':scope > .t-tr');
    if (old) old.replaceWith(tools);
    else el.append(tools);
    el._act = act;
  };
  // 书详情框（ctx.bookPeek）：悬停停留片刻 / 键盘聚焦时弹出标签、评分明细等卡片上不放的信息。按钮、打开着的菜单与评分弹层上不弹。
  // bookPeek 在书架之后安装，所以第一次画书架时才接上。
  let peeked = false;
  S.attachPeek = () => {
    if (peeked || !ctx.bookPeek) return;
    peeked = true;
    // 弹层（菜单、评分、排序……）开合的同步过程里会还焦点、触发 focusin；此时再弹书详情框会撞上「正在弹出另一个 popover」，所以那一刻不弹。
    let busy = false;
    document.addEventListener(
      'beforetoggle',
      (e) => {
        if (e.target instanceof Element && e.target.classList.contains('bp')) return; // 书详情框自己的开合不算
        busy = true;
        setTimeout(() => (busy = false));
      },
      true,
    );
    ctx.bookPeek.attach(S.grid, (target) => {
      if (busy || target.closest('.t-tr') || S.menuFor() || S.rating?.()) return null;
      const el = target.closest<HTMLElement>('.book'),
        b = el?.dataset.id ? books.get(el.dataset.id) : undefined;
      return b && el ? { el, book: b } : null;
    });
  };
  // 别的窗口换了封面缩略图（缓存已由 windows.ts 清掉）：重新加载这张卡片的封面。
  ctx.on('thumbs', (keys) => {
    for (const k of keys) {
      const id = bookOfKey(k);
      if (!id) continue;
      const el = nodes.get(id),
        b = books.get(id);
      if (el && b) {
        el._hash = null;
        fill(el, b);
      }
    }
  });
  S.ratioOf = ratioOf;
  S.sig = sig;
  S.card = card;
  S.fill = fill;
}
