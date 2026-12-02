// 书架的多选（批量操作的对象）：在书卡片上点右键即选中 / 取消选中这本书并进入多选模式，Shift+右键选中从上一次点选的书到这本之间的一段
// （按当前显示顺序，见 core/selection.ts 的 pickRange）；左键照常打开书；Esc 或批量操作菜单里的「退出多选」（bulk.ts）取消全部选中，
// 选中数为 0 即退出多选模式。选中样式是图片化列表的多选通道（tilekit 的 setPicked：整格蓝罩 + TL 的勾，不画环），与「正在读」（强调色环）、悬停（白环）各自独立。
// 关闭 / 打开书架、切换页签、切换书架预设或点「空白预设」时退出（S.clearPicks）；被筛选掉、被删除的书在重画时从选中里去掉（S.prunePicks）。
// 选中状态按书 id 记在 S.picked，卡片（虚拟列表里重建、复用的）在 fill 时经 S.paintPick 画出选中样式；批量按钮上的选中数见 bulk.ts。
// 选中变化只重画受影响的那几张卡片（右键点的一张 / Shift 选的一段 / 退出多选时原来选中的），不遍历全部卡片。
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
  let anchor: BookId | null = null; // 上一次点选的书 id（Shift+右键的起点）
  S.picking = () => S.picked.size > 0;
  function paint(el: CardEl): void {
    const on = S.picked.has(el.dataset.id as BookId);
    el.classList.toggle('picked', on); // 旧类名，留作钩子
    setPicked(el, on);
    if (on) el._pick.setAttribute('aria-description', t('picked'));
    else el._pick.removeAttribute('aria-description');
  }
  // ids：这次变化涉及的书 id。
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
  // 重画时：只保留仍在当前列表里的书（筛选掉、删除、移出当前页签的都去掉）。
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
