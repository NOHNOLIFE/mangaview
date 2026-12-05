// 书架顺序维护与「整理顺序」菜单。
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
export function install(ctx: Ctx, S: ShelfState): void {
  const { books, t, fmt, make } = ctx;
  const queue = <T>(fn: () => T | PromiseLike<T>) => S.queue(fn);
  const byName = (a: Book, b: Book) => natural(ctx.title(a), ctx.title(b));
  const inOrder = (list: Book[]) => list.sort(byRank(byName));
  ctx.orderBooks = inOrder;
  // 仅写回改动字段并合并为单事务（persistFields），避免批量排序时逐本写盘。
  const setRanks = (pairs: Array<[Book, number]>): Book[] =>
    pairs.map(([b, r]) => {
      b.rank = r;
      return b;
    });
  const saveAll = (list: Book[], keys: string[] = ['rank']) => persistFields(list, keys);
  S.lift = (list: Book[]) => setRanks(lift(inOrder([...list]), books.values()));
  S.arrangeAs = (list: Book[]) => setRanks(arrange(list));
  S.saveAll = saveAll;
  S.toTop = async (list: Book[]) => {
    await saveAll(S.lift(list));
    say(fmt('toppedN', { n: list.length }));
    S.changed();
  };
  S.move = async (list: Book[], place: Place) => {
    for (const b of list) b.place = place;
    await saveAll([...new Set([...list, ...S.lift(list)])], ['place', 'rank']);
    say(fmt(place === 'shelf' ? 'movedShelfN' : 'movedLibraryN', { n: list.length }));
    S.changed();
  };
  // 浏览器读不到文件夹本身的修改时间，以其中最新文件的修改时间代替。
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
