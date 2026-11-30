// 书架的批量操作菜单（「批量操作」按钮，在显示模式按钮右侧；悬停、键盘聚焦或点击即展开，移开稍等收起，经 ui/hoverpop.mjs 的 morePop）：
// 顶部一行说明对象与数量——多选时（select.mjs）是已选的书，这一行右端另有「退出多选」（纯图标按钮）；否则是当前列表里筛选出的全部书。各项作用于这个对象：复制书名 N、移动到顶部 N（保持它们之间的先后，sort.mjs 的 S.toTop）、
// 移入书架 / 书库（数量为实际会移动的，移过去的排在最前）、
// 添加到播放列表（含视频、音频的书按显示顺序追加，与卡片上的按钮同一个动作，浏览器不支持画中画时没有）；多选时另有
// 「删除已选书籍 N」（先确认（ctx.confirm，危险操作），只删除记录，删除后退出多选）。过期书籍页签为复制书名、删除（多选时即「删除已选书籍 N」），
// 未多选时另有「批量恢复…」。「清空书架 / 书库」不受选中影响，只在未多选时出现。按钮上的角标是选中数（多选的蓝色）。
import { extend } from '../core/lang.mjs';
import { $ } from '../ui/dom.mjs';
import { morePop } from '../ui/hoverpop.mjs';
import { discardAll } from './remove.mjs';

