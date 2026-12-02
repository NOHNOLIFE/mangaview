// 书的顺序与「整理顺序」菜单（纯逻辑见 order.ts）。
// 书架、书库、全部、过期书籍各列表都按每本书的位次排列（ctx.orderBooks），上一本 / 下一本、书架书签也按它；顺序只在明确的操作里改变，不随数据自动重排：
// - 整理顺序（工具条的排序按钮）：按添加时间、文件夹时间或名称把对象排好一次——多选时是已选的书，否则是当前列表里筛选出的全部书；
//   只在这些书原有的位置之间重排。按文件夹时间整理时先读完还没有文件夹时间的书（只读文件元数据，串行，显示进度），读完后一次排好，
//   其间列表不动；再次整理即放弃上一次未完成的。
//   读文件夹时间的 readTimes 也给播放列表的「整理书的顺序 · 文件夹时间」用（ctx.readFolderTimes(书, active)）。
// - 移动到顶部（S.toTop，卡片「更多」菜单与批量操作菜单）、移入书架 / 书库（S.move，卡片按钮与批量操作菜单）；重复添加、应用书架预设时的位次由各自的模块经 S.lift / S.arrangeAs 设定。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Place } from '../types/model.ts';
import type { ShelfState } from './state.ts';
import { natural } from '../core/model.ts';
import { readMissingTimes } from '../core/sources.ts';
import { persistFields } from '../core/books.ts';
import { extend } from '../core/lang.ts';
import { $ as byId, say } from '../ui/dom.ts';
import { sortItem } from '../ui/sortmenu.ts';
import { menuKeys } from '../ui/hoverpop.ts';
import { SORTS, byRank, arrange, lift, sorter } from './order.ts';
import type { ShelfSortKind } from './order.ts';
import { anchor } from '../ui/presetmenu.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId(id) as T;

