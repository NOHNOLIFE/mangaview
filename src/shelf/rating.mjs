// 书的评分：卡片上的「评分」按钮（actions.mjs 排进卡片的按钮行）与它弹出的一串 10 颗五角星（书架里共用一个弹出层 #ratePop，点击评分按钮弹出）。
// 评分是书的字段 rating（1–10，步进 0.5；没有即未评分），经 ctx.persist 保存（多窗口按字段合并、随备份导出）；取值、显示、配色、星的填充见 criteria.mjs。
// - 每颗星左半 / 右半各 0.5 分（最低 1 分）：悬停预览、点击即保存并收起；键盘 ← → 每次 0.5（↑ ↓ 同），Home / End 到 1 / 10，回车确认，Esc 取消；
//   「清除评分」删掉这个字段。弹出层里显示（预览中的）分数，星按分数配色（与封面上的评分角标同一个函数）。
// - 保存后只增量重画（S.draw），设了评分筛选时这本书随之进出列表；收起后焦点回到评分按钮。
import { extend } from '../core/lang.mjs';
import { $ } from './util.mjs';
import { STARS, RATE_MIN, RATE_MAX, ratingOf, rateText, rateColor, starFill, starValue, rateKey } from './criteria.mjs';
import { placeAbove } from '../ui/hoverpop.mjs';

extend({
  rate: ['Rate', '评分', '評価', '평점 매기기'],
  rateClear: ['Clear rating', '清除评分', '評価を消去', '평점 지우기'],
  rateNone: ['Not rated', '未评分', '未評価', '평점 없음'],
});
export function install(ctx, S) {
  const { books, t, make, icon, iconButton, safe, shelf } = ctx;
  const pop = make('div', 'menu-pop rate-pop'),
    stars = make('div', 'rp-stars'),
    num = make('span', 'rp-num'),
    clear = iconButton('close', t('rateClear'), () => save(null), 'rp-clear');
  pop.id = 'ratePop';
  pop.popover = 'auto';
  pop.setAttribute('role', 'dialog');
  stars.tabIndex = 0;
  stars.setAttribute('role', 'slider');
  stars.setAttribute('aria-valuemin', String(RATE_MIN));
  stars.setAttribute('aria-valuemax', String(RATE_MAX));
  for (let i = 1; i <= STARS; i++) {
    const s = make('span', 'rp-star'),
      fg = icon('star');
    s.dataset.i = i;
    fg.classList.add('fg');
    s.append(icon('star'), fg);
    stars.append(s);
  }
  pop.append(stars, num, clear);
  $('cardMenu').after(pop);
  let forId = null, // 弹出层所属的书 id
    btnOf = null, // 打开它的评分按钮
    picked = null; // 键盘调整中的分数（未调整时为 null，显示已保存的分数）
  const saved = () => ratingOf(books.get(forId));
  // 按分数画星与数字（v 为 null 即未评分）。
  function paint(v) {
    stars.style.setProperty('--rc', rateColor(v) || 'transparent');
    for (const s of stars.children) s.style.setProperty('--f', starFill(v, +s.dataset.i));
    num.textContent = v == null ? '–' : rateText(v);
    num.title = v == null ? t('rateNone') : '';
    stars.setAttribute('aria-valuenow', String(v ?? RATE_MIN));
    stars.setAttribute('aria-valuetext', v == null ? t('rateNone') : rateText(v));
  }
  const rest = () => paint(picked ?? saved());
  function close(refocus) {
    if (pop.matches(':popover-open')) pop.hidePopover();
    if (refocus && btnOf?.isConnected) btnOf.focus({ preventScroll: true });
  }
  function open(b, btn) {
    S.closeMenu?.();
    close(false);
    forId = b.id;
    btnOf = btn;
    picked = null;
    pop.setAttribute('aria-label', t('rate') + ' · ' + ctx.title(b));
    stars.setAttribute('aria-label', t('rate'));
    clear.title = t('rateClear');
    clear.setAttribute('aria-label', clear.title);
    clear.disabled = ratingOf(b) == null;
    rest();
    pop.showPopover();
    btn.setAttribute('aria-expanded', 'true');
    placeAbove(btn, pop);
    stars.focus({ preventScroll: true });
  }
  async function save(v) {
    const b = books.get(forId);
    close(true);
    if (!b || ratingOf(b) === v) return;
    if (v == null) delete b.rating;
    else b.rating = v;
    await ctx.persist(b);
    S.draw();
    ctx.emit('books');
  }
  // 指针所在的半颗星对应的分数。
  function at(e) {
    const s = e.target.closest?.('.rp-star');
    if (!s) return null;
    const r = s.getBoundingClientRect();
    return starValue(+s.dataset.i, e.clientX < r.left + r.width / 2);
  }
  stars.addEventListener('pointermove', (e) => {
    const v = at(e);
    if (v != null) paint(v);
  });
  stars.addEventListener('pointerleave', rest);
  stars.addEventListener(
    'click',
    safe((e) => {
      const v = at(e);
      if (v != null) return save(v);
    }),
  );
  stars.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (picked != null) save(picked);
      else close(true);
      return;
    }
    const v = rateKey(picked ?? saved(), e.key);
    if (v == null) return;
    e.preventDefault();
    e.stopPropagation();
    picked = v;
    paint(v);
  });
  // 收起（含点到外面的自动收起）时同步进行，换到另一本书时不会把新按钮的状态改掉。
  pop.addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'closed') return;
    btnOf?.setAttribute('aria-expanded', 'false');
    picked = null;
  });
  // Esc 只取消评分并回到评分按钮，不关闭书架（先于书架里其他弹出层的 Esc 处理）。
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !shelf.open || !pop.matches(':popover-open')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close(true);
    },
    true,
  );
  $('books').addEventListener('scroll', () => close(false), { passive: true });
  shelf.addEventListener('close', () => close(false));
  // 卡片上的评分按钮。弹出层开着时再点它：弹出层在按下时已自动收起，按“再点一次即关闭”处理，不重新打开。
  S.rateButton = (b) => {
    const btn = iconButton('star', t('rate'), () => {}, 'rate');
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'ratePop');
    let wasOpen = false;
    btn.addEventListener('pointerdown', () => {
      wasOpen = pop.matches(':popover-open') && btnOf === btn;
    });
    btn.onclick = () => {
      if (wasOpen || (pop.matches(':popover-open') && btnOf === btn)) {
        wasOpen = false;
        return close(true);
      }
      const x = books.get(b.id);
      if (x) open(x, btn);
    };
    return btn;
  };
  S.closeRate = () => close(false);
}
