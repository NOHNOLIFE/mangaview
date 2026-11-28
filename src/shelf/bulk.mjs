// 书架的批量操作菜单（「批量操作」按钮，在显示模式按钮右侧）：顶部一行说明对象与数量——多选时（select.mjs）是已选的书，
// 否则是当前列表里筛选出的全部书；各项作用于这个对象：复制书名、移入书架 / 书库（数量为实际会移动的）、添加到播放列表
// （含视频、音频的书按显示顺序追加，与卡片上的按钮同一个动作，浏览器不支持画中画时没有）；过期书籍页签为复制书名、删除，
// 未多选时另有「批量恢复…」。「清空书架 / 书库」不受选中影响，只在未多选时出现。按钮上的角标是选中数。移动书籍（S.move）也在这里。
import { extend } from '../core/lang.mjs';
import { $, anchor } from './util.mjs';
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
  bulkCopy: ['Copy titles', '复制书名', '書名をコピー', '제목 복사'],
  bulkToShelf: ['Move to shelf ({n})', '移入书架 {n}', '本棚へ移動 {n}', '책장으로 이동 {n}'],
  bulkToLibrary: ['Move to library ({n})', '移入书库 {n}', 'ライブラリへ移動 {n}', '서고로 이동 {n}'],
  bulkQueue: ['Add to the play list ({n})', '添加到播放列表 {n}', '再生リストに追加 {n}', '재생 목록에 추가 {n}'],
});
export function install(ctx, S) {
  const { books, t, fmt, notice, make, icon, safe } = ctx;
  const draw = (...a) => S.draw(...a);
  const inView = (...a) => S.inView(...a);
  const restoreBatch = (...a) => S.restoreBatch(...a);
  async function move(list, place) {
    // 分批并发写入：数千本时不逐本串行等待。
    for (let i = 0; i < list.length; i += 200)
      await Promise.all(
        list.slice(i, i + 200).map((b) => {
          b.place = place;
          return ctx.persist(b);
        }),
      );
    notice(null, fmt(place === 'shelf' ? 'movedShelfN' : 'movedLibraryN', { n: list.length }));
    draw();
    ctx.emit('books');
  }
  async function clearPlace(place) {
    const list = [...books.values()].filter((b) => inView(b, place));
    if (
      !list.length ||
      !confirm(fmt(place === 'shelf' ? 'confirmClearShelf' : 'confirmClearLibrary', { n: list.length }))
    )
      return;
    await discardAll(list);
    notice(null, fmt('clearedN', { n: list.length }));
    draw();
    ctx.emit('books');
  }
  async function removeAll(list) {
    if (!confirm(fmt('confirmRemoveAll', { n: list.length }))) return;
    await discardAll(list);
    draw();
    ctx.emit('books');
  }
  let counts = { shelf: 0, library: 0, all: 0, expired: 0 };
  // counts：各页签的书数（shelf.mjs 的 draw 传入）；只有选中变化时（select.mjs）不传，沿用上次的。
  function drawBulk(c = counts) {
    counts = c;
    const acts = $('bulkActions'),
      picking = S.picking(),
      list = picking ? S.pickedBooks() : S.shown,
      bb = $('bulkBtn');
    acts.replaceChildren(make('p', 'bulk-head', fmt(picking ? 'bulkPicked' : 'bulkAll', { n: list.length })));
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
    if (list.length) btn('copy', t('bulkCopy'), () => ctx.copy(list.map(ctx.title).join('\n')));
    if (S.view === 'expired') {
      if (!picking) btn('link', t('restoreAll'), restoreBatch);
      if (list.length) btn('trash', fmt('removeAll', { n: list.length }), () => removeAll(list), 'danger');
    } else {
      const toShelf = list.filter((b) => b.place !== 'shelf'),
        toLib = list.filter((b) => b.place !== 'library'),
        media = list.filter((b) => S.queueable(b, ctx.expired(b)));
      if (toShelf.length) btn('library', fmt('bulkToShelf', { n: toShelf.length }), () => move(toShelf, 'shelf'));
      if (toLib.length) btn('archive', fmt('bulkToLibrary', { n: toLib.length }), () => move(toLib, 'library'));
      if (media.length) btn('list-plus', fmt('bulkQueue', { n: media.length }), () => S.addToQueue(media));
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
  anchor($('bulkPop'), $('bulkBtn'), true);
  S.move = move;
  S.drawBulk = drawBulk;
}
