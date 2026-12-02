// 书架界面：书架（在读列表）/ 书库（大量藏书）/ 全部 / 过期书籍；纯封面的列表（显示模式：全图显示 / 填充 / 瀑布流）、筛选与搜索预设、
// 书架预设、标签、多选与批量操作、恢复。
// 本文件是书架的唯一入口：建立子模块共享的 S，按顺序装配各子模块，并负责重画（draw）、列表页签、显示模式切换与关闭处理。
// 另有存储空间检查（接近配额时提示删除旧书记录）。
// 子模块：sort 书的顺序与「整理顺序」菜单（order 为纯逻辑）；covercache 封面与指纹的后台生成；filter 筛选状态（criteria 为纯逻辑）；layout 列表布局与焦点；card 卡片；
// actions 卡片上的操作按钮；select 多选；bulk 批量操作；filterbar 筛选界面；presets 搜索预设；shelfsets 书架预设（setlogic 为纯逻辑；
// 两种预设共用 ui/presetmenu 的菜单与 presetstore 的存取）；tags 标签与书名编辑；restore 恢复（pairing 为配对规则）。
// 「改完之后」的收尾（重画并通知）统一经 S.changed，单本书的变化经 S.cardChanged，键盘输入引起的重画经 S.drawSoon（每帧至多一次）。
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
  // 显示模式、筛选面板展开状态和当前筛选条件随「还原默认设置」重置；预设（shelfPresets、shelfSets）和最近用过的标签（recentTags）是用户数据，保留。
  // 显示模式 shelfDisplay（全图显示 / 填充 / 瀑布流，默认填充）。
  ctx.prefs.add('shelfDisplay', 'fill');
  ctx.prefs.add('shelfView', 'shelf'); // 当前在书架还是书库
  ctx.prefs.add('shelfPanel', false);
  ctx.prefs.add('shelfFilter');
  // S：子模块之间共享的状态与函数。状态：view 当前列表、shown 显示中的书、activeId 选中的卡片、viewMode 显示模式、
  // picked 多选中的书、F 筛选条件、presets 搜索预设的存取（presetstore.ts）；
  // 函数由各子模块安装时登记（S.draw 等），子模块之间经 S 互相调用。
  // TODO(type): 先只有 draw，其余成员由各子模块 install 时登记（ShelfState 是装配完成后的形状）
  const S = { draw } as unknown as ShelfState;
  // Esc 的处理栈（书架开着时）：各弹出层 / 状态登记 S.onEscape(e => 是否已处理)，按登记顺序（先装的优先）问，第一个处理的拦下这次 Esc，不关闭书架。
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
  // 改完书之后的收尾：重画书架（没打开时 draw 什么也不做）并通知其他模块 'books'。reason 同 draw。
  S.changed = (reason?: string) => {
    draw(reason);
    ctx.emit('books');
  };
  // 单本书变了（评分、标签）：没有筛选、筛选面板也没展开时，列表成员、顺序、标签栏都不受影响，只更新这张卡片；否则整个重画。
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
  // 阅读列表（reader/session.ts 的 readingList）按当前选中的页签；选中「过期书籍」时沿用之前选中的页签（lastList）。
  // 页签的选择与 shelfView 偏好一样各窗口独立，最后选中的书架 / 书库 / 全部作为下次启动的值。
  let lastList = S.view as ShelfView;
  ctx.listView = () => listOf(S.view, lastList);
  sorting(ctx, S);
  covers(ctx, S);
  filter(ctx, S);
  layout(ctx, S);
  cards(ctx, S);
  cardActions(ctx, S);
  select(ctx, S);
  // 显示模式按钮（ui/viewmode.ts 的轮换按钮，与全屏缩略图、全屏书签同一套）：图标表示当前模式，提示「显示模式：当前模式」。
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

  // ---- 绘制。书架没打开时什么也不做；打开书架的唯一入口是 reader/actions.ts 的 shelf（showModal 后 ctx.drawShelf('open')）。
  // reason：open 打开书架（焦点落在当前书并居中）；view 切换列表；filter 改筛选（回到第一本）；sort 整理了顺序；
  // update（默认，外部调用）数据变化后增量更新：保留滚动位置和焦点，被删的书由相邻的书接替焦点。
  function draw(reason = 'update'): void {
    if (soon) {
      cancelAnimationFrame(soon);
      soon = 0;
      if (reason === 'update') reason = soonReason;
    }
    if (!shelf.open) return;
    if (reason === 'open') {
      safe(checkStorage)();
      S.attachPeek(); // 书详情框（标签、评分明细）：bookPeek 在书架之后安装，第一次打开时才接上
    }
    S.freshProgress(); // 阅读进度每次重画读一次
    const counts: ShelfCounts = { shelf: 0, library: 0, all: 0, expired: 0 },
      gone = new Set<Book>(); // 这一次重画里已判过的过期书，筛选、统计不重复判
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
    // 筛选结果数显示在搜索框内右侧（叠加显示，不占工具条宽度）。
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
  // 再点一次已激活的列表页签：关闭书架，回到阅读界面。
  $('views').onclick = (e) => {
    const tab = (e.target as Element).closest<HTMLElement>('[data-view]');
    if (!tab) return;
    if (tab.dataset.view === S.view) {
      shelf.close();
      return;
    }
    setView(tab.dataset.view as ShelfViewTab);
  };
  // 切到某个页签（点页签、导航历史的恢复共用）。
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

  // ---- 存储空间：低频检查（启动后一次、打开书架时最多每 10 分钟一次）。占用达到配额的 85% 时提示删除旧书记录。
  interface StorageInfo {
    usage: number;
    quota: number;
    p: number;
  }
  let storageAt = 0,
    storageInfo: StorageInfo | null = null,
    storageWarned = false;
  async function checkStorage(force = false): Promise<StorageInfo | null> {
    if (!navigator.storage?.estimate) return null;
    if (!force && storageInfo && Date.now() - storageAt < 6e5) return storageInfo;
    storageAt = Date.now();
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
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
  // 启动后：检查占用；并申请持久存储，避免磁盘紧张时浏览器自动清除书目（不弹窗，由浏览器自行决定）。
  setTimeout(
    safe(async () => {
      await checkStorage(true);
      if (navigator.storage?.persisted && !(await navigator.storage.persisted()))
        await navigator.storage.persist().catch(() => {});
    }),
    8000,
  );
}
