// 书架预设（页签一行的「书架预设」按钮与菜单）：保存的是当前书架里有哪些书和它们的顺序（书的 id，按显示顺序）。点选一个预设：预设里仍存在的书
// 都放进书架并按保存的顺序排好，书架里其余的书移到书库的最前；过期书籍不动；只影响书架与书库的归属和书架里的顺序，不影响筛选。
// 书架里的书的顺序变了也算「已修改」。当前书架没有保存为任何预设（含相对当前预设已修改）
// 且切换会把书移到书库时，先确认（ctx.confirm，列出会移到书库的书，说明不会删除任何记录）。切换时退出多选。
// 与搜索预设同一套菜单（ui/presetmenu.ts）：停留在当前预设、「已修改」、用当前书架更新、保存为新预设、空白预设、退出预设（不移动任何书）、改名、删除、
// 预设多时可搜索。「空白预设」：书架里的书全部移到书库的最前（保持先后），过期书籍不动，退出多选并脱离当前预设；没有删除任何书，所以不确认；
// 书架已空时置灰。菜单行的图标是 layers（同按钮）。
// 存储：预设列表是用户数据，存 localStorage 的 shelfSets（ctx.get / ctx.put，不随「还原默认设置」清除，随备份导出、按 id 合并），
// 别的窗口改了经 'storage' 事件重新读入；当前预设是哪个记在布局类偏好 shelfSet（各窗口各自的）；存取与搜索预设共用 presetstore.ts。纯逻辑见 setlogic.ts。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId, Place, ShelfSet } from '../types/model.ts';
import type { ShelfState } from './state.ts';
import { extend } from '../core/lang.ts';
import { $ as byId, say } from '../ui/dom.ts';
import { presetMenu } from '../ui/presetmenu.ts';
import { presetStore } from './presetstore.ts';
import { cleanSets, shelfIds, plan, sameShelf, sameOrder, savedAs } from './setlogic.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId(id) as T;

