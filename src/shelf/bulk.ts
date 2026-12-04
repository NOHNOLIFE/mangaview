// 书架的批量操作菜单（「批量操作」按钮，在显示模式按钮右侧；悬停、键盘聚焦或点击即展开，移开稍等收起，经 ui/hoverpop.ts 的 morePop）：
// 顶部一行说明对象与数量——多选时（select.ts）是已选的书，这一行右端另有「退出多选」（纯图标按钮）；否则是当前列表里筛选出的全部书。各项作用于这个对象：复制书名 N、移动到顶部 N（保持它们之间的先后，sort.ts 的 S.toTop）、
// 移入书架 / 书库（数量为实际会移动的，移过去的排在最前）、
// 添加到播放列表（含视频、音频的书按显示顺序追加，与卡片上的按钮同一个动作）、导出…（未过期的书，export.ts 的导出对话框，每本各成一份）；多选时另有
// 「随书存档 N」（选中的书里提供随书存档的，bookhib.ts setBookHib：全都开着时勾着、点了全关，否则点了把没开的开上）与「删除已选的书 N」（先确认（ctx.confirm，危险操作），只删除记录，删除后退出多选）。过期书籍页签为复制书名、删除（多选时即「删除已选的书 N」），
// 未多选时另有「批量恢复…」。「清空书架 / 书库」不受选中影响，只在未多选时出现。按钮上的角标是选中数（多选的蓝色）。
// 批量删除、清空的确认框同样补上引用它们的虚拟书数（remove.ts 的 refsNote）。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import type { ShelfViewTab } from './types.ts';
import type { ShelfCounts, ShelfState } from './state.ts';
import { extend } from '../core/lang.ts';
import { $, say, copy } from '../ui/dom.ts';
import { morePop } from '../ui/hoverpop.ts';
import { discardAll, refsNote } from './remove.ts';
import { openExport } from './export.ts';
import { setBookHib } from './bookhib.ts';
import { canHib } from '../core/bookhib.ts';

