// 书架对话框主入口：装配子模块、状态 S 与重绘调度。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId } from '../types/model.ts';
import type { ShelfView, TileMode } from '../types/prefs.ts';
import type { ShelfViewTab } from './types.ts';
import type { ShelfCounts, ShelfState } from './state.ts';
import { extend } from '../core/lang.ts';
import { $ as byId, say, copy } from '../ui/dom.ts';
import { listOf } from '../core/reading.ts';
import { viewButton } from '../ui/viewmode.ts';
import { install as sorting } from './sort.ts';
import { install as covers } from './covercache.ts';
import { install as filter } from './filter.ts';
import { install as layout } from './layout.ts';
import { install as cards } from './card.ts';
import { install as cardActions } from './actions.ts';
import { install as select } from './select.ts';
import { install as bulk } from './bulk.ts';
import { install as filterbar } from './filterbar.ts';
import { install as presets } from './presets.ts';
import { install as shelfSets } from './shelfsets.ts';
import { install as tags } from './tags.ts';
import { install as restore } from './restore.ts';
import { install as addDialog } from './add.ts';
import { install as exportDialog } from './export.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId(id) as T;

extend({
  storageHigh: [
    'Browser storage is {p}% full. Delete records of books you no longer need (covers and bookmark thumbnails take most of the space).',
    '浏览器存储空间已用 {p}%，建议删除不再需要的旧书记录（主要占用来自封面和书签缩略图）。',
    'ブラウザーの保存領域が {p}% 使用されています。不要になった本の記録を削除してください（主に表紙としおりのサムネイルが容量を使います）。',
    '브라우저 저장 공간이 {p}% 찼습니다. 더 이상 필요 없는 책 기록을 삭제하세요(표지와 책갈피 썸네일이 대부분을 차지합니다).',
  ],
  emptyShelf: [
    'Your shelf is empty. Click Add, or drop a folder into the window.',
    '书架还是空的。点「添加」选择文件夹，或把文件夹拖进窗口。',
    '本棚は空です。「追加」を押すか、フォルダーをウィンドウにドロップしてください。',
    '책장이 비어 있습니다. 「추가」를 누르거나 폴더를 창에 끌어다 놓으세요.',
  ],
  noBooks: ['No matching books', '没有符合条件的书', '該当する本がありません', '일치하는 책 없음'],
  emptyLibrary: [
    'The library is empty. Books you aren’t reading now can be kept here: choose “Move to library” on a book.',
    '书库是空的。暂时不读的书可以放这里：在书上选「移入书库」。',
    'ライブラリは空です。今は読まない本をここに置けます。本の「ライブラリへ移動」を選んでください。',
    '서고가 비어 있습니다. 지금 읽지 않는 책을 여기에 둘 수 있습니다. 책에서 「서고로 이동」을 선택하세요.',
  ],
  emptyExpired: ['No missing books', '没有过期书籍', '見つからない本はありません', '찾을 수 없는 책이 없습니다'],
});

