// 书籍评分弹出层及阅读/书架长按数字键快捷评分。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId } from '../types/model.ts';
import type { HoldRing } from '../ui/types.ts';
import type { ShelfState } from './state.ts';
import { extend } from '../core/lang.ts';
import { $ as byId } from '../ui/dom.ts';
import { STARS, RATE_MIN, RATE_MAX, ratingOf, rateText, rateColor, starFill, starValue, rateKey } from './criteria.ts';
import { placeAbove } from '../ui/hoverpop.ts';
import { tileButton } from '../ui/tilekit.ts';

extend({
  rate: ['Rate', '评分', '評価', '평점 매기기'],
  rateClear: ['Clear rating', '清除评分', '評価を消去', '평점 지우기'],
  rateNone: ['Not rated', '未评分', '未評価', '평점 없음'],
  rateKeep: ['Keep holding to rate {n}', '继续按住评 {n} 分', '押し続けると {n} 点で評価', '계속 누르면 {n}점'],
  rateSet: ['Rating {n}', '评分 {n}', '評価 {n}', '평점 {n}'],
});
const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId(id) as T;
const SHOW = 150, // 与长按 F / Enter 书签时序一致（进度环填充动画 0.4s）
  HOLD = 550;
// 用 e.code 按物理键位取 1–10 分，避免受输入法或键盘布局影响（0 对应 10 分）。
const digitRating = (code: string): number | null => (/^Digit\d$/.test(code) ? +code[5] || 10 : null);
interface Press {
  code: string;
  ring: HoldRing;
  done: boolean;
  show?: number;
  add?: number;
}
export function install(ctx: Ctx, S: ShelfState): void {
  const { books, t, fmt, make, icon, iconButton, safe } = ctx;
  const shelf = ctx.shelf as HTMLDialogElement;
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
    s.dataset.i = String(i);
    fg.classList.add('fg');
    s.append(icon('star'), fg);
    stars.append(s);
  }
  pop.append(stars, num, clear);
  $('cardMenu').after(pop);
  let forId: BookId | null = null,
    btnOf: HTMLElement | null = null,
    picked: number | null = null; // 键盘预览值（null 时显示已保存评分）
  const bookOf = () => (forId == null ? undefined : books.get(forId));
  const saved = (): number | null => ratingOf(bookOf());
  function paint(v: number | null): void {
    stars.style.setProperty('--rc', rateColor(v) || 'transparent');
    for (const s of stars.children as HTMLCollectionOf<HTMLElement>)
      s.style.setProperty('--f', String(starFill(v, +(s.dataset.i as string))));
    num.textContent = v == null ? '–' : rateText(v);
    num.title = v == null ? t('rateNone') : '';
    stars.setAttribute('aria-valuenow', String(v ?? RATE_MIN));
    stars.setAttribute('aria-valuetext', v == null ? t('rateNone') : rateText(v));
  }
  const rest = () => paint(picked ?? saved());
  function close(refocus: boolean): void {
    if (pop.matches(':popover-open')) pop.hidePopover();
    if (refocus && btnOf?.isConnected) btnOf.focus({ preventScroll: true });
  }
  function open(b: Book, btn: HTMLElement): void {
    S.closeMenu();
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
  async function save(v: number | null): Promise<void> {
    const b = bookOf();
    close(true);
    if (!b || ratingOf(b) === v) return;
    if (v == null) delete b.rating;
    else b.rating = v;
    await ctx.persist(b);
    S.cardChanged(b);
    ctx.emit('books');
  }
  function at(e: MouseEvent): number | null {
    const s = (e.target as Element).closest?.<HTMLElement>('.rp-star');
    if (!s) return null;
    const r = s.getBoundingClientRect();
    return starValue(+(s.dataset.i as string), e.clientX < r.left + r.width / 2);
  }
  stars.addEventListener('pointermove', (e) => {
    const v = at(e);
    if (v != null) paint(v);
  });
  stars.addEventListener('pointerleave', rest);
  stars.addEventListener(
    'click',
    safe((e: MouseEvent) => {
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
  S.onEscape(() => {
    if (!pop.matches(':popover-open')) return false;
    close(true);
    return true;
  });
  $('books').addEventListener('scroll', () => close(false), { passive: true });
  shelf.addEventListener('close', () => close(false));
  // 弹出层在 pointerdown 时已因 popover=auto 自动收起，故记录 wasOpen 实现“再点即关闭”。
  S.rateButton = (b: Book) => {
    const btn = tileButton('star', t('rate'));
    btn.classList.add('rate');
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
  // 弹层关闭时释放卡片悬停锁定（S.unpin）。
  S.openRate = open;
  S.rating = () => (pop.matches(':popover-open') ? forId : null);
  pop.addEventListener('toggle', (e) => {
    if (e.newState === 'closed') S.unpin?.();
  });

  // 书架 dialog 位于 top layer，挂在 body 上的进度环会被遮挡，在书架中评分时需临时移入 shelf。
  const ringEl = document.querySelector('.hold');
  const ringIn = (box: HTMLElement) => {
    if (ringEl && ringEl.parentNode !== box) box.append(ringEl);
  };
  let press: Press | null = null;
  function cancelPress() {
    if (!press) return;
    clearTimeout(press.show);
    clearTimeout(press.add);
    if (!press.done) press.ring.hide();
    press = null;
  }
  async function setRating(b: Book, v: number): Promise<void> {
    if (!books.has(b.id) || ratingOf(b) === v) return;
    b.rating = v;
    await ctx.persist(b);
    S.cardChanged(b);
    ctx.emit('books');
  }
  function begin(e: KeyboardEvent, book: Book, inShelf: boolean): void {
    const v = digitRating(e.code) as number, // 调用方已用 plainKey 确认是数字键
      ring = ctx.ring;
    e.preventDefault();
    if (e.repeat || press) return;
    ringIn(inShelf ? shelf : document.body);
    const p: Press = (press = { code: e.code, ring, done: false });
    p.show = setTimeout(() => ring.show('star', fmt('rateKeep', { n: rateText(v) })), SHOW);
    p.add = setTimeout(() => {
      p.done = true;
      press = null;
      ring.done('star', fmt('rateSet', { n: rateText(v) }));
      safe(setRating)(book, v);
    }, HOLD);
  }
  const plainKey = (e: KeyboardEvent) =>
    digitRating(e.code) != null && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
  ctx.keys.push({
    down(e) {
      if (!plainKey(e) || !ctx.current) return false;
      begin(e, ctx.current, false);
      return true;
    },
    up(e) {
      if (press?.code === e.code) cancelPress();
    },
    blur: cancelPress,
  });
  // 书架打开时（阅读区的全局快捷键在对话框打开时让路，这里另外接）：作用于选中的卡片。
  window.addEventListener('keydown', (e) => {
    if (!shelf.open || !plainKey(e) || e.isComposing) return;
    if ((e.target as Element | null)?.closest?.('input,select,textarea,[contenteditable="true"]')) return;
    if ([...document.querySelectorAll('dialog[open]')].some((d) => d !== shelf && !d.classList.contains('overview')))
      return;
    if (shelf.querySelector(':popover-open')) return;
    const b = S.activeId == null ? undefined : books.get(S.activeId);
    if (b) begin(e, b, true);
  });
  shelf.addEventListener('close', () => {
    if (ringEl?.parentNode === shelf) {
      cancelPress();
      ctx.ring.hide();
      ringIn(document.body);
    }
  });
}