extend({
  confirmRemoveN: [
    'Delete the records, tags, bookmarks and reading positions of these {n} books? The original files will not be deleted.',
    '删除这 {n} 本书的记录、标签、书签和阅读进度？不会删除原文件。',
    'この {n} 冊の記録・タグ・しおり・読書位置を削除しますか？ 元のファイルは削除されません。',
    '이 {n}권의 기록, 태그, 책갈피, 읽기 위치를 삭제할까요? 원본 파일은 삭제되지 않습니다.',
  ],
  bulkHint: [
    'Right-click books to select them for batch actions',
    '右键点选书，可批量操作',
    '本を右クリックで選ぶと一括操作できます',
    '책을 오른쪽 클릭해 선택하면 일괄 작업을 할 수 있습니다',
  ],
  bulkPicked: ['Selected books: {n}', '已选 {n} 本书', '選択した本 {n} 冊', '선택한 책 {n}권'],
  bulkAll: ['All books: {n}', '全部 {n} 本书', 'すべての本 {n} 冊', '모든 책 {n}권'],
  bulkCopy: ['Copy titles ({n})', '复制书名 {n}', '書名をコピー {n}', '제목 복사 {n}'],
  bulkExit: ['Exit multi-select', '退出多选', '複数選択を終了', '다중 선택 종료'],
  bulkRemove: ['Delete selected books ({n})', '删除已选的书 {n}', '選択した本を削除 {n}', '선택한 책 삭제 {n}'],
  bulkTop: ['Move to top ({n})', '移动到顶部 {n}', '先頭へ移動 {n}', '맨 위로 이동 {n}'],
  bulkToShelf: ['Move to shelf ({n})', '移入书架 {n}', '本棚へ移動 {n}', '책장으로 이동 {n}'],
  bulkToLibrary: ['Move to library ({n})', '移入书库 {n}', 'ライブラリへ移動 {n}', '서고로 이동 {n}'],
  bulkQueue: ['Add to the play list ({n})', '添加到播放列表 {n}', '再生リストに追加 {n}', '재생 목록에 추가 {n}'],
  bulk: ['Batch actions', '批量操作', '一括操作', '일괄 작업'],
  removeAll: ['Delete all ({n})', '全部删除（{n}）', 'すべて削除（{n}）', '모두 삭제 ({n})'],
  clearShelf: ['Clear shelf ({n})', '清空书架（{n}）', '本棚を空にする（{n}）', '책장 비우기 ({n})'],
  clearLibrary: ['Clear library ({n})', '清空书库（{n}）', 'ライブラリを空にする（{n}）', '서고 비우기 ({n})'],
  confirmClearShelf: [
    'Clear the shelf? This deletes the records, tags, bookmarks and reading positions of all {n} books on it. The original files will not be deleted.',
    '清空书架？将删除书架上全部 {n} 本书的记录、标签、书签和阅读进度，不会删除原文件。',
    '本棚を空にしますか？ 本棚にある {n} 冊すべての記録・タグ・しおり・読書位置を削除します。元のファイルは削除されません。',
    '책장을 비울까요? 책장에 있는 {n}권 모두의 기록, 태그, 책갈피, 읽기 위치가 삭제됩니다. 원본 파일은 삭제되지 않습니다.',
  ],
  confirmClearLibrary: [
    'Clear the library? This deletes the records, tags, bookmarks and reading positions of all {n} books in it. The original files will not be deleted.',
    '清空书库？将删除书库中全部 {n} 本书的记录、标签、书签和阅读进度，不会删除原文件。',
    'ライブラリを空にしますか？ ライブラリにある {n} 冊すべての記録・タグ・しおり・読書位置を削除します。元のファイルは削除されません。',
    '서고를 비울까요? 서고에 있는 {n}권 모두의 기록, 태그, 책갈피, 읽기 위치가 삭제됩니다. 원본 파일은 삭제되지 않습니다.',
  ],
  clearedN: ['{n} deleted', '已删除 {n} 本', '{n} 冊を削除しました', '{n}권 삭제됨'],
});
const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
export function install(ctx: Ctx, S: ShelfState): void {
  const { books, t, fmt, make, icon, safe } = ctx;
  const inView = (b: Book, v?: Parameters<ShelfState['inView']>[1]) => S.inView(b, v);
  const restoreBatch = () => S.restoreBatch();
  async function clearPlace(place: ShelfViewTab): Promise<void> {
    const list = [...books.values()].filter((b) => inView(b, place));
    if (
      !list.length ||
      !(await ctx.confirm(
        fmt(place === 'shelf' ? 'confirmClearShelf' : 'confirmClearLibrary', { n: list.length }) + refsNote(list),
        {
          ok: fmt(place === 'shelf' ? 'clearShelf' : 'clearLibrary', { n: list.length }),
          danger: true,
        },
      ))
    )
      return;
    await discardAll(list);
    say(fmt('clearedN', { n: list.length }));
    S.changed();
  }
  async function removeAll(list: Book[]): Promise<void> {
    if (
      !(await ctx.confirm(fmt('confirmRemoveN', { n: list.length }) + refsNote(list), {
        ok: fmt('removeAll', { n: list.length }),
        danger: true,
      }))
    )
      return;
    await discardAll(list);
    S.changed();
  }
  // 删除已选的书：确认后只删除记录，之后退出多选。
  async function removePicked(list: Book[]): Promise<void> {
    if (
      !list.length ||
      !(await ctx.confirm(fmt('confirmRemoveN', { n: list.length }) + refsNote(list), {
        ok: fmt('bulkRemove', { n: list.length }),
        danger: true,
      }))
    )
      return;
    await discardAll(list);
    say(fmt('clearedN', { n: list.length }));
    S.clearPicks();
    S.changed();
  }
  let counts: ShelfCounts = { shelf: 0, library: 0, all: 0, expired: 0 };
  // counts：各页签的书数（shelf.ts 的 draw 传入）；只有选中变化时（select.ts）不传，沿用上次的。
  function drawBulk(c: ShelfCounts = counts): void {
    counts = c;
    const acts = byId('bulkActions'),
      picking = S.picking(),
      list = picking ? S.pickedBooks() : S.shown,
      bb = byId<HTMLButtonElement>('bulkBtn');
    const head = make('div', 'bulk-head' + (picking ? ' picking' : ''));
    head.append(make('p', '', fmt(picking ? 'bulkPicked' : 'bulkAll', { n: list.length })));
    if (picking) {
      // 「退出多选」（纯图标按钮）：与 Esc 相同，取消全部选中；菜单随之收起，焦点回到批量按钮（不因此再弹出）。
      const quit = ctx.iconButton(
        'exit',
        t('bulkExit'),
        () => {
          byId('bulkPop').hidePopover();
          S.clearPicks();
          bb.focus();
        },
        'bulk-exit',
      );
      head.append(quit);
    }
    acts.replaceChildren(head);
    let n = 0;
    const btn = (name: string, label: string, fn: () => unknown, cls = ''): void => {
      const el = make('button', cls);
      el.type = 'button';
      el.append(icon(name), make('span', '', label));
      el.onclick = safe(async () => {
        if (byId('bulkPop').matches(':popover-open')) byId('bulkPop').hidePopover();
        await fn();
      });
      acts.append(el);
      n++;
    };
    if (list.length) btn('copy', fmt('bulkCopy', { n: list.length }), () => copy(list.map(ctx.title).join('\n')));
    if (list.length) btn('to-top', fmt('bulkTop', { n: list.length }), () => S.toTop(list));
    const removeItem = () =>
      btn('trash', fmt('bulkRemove', { n: list.length }), () => removePicked(S.pickedBooks()), 'danger');
    if (S.view === 'expired') {
      if (!picking) btn('link', t('restoreAll'), restoreBatch);
      if (picking) removeItem();
      else if (list.length) btn('trash', fmt('removeAll', { n: list.length }), () => removeAll(list), 'danger');
    } else {
      const toShelf = list.filter((b) => b.place !== 'shelf'),
        toLib = list.filter((b) => b.place !== 'library'),
        media = list.filter((b) => S.queueable(b, ctx.expired(b)));
      if (toShelf.length) btn('library', fmt('bulkToShelf', { n: toShelf.length }), () => S.move(toShelf, 'shelf'));
      if (toLib.length) btn('archive', fmt('bulkToLibrary', { n: toLib.length }), () => S.move(toLib, 'library'));
      if (media.length) btn('list-plus', fmt('bulkQueue', { n: media.length }), () => S.addToQueue(media));
      const exportable = list.filter((b) => !ctx.expired(b));
      if (exportable.length) btn('export', fmt('bulkExport', { n: exportable.length }), () => openExport(exportable));
      // 随书存档（bookhib.ts）：对选中的、提供它的书一次开 / 关；全都开着时勾着（再点即全关），否则点了把没开的开上。
      const hib = picking ? list.filter((b) => canHib(b) && (b.hibSync || !ctx.expired(b))) : [];
      if (hib.length) {
        const on = hib.every((b) => b.hibSync);
        btn('check', fmt('bookHibN', { n: hib.length }), async () => {
          await setBookHib(hib, !on);
          drawBulk(); // 勾选状态随之更新
        });
        const el = acts.lastElementChild as HTMLElement;
        el.setAttribute('aria-pressed', String(on));
        if (!on) (el.firstElementChild as HTMLElement | null)?.style.setProperty('visibility', 'hidden'); // 不勾时对勾不显示，位置照留
      }
      if (picking) removeItem();
      // 清空：书架 / 书库整个列表（不受搜索、筛选和选中影响），确认后删除记录；多选时不显示，免得误以为只清空选中的。
      const place = S.view,
        whole = place === 'all' ? 0 : counts[place];
      if (whole && !picking)
        btn(
          'trash',
          fmt(place === 'shelf' ? 'clearShelf' : 'clearLibrary', { n: whole }),
          () => clearPlace(place),
          'danger',
        );
    }
    bb.disabled = !n;
    bb.title = t('bulk') + ' · ' + t('bulkHint');
    bb.setAttribute('aria-label', bb.title + (picking ? ' · ' + fmt('bulkPicked', { n: list.length }) : ''));
    byId('bulkBadge').textContent = picking ? String(list.length) : '';
  }
  // 悬停 / 聚焦 / 点击即展开。菜单刚收起（Esc、点了菜单项、退出多选）时焦点回到按钮不再把它弹出来。
  const bb = byId<HTMLButtonElement>('bulkBtn');
  let quiet = false;
  byId('bulkPop').addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'closed') return;
    quiet = true;
    setTimeout(() => (quiet = false));
  });
  bb.addEventListener('focusin', (e) => quiet && e.stopImmediatePropagation());
  morePop(bb, byId('bulkPop'));
  S.drawBulk = drawBulk;
}