export function install(ctx: Ctx): void {
  const { books, t, fmt, make, icon, safe, get, put } = ctx,
    holder = $('books');
  const shelf = ctx.shelf as HTMLDialogElement;
  // 以下偏好会随「还原默认设置」重置（预设与最近标签另存用户数据中）。
  ctx.prefs.add('shelfDisplay', 'fill');
  ctx.prefs.add('shelfView', 'shelf');
  ctx.prefs.add('shelfPanel', false);
  ctx.prefs.add('shelfFilter');
  // 装配初期仅含 draw，其余字段由后续各子模块 install 补齐。
  const S = { draw } as ShelfState;
  // Esc 拦截栈：按先装优先顺序询问，首个命中者阻止事件关闭书架 dialog。
  const escapes: Array<(e: KeyboardEvent) => boolean> = [];
  S.onEscape = (fn) => escapes.push(fn);
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !shelf.open) return;
      if (escapes.some((fn) => fn(e))) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  S.changed = (reason?: string) => {
    draw(reason);
    ctx.emit('books');
  };
  // 无筛选且筛选面板关闭时仅局部刷新单卡；否则重绘以更新列表成员与标签计数。
  S.cardChanged = (b: Book) => {
    if (!shelf.open) return;
    if (S.filtering() || S.panelOpen()) draw();
    else ctx.refreshCard(b);
  };
  // 键盘输入（搜索框逐字）引起的重画合并到下一帧，每帧至多一次；期间有同步的重画时由它接替（'update' 沿用待办的原因）。
  let soon = 0,
    soonReason = 'update';
  S.drawSoon = (reason: string) => {
    soonReason = reason;
    soon ||= requestAnimationFrame(() => {
      soon = 0;
      draw(soonReason);
    });
  };
  S.view = get('shelfView');
  if (!['shelf', 'library', 'all'].includes(S.view)) S.view = 'shelf';
  // 选中「过期书籍」时沿用之前选中的页签（lastList），确保阅读列表始终指向有效藏书集。
  let lastList = S.view as ShelfView;
  ctx.listView = () => listOf(S.view, lastList);
  sorting(ctx, S);
  covers(ctx, S);
  filter(ctx, S);
  layout(ctx, S);
  cards(ctx, S);
  cardActions(ctx, S);
  select(ctx, S);
  const viewBtn = viewButton(ctx, $('layoutBtn'), {
    mode: () => S.viewMode,
    change(m: TileMode) {
      S.setViewMode(m);
      put('shelfDisplay', m);
      draw('layout');
    },
  });
  const { grid, empty, nodes } = S;
  let introTimer = 0;
  const filtered = (...a: Parameters<ShelfState['filtered']>) => S.filtered(...a);
  const filtering = () => S.filtering();
  const drawFilterUI = () => S.drawFilterUI();
  const drawBulk = (...a: Parameters<ShelfState['drawBulk']>) => S.drawBulk(...a);
  const clearFilters = () => S.clearFilters();
  const mark = (...a: Parameters<ShelfState['mark']>) => S.mark(...a);
  const drawSortBtn = () => S.drawSortBtn();
  const place = (...a: Parameters<ShelfState['place']>) => S.place(...a);
  const setActive = (...a: Parameters<ShelfState['setActive']>) => S.setActive(...a);
  const flushFilter = () => S.flushFilter();

  function draw(reason = 'update'): void {
    if (soon) {
      cancelAnimationFrame(soon);
      soon = 0;
      if (reason === 'update') reason = soonReason;
    }
    if (!shelf.open) return;
    if (reason === 'open') {
      safe(checkStorage)();
      S.attachPeek(); // bookPeek 在书架之后安装，首次打开时再挂载
    }
    S.freshProgress();
    const counts: ShelfCounts = { shelf: 0, library: 0, all: 0, expired: 0 },
      gone = new Set<Book>(); // 本次重绘缓存过期判断，避免筛选与统计重复计算
    for (const b of books.values()) {
      if (ctx.expired(b)) {
        gone.add(b);
        counts.expired++;
      } else {
        counts.all++;
        counts[b.place === 'library' ? 'library' : 'shelf']++;
      }
    }
    if (S.view === 'expired' && !counts.expired) S.view = 'shelf';
    for (const tab of $('views').querySelectorAll<HTMLElement>('[data-view]')) {
      const v = tab.dataset.view as ShelfViewTab;
      tab.setAttribute('aria-selected', String(v === S.view));
      tab.tabIndex = v === S.view ? 0 : -1;
      (tab.querySelector('.count') as HTMLElement).textContent = String(counts[v] || '');
      if (v === 'expired') tab.hidden = !counts.expired;
    }
    const before = S.shown,
      oldIndex = before.findIndex((b) => b.id === S.activeId),
      hadFocus = holder.contains(document.activeElement) || document.activeElement === document.body;
    S.shown = filtered((b) => gone.has(b));
    if (reason === 'open') S.clearPicks();
    S.prunePicks();
    $('shelfCount').textContent = filtering() ? S.shown.length + ' / ' + counts[S.view] : '';
    $('expiredHint').hidden = S.view !== 'expired';
    drawFilterUI();
    drawBulk(counts);
    for (const [id, el] of nodes)
      if (!books.has(id)) {
        el.remove();
        nodes.delete(id);
      }
    empty.hidden = !!S.shown.length;
    if (!S.shown.length) {
      const filteredOut = counts[S.view] > 0;
      empty.replaceChildren(
        icon('book-open'),
        make(
          'p',
          '',
          t(
            filteredOut
              ? 'noBooks'
              : (({ library: 'emptyLibrary', expired: 'emptyExpired' } as Partial<Record<ShelfViewTab, string>>)[
                  S.view
                ] ?? 'emptyShelf'),
          ),
        ),
      );
      if (!filteredOut && S.view === 'shelf') {
        const add = make('button', 'primary');
        add.type = 'button';
        add.dataset.act = 'folder';
        add.append(icon('folder-plus'), make('span', '', t('add')));
        empty.append(add);
      }
      if (filteredOut && filtering()) {
        const c = make('button', '', t('clearFilters'));
        c.type = 'button';
        c.onclick = () => clearFilters();
        empty.append(c);
      }
    }
    const ids = new Set(S.shown.map((b) => b.id)),
      cur = ctx.current && ids.has(ctx.current.id) ? ctx.current.id : null;
    let target: BookId | null | undefined = S.activeId,
      scroll: 'center' | 'nearest' | null = null,
      focus = false;
    if (reason === 'open') {
      target = cur ?? S.shown[0]?.id;
      scroll = cur ? 'center' : null;
      focus = true;
      holder.scrollTop = 0;
    } else if (reason === 'view') {
      target = cur ?? S.shown[0]?.id;
      scroll = cur ? 'center' : null;
      holder.scrollTop = 0;
    } else if (reason === 'filter') {
      target = S.shown[0]?.id;
      holder.scrollTop = 0;
    } else if (reason === 'sort' || reason === 'layout') {
      if (target == null || !ids.has(target)) target = S.shown[0]?.id;
      scroll = 'center';
    } else if (target == null || !ids.has(target)) {
      target = S.shown[Math.min(Math.max(oldIndex, 0), S.shown.length - 1)]?.id;
      scroll = 'nearest';
      focus = hadFocus;
    }
    if (reason === 'open') {
      grid.classList.add('intro');
      clearTimeout(introTimer);
      introTimer = setTimeout(() => grid.classList.remove('intro'), 900);
    }
    const was = S.activeId == null ? undefined : nodes.get(S.activeId);
    S.activeId = target ?? null;
    if (was && was.dataset.id !== S.activeId) mark(was, false);
    viewBtn.sync();
    if (reason === 'open' || reason === 'update' || reason === 'sort') S.drawSets(); // 书的归属与顺序没变时（筛选、切页签、换显示模式）预设按钮的状态也不变
    drawSortBtn();
    place((reason === 'update' || reason === 'layout') && before.length > 0);
    setActive(S.activeId, { focus, scroll });
  }
  bulk(ctx, S);
  $('views').onclick = (e) => {
    const tab = (e.target as Element).closest<HTMLElement>('[data-view]');
    if (!tab) return;
    if (tab.dataset.view === S.view) {
      shelf.close();
      return;
    }
    setView(tab.dataset.view as ShelfViewTab);
  };
  function setView(view: ShelfViewTab): void {
    if (view === S.view) return;
    S.view = view;
    S.clearPicks();
    if (S.view !== 'expired') {
      lastList = S.view;
      put('shelfView', S.view);
    }
    draw('view');
    ctx.emit('shelfview');
  }
  ctx.shelfGo = setView;
  $('views').onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const tabs = [...$('views').querySelectorAll<HTMLElement>('[data-view]:not([hidden])')],
      i = tabs.findIndex((x) => x.dataset.view === S.view);
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    if (next.dataset.view !== S.view) next.click();
    next.focus();
  };
  filterbar(ctx, S);
  presets(ctx, S);
  shelfSets(ctx, S);
  // close 事件异步派发：关闭后立刻重新打开时，迟到的事件不能清掉新打开的列表的入场状态。
  shelf.addEventListener('close', () => {
    flushFilter();
    if (!shelf.open) grid.classList.remove('intro');
  });
  ctx.drawShelf = draw;
  ctx.shelfView = () => S.view;
  ctx.clearFilters = clearFilters;
  ctx.actions.copy = () => copy(filtered().map(ctx.title).join('\n'));

  tags(ctx, S);
  restore(ctx, S);
  addDialog(ctx);
  exportDialog(ctx);

  // 低频检查存储配额（最多每 10 分钟一次），防止频繁调用 quota()。
  interface StorageInfo {
    usage: number;
    quota: number;
    p: number;
  }
  let storageAt = 0,
    storageInfo: StorageInfo | null = null,
    storageWarned = false;
  async function checkStorage(force = false): Promise<StorageInfo | null> {
    if (!force && storageInfo && Date.now() - storageAt < 6e5) return storageInfo;
    storageAt = Date.now();
    const estimate = await ctx.host.system.quota();
    if (!estimate) return null;
    const { usage = 0, quota = 0 } = estimate;
    storageInfo = { usage, quota, p: quota ? usage / quota : 0 };
    const high = storageInfo.p >= 0.85,
      pct = Math.round(storageInfo.p * 100),
      warn = $('storageWarn');
    warn.hidden = !high;
    if (high) {
      warn.textContent = fmt('storageHigh', { p: pct });
      if (!storageWarned && !shelf.open) {
        storageWarned = true;
        say(fmt('storageHigh', { p: pct }), 12000);
      }
    }
    return storageInfo;
  }
  // 延迟检查空间并申请持久存储，避免磁盘紧张时书目被浏览器自动清理。
  setTimeout(
    safe(async () => {
      await checkStorage(true);
      await ctx.host.system.persistStorage();
    }),
    8000,
  );
}