extend({
  arrangeHint: [
    'Sorts once. The order then stays as it is; books you add or move go first.',
    '只整理这一次，之后顺序保持不变；新添加、移动的书排在最前。',
    '一度だけ並べ替えます。その後の順序は変わらず、追加・移動した本は先頭に入ります。',
    '한 번만 정렬합니다. 이후 순서는 그대로이며, 추가하거나 옮긴 책은 맨 앞에 놓입니다.',
  ],
  arranged: ['{n} books arranged', '已整理 {n} 本书的顺序', '{n} 冊を並べ替えました', '{n}권의 순서를 정리했습니다'],
  arrangeTimes: [
    'Reading folder times {i} / {n}…',
    '正在读取文件夹时间 {i} / {n}…',
    'フォルダー日時を読み込み中 {i} / {n}…',
    '폴더 시간 읽는 중 {i} / {n}…',
  ],
  moveTop: ['Move to top', '移动到顶部', '先頭へ移動', '맨 위로 이동'],
  toppedN: ['{n} moved to the top', '已将 {n} 本移动到顶部', '{n} 冊を先頭へ移動', '{n}권을 맨 위로 이동'],
  movedShelfN: ['{n} moved to the shelf', '已将 {n} 本移入书架', '{n} 冊を本棚へ移動', '{n}권을 책장으로 이동'],
  bsAddedNew: ['Date added · descending', '添加时间 · 反序', '追加日時 · 降順', '추가일 · 내림차순'],
  bsAddedOld: ['Date added · ascending', '添加时间 · 正序', '追加日時 · 昇順', '추가일 · 오름차순'],
});
// S：书架各子模块共享的状态与函数（见 shelf.ts）。
export function install(ctx: Ctx, S: ShelfState): void {
  const { books, t, fmt, make } = ctx;
  const queue = <T>(fn: () => T | PromiseLike<T>) => S.queue(fn);
  const byName = (a: Book, b: Book) => natural(ctx.title(a), ctx.title(b));
  // 显示顺序：位次大的在前，相同时按名称。
  const inOrder = (list: Book[]) => list.sort(byRank(byName));
  ctx.orderBooks = inOrder;
  // 位次写进内存，返回改过的书；保存只写实际改动的字段（默认只有 rank），一批书一个事务（persistFields，数千本时不逐本保存）。
  const setRanks = (pairs: Array<[Book, number]>): Book[] =>
    pairs.map(([b, r]) => {
      b.rank = r;
      return b;
    });
  const saveAll = (list: Book[], keys: string[] = ['rank']) => persistFields(list, keys);
  // 这些书移到最前（保持它们现在的先后）/ 按给出的先后排好；只改内存，返回改过的书，由调用方保存。
  S.lift = (list: Book[]) => setRanks(lift(inOrder([...list]), books.values()));
  S.arrangeAs = (list: Book[]) => setRanks(arrange(list));
  S.saveAll = saveAll;
  S.toTop = async (list: Book[]) => {
    await saveAll(S.lift(list));
    say(fmt('toppedN', { n: list.length }));
    S.changed();
  };
  // 移入书架 / 书库（place 为 'shelf' | 'library'）：移过去的排到最前（保持它们之间的先后）；每本书只保存一次。
  S.move = async (list: Book[], place: Place) => {
    for (const b of list) b.place = place;
    await saveAll([...new Set([...list, ...S.lift(list)])], ['place', 'rank']);
    say(fmt(place === 'shelf' ? 'movedShelfN' : 'movedLibraryN', { n: list.length }));
    S.changed();
  };
  // 文件夹时间：浏览器读不到文件夹本身的修改时间，用其中最新一个文件的修改时间代替，记在书上（内容变化时由刷新、重新关联清掉）。
  // 只读还没有的；过期书读不到，按未知处理。
  async function readTimes(list: readonly Book[], active: () => boolean): Promise<void> {
    const todo = list.filter((b) => !Number.isFinite(b.folderTime) && !ctx.expired(b));
    let i = 0;
    for (const b of todo) {
      if (!active()) return;
      say(fmt('arrangeTimes', { i: ++i, n: todo.length }), 120000);
      await queue(async () => {
        if (!active() || !books.has(b.id) || Number.isFinite(b.folderTime)) return;
        await readMissingTimes(b, () => active() && books.has(b.id));
        if (!active() || !books.has(b.id)) return;
        let time = -Infinity;
        for (const p of b.pages) {
          const lm = p.lastModified;
          if (lm != null && Number.isFinite(lm) && lm > time) time = lm;
        }
        if (time > -Infinity) {
          b.folderTime = time;
          await ctx.persist(b);
        }
      });
    }
  }
  // 播放列表按文件夹时间整理书籍（media/queue.ts）用同一份读取。
  ctx.readFolderTimes = readTimes;
  const target = (): Book[] => (S.picking() ? S.pickedBooks() : [...S.shown]);
  let job = 0;
  async function arrangeBy(kind: ShelfSortKind): Promise<void> {
    const id = ++job,
      picked = target();
    if (!(SORTS as readonly string[]).includes(kind) || picked.length < 2) return;
    if (kind.startsWith('folder')) await readTimes(picked, () => id === job);
    if (id !== job) return;
    const list = picked.map((b) => books.get(b.id)).filter((b): b is Book => !!b);
    await saveAll(S.arrangeAs([...list].sort(sorter(kind, byName))));
    say(fmt('arranged', { n: list.length }));
    S.changed('sort');
  }
  // 菜单：与预设菜单同样的弹出层；顶部一行说明对象（同批量操作菜单），各项点一次整理一次，没有“当前排序”。
  // 各项是 ui/sortmenu.ts 的 sortItem（图标 + 短描述，与阅读区的排序对话框、播放列表的整理按钮同一组件）。
  const sortLabel: Record<ShelfSortKind, string> = {
      addedNew: 'bsAddedNew',
      addedOld: 'bsAddedOld',
      folderNew: 'bsFolderNew',
      folderOld: 'bsFolderOld',
      nameAsc: 'bsNameAsc',
      nameDesc: 'bsNameDesc',
    },
    sortBtn = $('sortBtn'),
    sortPop = $('sortPop');
  function drawSortBtn() {
    sortBtn.title = t('shelfSort');
    sortBtn.setAttribute('aria-label', sortBtn.title);
  }
  function drawSortPop() {
    const picking = S.picking(),
      n = target().length,
      head = make('div', 'bulk-head' + (picking ? ' picking' : ''));
    head.append(make('p', '', fmt(picking ? 'bulkPicked' : 'bulkAll', { n })));
    sortPop.replaceChildren(
      head,
      ...SORTS.map((v) => {
        const b = sortItem(v, sortLabel[v]);
        b.setAttribute('role', 'menuitem');
        b.disabled = n < 2;
        b.onclick = ctx.safe(() => {
          sortPop.hidePopover();
          sortBtn.focus();
          return arrangeBy(v);
        });
        return b;
      }),
      make('p', 'sp-note', t('arrangeHint')),
    );
  }
  sortPop.addEventListener('beforetoggle', (e) => {
    if (e.newState === 'open') drawSortPop();
  });
  sortPop.addEventListener('toggle', (e) => {
    if (e.newState === 'open')
      sortPop.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  });
  menuKeys(sortPop, 'button:not(:disabled)');
  S.inOrder = inOrder;
  S.drawSortBtn = drawSortBtn;
  anchor(sortPop, sortBtn, true);
}