extend({
  sets: ['Shelf presets', '书架预设', '本棚プリセット', '책장 프리셋'],
  setNow: ['Shelf preset: {s}', '书架预设：{s}', '本棚プリセット：{s}', '책장 프리셋: {s}'],
  setSave: [
    'Save the books on the shelf as a preset',
    '将当前书架保存为预设',
    '本棚の本をプリセットに保存',
    '현재 책장을 프리셋으로 저장',
  ],
  setEmpty: [
    'No shelf presets yet. Save the books on the shelf here, then switch between presets.',
    '还没有书架预设。可以把当前书架里的书保存为预设，之后在这里切换。',
    '本棚プリセットはまだありません。本棚の本をここで保存すると、プリセットを切り替えられます。',
    '아직 책장 프리셋이 없습니다. 현재 책장의 책을 여기에 저장한 뒤 프리셋을 전환하세요.',
  ],
  setUpdate: ['Update with the current shelf', '用当前书架更新', '現在の本棚で更新', '현재 책장으로 업데이트'],
  setBooks: ['{n} books', '{n} 本', '{n} 冊', '{n}권'],
  setDefault: ['Shelf {n}', '书架 {n}', '本棚 {n}', '책장 {n}'],
  setApplied: [
    'Switched to shelf preset: {s}',
    '已切换到书架预设：{s}',
    '本棚プリセットに切り替えました：{s}',
    '책장 프리셋으로 전환했습니다: {s}',
  ],
  setConfirm: [
    'Switching to “{s}” moves these {n} books from the shelf to the library (no record is deleted):\n{list}',
    '切换到「{s}」会把书架上这 {n} 本书移到书库（记录不会删除）：\n{list}',
    '「{s}」に切り替えると、本棚のこの {n} 冊がライブラリへ移動します（記録は削除されません）：\n{list}',
    '“{s}”(으)로 전환하면 책장의 이 {n}권이 서고로 이동합니다(기록은 삭제되지 않음):\n{list}',
  ],
  setMore: ['…and {n} more', '……等另外 {n} 本', '…ほか {n} 冊', '…외 {n}권'],
  setSwitch: ['Switch', '切换', '切り替え', '전환'],
  setBlankHint: [
    'Move every book on the shelf to the library and leave the shelf preset; no book is deleted',
    '书架里的书全部移到书库并退出书架预设，不删除任何书',
    '本棚の本をすべてライブラリへ移し、本棚プリセットを終了します（本は削除されません）',
    '책장의 책을 모두 서고로 옮기고 책장 프리셋에서 나갑니다 (책은 삭제되지 않음)',
  ],
  setLeaveHint: [
    'Leave the shelf preset; no books are moved',
    '退出书架预设，书架保持现状，不移动任何书',
    '本棚プリセットを終了します（本は移動しません）',
    '책장 프리셋에서 나갑니다 (책을 옮기지 않음)',
  ],
});
export function install(ctx: Ctx, S: ShelfState): void {
  const { books, t, fmt } = ctx;
  ctx.prefs.add('shelfSet');
  const store = presetStore(ctx, { key: 'shelfSets', currentKey: 'shelfSet', clean: cleanSets }),
    setCurrent = store.setCurrent;
  // 判断用的书目：{id, place, expired}，按显示顺序。
  const list = (): Array<{ id: BookId; place: Place | undefined; expired: boolean }> =>
    ctx.orderBooks([...books.values()]).map((b) => ({ id: b.id, place: b.place, expired: ctx.expired(b) }));
  const modified = (p: ShelfSet): boolean => {
    const all = list();
    return !sameShelf(all, p.ids) || !sameOrder(all, p.ids);
  };
  const edit = (p: ShelfSet, change: (x: ShelfSet) => void) =>
    store.save((sets) => {
      const x = sets.find((s) => s.id === p.id);
      if (x) change(x);
    });
  const size = (p: ShelfSet): number => {
    const ids = new Set(p.ids);
    return list().filter((b) => !b.expired && ids.has(b.id)).length;
  };
  async function apply(p: ShelfSet): Promise<void> {
    const all = list(),
      { toShelf, toLibrary } = plan(all, p.ids);
    if (toLibrary.length && !savedAs(all, store.items())) {
      const names = toLibrary.slice(0, 12).map((id) => '· ' + ctx.title(books.get(id) as Book));
      if (toLibrary.length > 12) names.push(fmt('setMore', { n: toLibrary.length - 12 }));
      const ok = await ctx.confirm(fmt('setConfirm', { s: p.name, n: toLibrary.length, list: names.join('\n') }), {
        ok: t('setSwitch'),
      });
      if (!ok) return;
    }
    S.clearPicks();
    setCurrent(p.id);
    // 移到书库的排到最前（保持原来的先后）；书架按预设保存的顺序排好。每本书只保存一次。
    const pick = (ids: readonly BookId[]): Book[] => ids.map((id) => books.get(id)).filter((b): b is Book => !!b),
      out = pick(toLibrary),
      into = pick(toShelf),
      changed = new Set([...out, ...into]);
    for (const b of out) b.place = 'library';
    for (const b of into) b.place = 'shelf';
    for (const b of S.lift(out)) changed.add(b);
    const kept = S.arrangeAs(pick(p.ids).filter((b) => !ctx.expired(b)));
    for (const b of kept) changed.add(b);
    await S.saveAll([...changed], ['place', 'rank']);
    say(fmt('setApplied', { s: p.name }));
    S.changed();
  }
  // 空白预设：书架里的书（不含过期书）按显示顺序移到书库的最前，退出多选、脱离当前预设；每本书只保存一次。
  async function blank(): Promise<void> {
    const out = shelfIds(list())
      .map((id) => books.get(id))
      .filter((b): b is Book => !!b);
    S.clearPicks();
    setCurrent(null);
    if (out.length) {
      for (const b of out) b.place = 'library';
      await S.saveAll([...new Set([...out, ...S.lift(out)])], ['place', 'rank']);
      say(fmt('movedLibraryN', { n: out.length }));
    }
    S.changed();
  }
  const menu = presetMenu(ctx, $('setBtn'), $('setPop'), {
    items: store.items,
    current: store.current,
    modified,
    sub: (p: ShelfSet) => fmt('setBooks', { n: size(p) }),
    addLabel: () => t('setSave'),
    addDisabled: () => false,
    defaultName: () => fmt('setDefault', { n: store.items().length + 1 }),
    create(name: string) {
      const p: ShelfSet = { id: crypto.randomUUID(), name, ids: shelfIds(list()) };
      store.save((sets) => sets.push(p));
      setCurrent(p.id);
    },
    apply,
    update: (p: ShelfSet) => edit(p, (x) => (x.ids = shelfIds(list()))),
    rename: (p: ShelfSet, name: string) => edit(p, (x) => (x.name = name)),
    remove(p: ShelfSet) {
      store.save((sets) => sets.splice(0, sets.length, ...sets.filter((s) => s.id !== p.id)));
      if (store.current() === p.id) setCurrent(null);
    },
    // 退出预设：只离开当前预设，书架与书库的归属不动。
    leave: () => setCurrent(null),
    leaveHint: 'setLeaveHint',
    blank,
    blankDisabled: () => !shelfIds(list()).length,
    blankHint: 'setBlankHint',
    icon: 'layers',
    changed: () => {},
    empty: 'setEmpty',
    updateLabel: 'setUpdate',
    idle: 'sets',
    now: 'setNow',
  });
  // 别的窗口改了书架预设：重新读入（正在命名时先不重画菜单）。
  store.watch(() => menu.sync());
  // 书架重画（书的归属或顺序变了、语言变了等）时更新按钮的「已修改」状态。
  S.drawSets = () => menu.sync();
}
