// 书的评分：卡片上的「评分」按钮（actions.ts 排进卡片的按钮行）与它弹出的一串 10 颗五角星（书架里共用一个弹出层 #ratePop，点击评分按钮弹出）。
// 评分是书的字段 rating（1–10，步进 0.5；没有即未评分），经 ctx.persist 保存（多窗口按字段合并、随备份导出）；取值、显示、配色、星的填充见 criteria.ts。
// - 每颗星左半 / 右半各 0.5 分（最低 1 分）：悬停预览、点击即保存并收起；键盘 ← → 每次 0.5（↑ ↓ 同），Home / End 到 1 / 10，回车确认，Esc 取消；
//   「清除评分」删掉这个字段。弹出层里显示（预览中的）分数，星按分数配色（与封面上的评分角标同一个函数）。
// - 保存后只更新这张卡片（S.cardChanged；设了筛选时整个重画，这本书随之进出列表）；收起后焦点回到评分按钮。
// - 快捷键：主键盘（字母上方一排）的数字键 1–9、0 长按评 1–10 分（0 为 10 分）：按下 SHOW 后出现长按进度环（ui/dom.ts holdRing，
//   与长按 F / Enter 添加书签同一套），满 HOLD 即保存，并在进度环处用亮色提示「评分 N」；提前松开取消，按键重复不响应。
//   阅读时作用于当前书（经 ctx.keys 接入，输入框内、对话框打开时、带修饰键时由 reader/keys.ts 让路）；书架打开时作用于选中的卡片
//   （S.activeId：键盘焦点或悬停），进度环这时搬进书架对话框（顶层）；输入框内、书架上另有对话框或弹出层时、带修饰键时不响应。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId } from '../types/model.ts';
import type { HoldRing } from '../ui/types.ts';
import type { ShelfState } from './types.ts';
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
const SHOW = 150, // 按下多久后出现进度环、满多久评分（与长按 F / Enter 添加书签相同；进度环的填充动画 0.4 秒）
  HOLD = 550;
// 数字键对应的分数：Digit1–Digit9 为 1–9，Digit0 为 10；不是主键盘的数字键为 null（按物理键位，与输入法、布局无关）。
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
  let forId: BookId | null = null, // 弹出层所属的书 id
    btnOf: HTMLElement | null = null, // 打开它的评分按钮
    picked: number | null = null; // 键盘调整中的分数（未调整时为 null，显示已保存的分数）
  const bookOf = () => (forId == null ? undefined : books.get(forId));
  const saved = (): number | null => ratingOf(bookOf());
  // 按分数画星与数字（v 为 null 即未评分）。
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
  // 指针所在的半颗星对应的分数。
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
  // 卡片上的评分按钮。弹出层开着时再点它：弹出层在按下时已自动收起，按“再点一次即关闭”处理，不重新打开。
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
  // 评分弹层：开着时钉住这张卡片的悬停（layout.ts 的 pin），收起后放开（S.unpin）；窄卡片上评分收进「更多」菜单，那时以「更多」为锚点。
  S.openRate = open;
  S.rating = () => (pop.matches(':popover-open') ? forId : null);
  pop.addEventListener('toggle', (e) => {
    if (e.newState === 'closed') S.unpin?.();
  });

  // ---- 评分快捷键（见文件开头）。
  // 进度环（ctx.ring，全应用一个）在书架里评分时搬进书架对话框，显示在它之上（对话框在顶层，挂在 body 上的会被盖住），阅读时放回 body。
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
  // 写入评分：没变就不保存；书架开着时增量重画。
  async function setRating(b: Book, v: number): Promise<void> {
    if (!books.has(b.id) || ratingOf(b) === v) return;
    b.rating = v;
    await ctx.persist(b);
    S.cardChanged(b);
    ctx.emit('books');
  }
  // 开始长按：book 为评分的对象，ring 为显示进度的长按进度环。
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
