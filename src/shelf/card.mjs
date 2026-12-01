// 书卡片：卡片的内容（书名、进度、标签、书签数、类型角标、评分角标、多选的选中样式）、按内容摘要增量更新，以及封面的显示
// （进入视窗时加载；取不到缩略图时一律退回作品名文字封面，如过期且没有封面图的书）。
// 卡片的位置与挂载见 layout.mjs，卡片上的操作按钮与「更多」菜单见 actions.mjs，封面的后台生成见 covercache.mjs。
// 点过期的虚拟书说明原因（virtualGone），不走恢复。虚拟书的封面左上角带 --virt 色的实底角标（ui/virtmark.mjs）。
import { extend } from '../core/lang.mjs';
import { KIND_LABEL, tagsOf, marksOf, pagesOf, kindsOf, ratingOf, rateText, rateColor } from './criteria.mjs';
import { $, say } from '../ui/dom.mjs';
import { virtMark, bookName } from '../ui/virtmark.mjs';
import { lostSources } from '../core/status.mjs';
import { kindIcon } from '../core/model.mjs';
import { COVER_RATIO, coverKey, defaultKey, coverSig as shownSig, bookOfKey } from './bookcover.mjs';
import { readRatio as readOf } from '../reader/session.mjs';

extend({
  bmCount: ['{n} bookmarks', '{n} 个书签', 'しおり {n} 件', '책갈피 {n}개'],
  nowReading: ['Reading', '在读', '閲覧中', '읽는 중'],
  unread: ['New', '未读', '未読', '새 책'],
  partN: [
    "{n} folders can't be found for now; their contents are hidden until they're back",
    '有 {n} 个文件夹暂时找不到，其中的内容暂不显示，找回后自动恢复',
    '{n} 個のフォルダーが一時的に見つかりません。戻ると中身も自動で表示されます',
    '폴더 {n}개를 지금 찾을 수 없습니다. 다시 찾으면 내용이 자동으로 표시됩니다',
  ],
});
export function install(ctx, S) {
  const { books, t, fmt, make, icon, safe, shelf } = ctx,
    holder = $('books'),
    { nodes } = S;
  const needs = (...a) => S.needs(...a);
  const queue = (...a) => S.queue(...a);
  const ensureCover = (...a) => S.ensureCover(...a);
  const picFresh = (...a) => S.picFresh(...a);
  const relayoutSoon = (...a) => S.relayoutSoon(...a);
  const mark = (...a) => S.mark(...a);
  const chip = (...a) => S.chip(...a);
  const restoreOne = (...a) => S.restoreOne(...a);
  const cardActions = (...a) => S.cardActions(...a);
  // 阅读进度（读 localStorage）按重画缓存：每次重画（shelf.mjs 的 draw）清空，同一次里每本书只读一次。
  const ratios = new Map();
  S.freshProgress = () => ratios.clear();
  const readRatio = (b) => {
    let r = ratios.get(b.id);
    if (r === undefined) ratios.set(b.id, (r = readOf(b)));
    return r;
  };
  const coverOf = new WeakMap(); // 封面槽 → 书 id
  // 自定义封面（cover.mjs）优先于默认封面；默认封面照常在后台生成，它的摘要用于识别，与自定义封面无关。
  // 默认封面的画面过期（如视频最早的书签变了）时签名带 ~：卡片换一个封面槽，进入视窗时重新生成。
  const coverSig = (b) =>
    b.customCover
      ? shownSig(b)
      : [
          shownSig(b),
          b.fp?.cover?.hash ?? '',
          b.fp?.text ? ctx.title(b) : '',
          ctx.expired(b) || picFresh(b) ? '' : '~',
        ].join('|');
  const ratioOf = (b) => b.customCover?.r || b.coverRatio || COVER_RATIO;
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting) {
          io.unobserve(e.target);
          const b = books.get(coverOf.get(e.target));
          if (b) safe(showCover)(e.target, b);
        }
    },
    { root: holder, rootMargin: '400px 0px' },
  );
  // 文字封面：作品名（长名称换行，超出行数末尾省略），不存图。
  function textCover(slot, b) {
    if (slot.querySelector('.text-cover')) return;
    const s = make('span', 'text-cover');
    const text = make('span');
    bookName(text, ctx.title(b), ctx.virtual.is(b));
    s.append(text);
    slot.append(s);
    slot.classList.add('ready');
  }
  async function showCover(slot, b) {
    if (!b.customCover && !ctx.expired(b) && needs(b, true)) await queue(() => ensureCover(b, true));
    if (b.fp?.text && !b.customCover) return textCover(slot, b);
    const th = (await ctx.getThumb(coverKey(b))) ?? (b.customCover ? await ctx.getThumb(defaultKey(b.id)) : null);
    if (!th) return textCover(slot, b); // 取不到缩略图（过期且没有封面图、媒体封面还没有画面、旧记录）：作品名文字封面，不留空白
    if (slot.querySelector('img')) return;
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.src = th.url;
    slot.append(img);
    slot.classList.add('ready');
    if (Math.abs(ratioOf(b) - th.h / th.w) > 0.01) {
      if (b.customCover) b.customCover.r = th.h / th.w;
      else b.coverRatio = th.h / th.w;
      if (S.viewMode === 'masonry') relayoutSoon();
    }
  }
  // 设置 / 重置封面后只更新这一张卡片（cover.mjs），其余卡片不动；瀑布流里比例变了才重排。
  ctx.refreshCard = (b) => {
    const el = nodes.get(b.id);
    if (el) fill(el, b);
    if (S.viewMode === 'masonry' && shelf.open && S.shown.includes(b)) relayoutSoon();
  };
  // 卡片显示的内容摘要：变了才重建卡片内容（封面节点保留，不重新加载）。
  const sig = (b) =>
    [
      ctx.title(b),
      pagesOf(b),
      [...kindsOf(b)].join(),
      ctx.expired(b) ? 'x' : Math.round(readRatio(b) * 100) + '/' + lostSources(b),
      tagsOf(b).join('\x01'),
      b.place,
      b === ctx.current,
      marksOf(b),
      ratingOf(b),
      coverSig(b),
      ctx.lang,
    ].join('|');
  function card(b) {
    const el = make('article', 'book'),
      pick = make('button', 'pick'),
      cover = make('span', 'cover');
    el.dataset.id = b.id;
    el.setAttribute('role', 'listitem');
    pick.type = 'button';
    pick.tabIndex = -1;
    pick.append(cover);
    el.append(pick);
    pick.onclick = safe(() => {
      const x = books.get(el.dataset.id);
      if (!x) return;
      if (ctx.expired(x)) return ctx.virtual.is(x) ? say(t('virtualGone')) : restoreOne(x); // 虚拟书没有文件夹可恢复，原书恢复后内容自己回来
      ctx.select(x);
      shelf.close();
      ctx.main.focus();
    });
    el._pick = pick;
    fill(el, b);
    return el;
  }
  function fill(el, b) {
    const ex = ctx.expired(b),
      pick = el._pick,
      hash = coverSig(b);
    el._sig = sig(b);
    el.className =
      'book' +
      (b === ctx.current ? ' current' : '') +
      (ex ? ' expired' : '') +
      (S.menuFor() === b.id ? ' menu-open' : '');
    // 封面换了（例如文件夹内容变化）才重新加载，否则保留已显示的图。
    if (!el._cover || el._hash !== hash) {
      const cover = make('span', 'cover');
      if (el._cover) el._cover.replaceWith(cover);
      else pick.firstChild.replaceWith(cover);
      el._cover = cover;
      el._hash = hash;
      coverOf.set(cover, b.id);
      io.observe(cover);
    }
    while (pick.lastChild !== el._cover) pick.lastChild.remove();
    pick.setAttribute('aria-label', ctx.title(b));
    const veil = make('span', 'veil'),
      ratio = ex ? 0 : readRatio(b),
      pct = Math.round(ratio * 100),
      meta = make('span', 'meta'),
      marks = marksOf(b);
    const info = make('span', 'info');
    info.append(make('span', '', pagesOf(b) + ' ' + t('pages')));
    if (marks) {
      const m = make('span', 'marks');
      m.title = fmt('bmCount', { n: marks });
      m.append(icon('bookmark'), String(marks));
      info.append(m);
    }
    meta.append(
      info,
      make('span', ex ? 'lost' : pct ? '' : 'fresh', ex ? t('viewExpired') : pct ? pct + '%' : t('unread')),
    );
    const name = make('strong', 'name');
    bookName(name, ctx.title(b), ctx.virtual.is(b));
    name.title = ctx.title(b); // 书名最多两行，末尾省略，完整书名在提示里
    veil.append(name, meta);
    if (tagsOf(b).length) {
      const tags = make('span', 'tags');
      for (const x of tagsOf(b)) tags.append(chip(x));
      veil.append(tags);
    }
    pick.append(veil);
    // 虚拟书：封面左上角的实底角标（在「正在阅读」「缺卷」之前，那两个让到它右边）。
    if (ctx.virtual.is(b)) {
      const v = virtMark('virt-corner');
      v.title = t('virtualName');
      v.setAttribute('role', 'img');
      v.setAttribute('aria-label', v.title);
      pick.append(v);
    }
    if (ratio > 0) {
      const bar = make('span', 'progress');
      bar.style.setProperty('--p', ratio);
      pick.append(bar);
    }
    if (b === ctx.current) pick.append(make('span', 'badge', t('nowReading')));
    const lost = ex ? 0 : lostSources(b);
    if (lost) {
      const w = make('span', 'part');
      w.title = fmt('partN', { n: lost });
      w.setAttribute('aria-label', w.title);
      w.append(icon('alert'));
      pick.append(w);
    }
    // 封面左下角一行角标（.flags）：书签数（有书签时，实心书签图标），紧挨着它右侧是评分（评过分时；没有书签时评分在最左）。
    const flags = make('span', 'flags');
    if (marks) {
      const m = make('span', 'bm-flag');
      m.title = fmt('bmCount', { n: marks });
      m.setAttribute('aria-label', m.title);
      m.append(icon('bookmark'), make('span', '', String(marks)));
      flags.append(m);
    }
    // 类型角标：含视频 / 音频的书在封面右上角常显对应图标（只有图片的书不显示）。
    const media = ['video', 'audio'].filter((k) => kindsOf(b).has(k));
    if (media.length) {
      const k = make('span', 'kind-flag');
      k.title = media.map((x) => t(KIND_LABEL[x])).join(' · ');
      k.setAttribute('aria-label', k.title);
      for (const x of media) k.append(icon(kindIcon(x)));
      pick.append(k);
    }
    // 评分角标：五角星与分数（未评分不显示），星的颜色按分数（criteria.mjs 的 rateColor）；在左下角那一行里书签数的右侧。
    const r = ratingOf(b);
    if (r != null) {
      const f = make('span', 'rate-flag'),
        star = icon('star');
      f.title = fmt('rateSet', { n: rateText(r) });
      f.setAttribute('aria-label', f.title);
      star.style.color = rateColor(r);
      f.append(star, make('span', '', rateText(r)));
      flags.append(f);
    }
    if (flags.firstChild) pick.append(flags);
    // 操作按钮只在状态（过期、缺卷、书架 / 书库、语言）变化时重建，其余更新不动按钮和打开着的「更多」菜单（actions.mjs）。
    const act = S.actionKey(b, ex, lost);
    if (el._act !== act) {
      const tools = cardActions(b, ex, lost),
        old = el.querySelector(':scope>.actions');
      if (old) old.replaceWith(tools);
      else el.append(tools);
      el._act = act;
    }
    mark(el, el.dataset.id === S.activeId);
    S.paintPick(el); // 多选的选中样式（select.mjs）
  }
  // 别的窗口换了封面缩略图（缓存已由 windows.mjs 清掉）：重新加载这张卡片的封面。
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