extend({
  bulkHint: [
    'Right-click books to select them for batch actions',
    '鼠标右键点选书籍进入批量选择',
    '本を右クリックで選んで一括操作',
    '책을 마우스 오른쪽 버튼으로 눌러 일괄 선택',
  ],
  bulkPicked: ['Selected books: {n}', '已选书籍 {n} 本', '選択した本 {n} 冊', '선택한 책 {n}권'],
  bulkAll: ['All books: {n}', '全部书籍 {n} 本', 'すべての本 {n} 冊', '모든 책 {n}권'],
  bulkCopy: ['Copy titles ({n})', '复制书名 {n}', '書名をコピー {n}', '제목 복사 {n}'],
  bulkExit: ['Exit multi-select', '退出多选', '複数選択を終了', '다중 선택 종료'],
  bulkRemove: ['Delete selected books ({n})', '删除已选书籍 {n}', '選択した本を削除 {n}', '선택한 책 삭제 {n}'],
  confirmRemovePicked: [
    'Delete the records, tags and bookmarks of the {n} selected books? The original files will not be deleted.',
    '删除已选的 {n} 本书的记录、标签和书签？不会删除原文件。',
    '選択した {n} 冊の記録・タグ・しおりを削除しますか？ 元のファイルは削除されません。',
    '선택한 {n}권의 기록, 태그, 책갈피를 삭제할까요? 원본 파일은 삭제되지 않습니다.',
  ],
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
    '清空书架？将删除书架上全部 {n} 本书的记录、标签、书签和进度，不会删除原文件。',
    '本棚を空にしますか？ 本棚にある {n} 冊すべての記録・タグ・しおり・読書位置を削除します。元のファイルは削除されません。',
    '책장을 비울까요? 책장에 있는 {n}권 모두의 기록, 태그, 책갈피, 읽기 위치가 삭제됩니다. 원본 파일은 삭제되지 않습니다.',
  ],
  confirmClearLibrary: [
    'Clear the library? This deletes the records, tags, bookmarks and reading positions of all {n} books in it. The original files will not be deleted.',
    '清空书库？将删除书库中全部 {n} 本书的记录、标签、书签和进度，不会删除原文件。',
    'ライブラリを空にしますか？ ライブラリにある {n} 冊すべての記録・タグ・しおり・読書位置を削除します。元のファイルは削除されません。',
    '서고를 비울까요? 서고에 있는 {n}권 모두의 기록, 태그, 책갈피, 읽기 위치가 삭제됩니다. 원본 파일은 삭제되지 않습니다.',
  ],
  clearedN: ['{n} deleted', '已删除 {n} 本', '{n} 冊を削除しました', '{n}권 삭제됨'],
  confirmRemoveAll: [
    'Delete the records, tags and bookmarks of these {n} books? The original files will not be deleted.',
    '删除这 {n} 本书的记录、标签和书签？不会删除原文件。',
    '{n} 冊の記録・タグ・しおりを削除しますか？ 元のファイルは削除されません。',
    '{n}권의 기록, 태그, 책갈피를 삭제할까요? 원본 파일은 삭제되지 않습니다.',
  ],
});
export function install(ctx, S) {
  const { books, t, fmt, notice, make, icon, safe } = ctx;
  const inView = (...a) => S.inView(...a);
  const restoreBatch = (...a) => S.restoreBatch(...a);
  async function clearPlace(place) {
    const list = [...books.values()].filter((b) => inView(b, place));
    if (
      !list.length ||
      !(await ctx.confirm(fmt(place === 'shelf' ? 'confirmClearShelf' : 'confirmClearLibrary', { n: list.length }), {
        ok: fmt(place === 'shelf' ? 'clearShelf' : 'clearLibrary', { n: list.length }),
        danger: true,
      }))
    )
      return;
    await discardAll(list);
    notice(null, fmt('clearedN', { n: list.length }));
    S.changed();
  }
  async function removeAll(list) {
    if (
      !(await ctx.confirm(fmt('confirmRemoveAll', { n: list.length }), {
        ok: fmt('removeAll', { n: list.length }),
        danger: true,
      }))
    )
      return;
    await discardAll(list);
    S.changed();
  }
  // 删除已选的书：确认后只删除记录，之后退出多选。
  async function removePicked(list) {
    if (
      !list.length ||
      !(await ctx.confirm(fmt('confirmRemovePicked', { n: list.length }), {
        ok: fmt('bulkRemove', { n: list.length }),
        danger: true,
      }))
    )
      return;
    await discardAll(list);
    notice(null, fmt('clearedN', { n: list.length }));
    S.clearPicks();
    S.changed();
  }
  let counts = { shelf: 0, library: 0, all: 0, expired: 0 };
  // counts：各页签的书数（shelf.mjs 的 draw 传入）；只有选中变化时（select.mjs）不传，沿用上次的。
  function drawBulk(c = counts) {
    counts = c;
    const acts = $('bulkActions'),
      picking = S.picking(),
      list = picking ? S.pickedBooks() : S.shown,
      bb = $('bulkBtn');
    const head = make('div', 'bulk-head' + (picking ? ' picking' : ''));
    head.append(make('p', '', fmt(picking ? 'bulkPicked' : 'bulkAll', { n: list.length })));
    if (picking) {
      // 「退出多选」（纯图标按钮）：与 Esc 相同，取消全部选中；菜单随之收起，焦点回到批量按钮（不因此再弹出）。
      const quit = ctx.iconButton(
        'exit',
        t('bulkExit'),
        () => {
          $('bulkPop').hidePopover();
          S.clearPicks();
          bb.focus();
        },
        'bulk-exit',
      );
      head.append(quit);
    }
    acts.replaceChildren(head);
    let n = 0;
    const btn = (name, label, fn, cls = '') => {
      const el = make('button', cls);
      el.type = 'button';
      el.append(icon(name), make('span', '', label));
      el.onclick = safe(async () => {
        if ($('bulkPop').matches(':popover-open')) $('bulkPop').hidePopover();
        await fn();
      });
      acts.append(el);
      n++;
    };
    if (list.length) btn('copy', fmt('bulkCopy', { n: list.length }), () => ctx.copy(list.map(ctx.title).join('\n')));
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
    $('bulkBadge').textContent = picking ? list.length : '';
  }
  // 悬停 / 聚焦 / 点击即展开。菜单刚收起（Esc、点了菜单项、退出多选）时焦点回到按钮不再把它弹出来。
  const bb = $('bulkBtn');
  let quiet = false;
  $('bulkPop').addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'closed') return;
    quiet = true;
    setTimeout(() => (quiet = false));
  });
  bb.addEventListener('focus', (e) => quiet && e.stopImmediatePropagation());
  morePop(bb, $('bulkPop'));
  S.drawBulk = drawBulk;
}
