// 书架卡片多选状态（右键 / Shift+右键）。
import type { Ctx } from '../types/ctx.ts';
import type { BookId } from '../types/model.ts';
import type { CardEl, ShelfState } from './state.ts';
import { extend } from '../core/lang.ts';
import { pickRange } from '../core/selection.ts';
import { setPicked } from '../ui/tilekit.ts';

extend({
  picked: ['Selected', '已选中', '選択中', '선택됨'],
});
export function install(ctx: Ctx, S: ShelfState): void {
  const { t } = ctx;
  const shelf = ctx.shelf as HTMLDialogElement;
  S.picked = new Set();
  let anchor: BookId | null = null;
  S.picking = () => S.picked.size > 0;
  function paint(el: CardEl): void {
    const on = S.picked.has(el.dataset.id as BookId);
    el.classList.toggle('picked', on); // 保留旧类名作选择器钩子
    setPicked(el, on);
    if (on) el._pick.setAttribute('aria-description', t('picked'));
    else el._pick.removeAttribute('aria-description');
  }
  function changed(ids: Iterable<BookId>): void {
    S.grid.classList.toggle('picking', S.picking());
    for (const id of ids) {
      const el = S.nodes.get(id);
      if (el) paint(el);
    }
    S.drawBulk();
  }
  function clear() {
    if (!S.picked.size && !anchor) return;
    const was = [...S.picked];
    S.picked.clear();
    anchor = null;
    changed(was);
  }
  // 摘下的卡片（虚拟列表里暂时不在文档中的）也一并更新，重新挂上时不必重建。
  function prune() {
    const ids = new Set(S.shown.map((b) => b.id));
    const gone = [];
    for (const id of S.picked)
      if (!ids.has(id)) {
        S.picked.delete(id);
        gone.push(id);
      }
    if (anchor && !ids.has(anchor)) anchor = null;
    S.grid.classList.toggle('picking', S.picking());
    for (const id of gone) {
      const el = S.nodes.get(id);
      if (el) paint(el);
    }
  }
  S.grid.addEventListener('contextmenu', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('.book');
    if (!el) return;
    e.preventDefault();
    const id = el.dataset.id as BookId;
    let touched = [id];
    if (e.shiftKey && anchor) {
      touched = pickRange(
        S.shown.map((b) => b.id),
        anchor,
        id,
      );
      for (const x of touched) S.picked.add(x);
    } else if (S.picked.has(id)) S.picked.delete(id);
    else S.picked.add(id);
    anchor = id;
    changed(touched);
  });
  // Esc：有选中时先取消全部选中（不关闭书架）；弹出层、输入框里的 Esc 由它们自己处理。
  S.onEscape((e) => {
    if (!S.picking() || shelf.querySelector(':popover-open')) return false;
    const el = e.target as Element | null;
    if (el?.closest?.('input,textarea,select') || (el !== document.body && !shelf.contains(el))) return false;
    clear();
    return true;
  });
  shelf.addEventListener('close', () => {
    if (!shelf.open) clear();
  });
  S.paintPick = paint;
  S.clearPicks = clear;
  S.prunePicks = prune;
  S.pickedBooks = () => S.shown.filter((b) => S.picked.has(b.id));
}
