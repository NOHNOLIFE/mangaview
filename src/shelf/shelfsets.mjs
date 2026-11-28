// 书架预设（页签一行的「书架预设」按钮与菜单）：保存的是当前书架里有哪些书（书的 id 集合）。点选一个预设：预设里仍存在的书都放进书架，
// 书架里其余的书移到书库；过期书籍不动；只影响书架与书库的归属，不影响筛选。当前书架没有保存为任何预设（含相对当前预设已修改）
// 且切换会把书移到书库时，先确认（列出会移到书库的书，说明不会删除任何记录）。切换时退出多选。
// 与搜索预设同一套菜单（presetmenu.mjs）：停留在当前预设、「已修改」、用当前书架更新、保存为新预设、退出预设（不移动任何书）、改名、删除、
// 预设多时可搜索。
// 存储：预设列表是用户数据，存 localStorage 的 shelfSets（ctx.get / ctx.put，不随「还原默认设置」清除，随备份导出、按 id 合并），
// 别的窗口改了经 'storage' 事件重新读入；当前预设是哪个与搜索预设一样记在布局类偏好 shelfSet（各窗口各自的）。纯逻辑见 picks.mjs。
import { extend } from '../core/lang.mjs';
import { $ } from './util.mjs';
import { presetMenu } from './presetmenu.mjs';
import { cleanSets, shelfIds, plan, sameShelf, savedAs } from './picks.mjs';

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
    'The current shelf is not saved in any preset. Switching to “{s}” moves these {n} books from the shelf to the library (no record is deleted):\n{list}',
    '当前书架没有保存为预设。切换到「{s}」会把以下 {n} 本书从书架移到书库（不会删除任何记录）：\n{list}',
    '現在の本棚はプリセットに保存されていません。「{s}」に切り替えると、次の {n} 冊が本棚からライブラリへ移動します（記録は削除されません）：\n{list}',
    '현재 책장은 프리셋으로 저장되어 있지 않습니다. “{s}”(으)로 전환하면 다음 {n}권이 책장에서 서고로 이동합니다(기록은 삭제되지 않음):\n{list}',
  ],
  setMore: ['…and {n} more', '……等另外 {n} 本', '…ほか {n} 冊', '…외 {n}권'],
  setLeaveHint: [
    'Leave the shelf preset; no books are moved',
    '退出书架预设，书架保持现状，不移动任何书',
    '本棚プリセットを終了します（本は移動しません）',
    '책장 프리셋에서 나갑니다 (책을 옮기지 않음)',
  ],
});
export function install(ctx, S) {
  const { books, t, fmt, get, put, notice } = ctx;
  ctx.prefs.add('shelfSet');
  const load = () => cleanSets(get('shelfSets', []));
  S.sets = load();
  S.setId = S.sets.some((p) => p.id === get('shelfSet', null)) ? get('shelfSet', null) : null;
  // 判断用的书目：{id, place, expired}。
  const list = () => [...books.values()].map((b) => ({ id: b.id, place: b.place, expired: ctx.expired(b) }));
  // 每次修改前读最新值（别的窗口可能刚改过），改完写回。
  function save(change) {
    S.sets = load();
    change(S.sets);
    put('shelfSets', S.sets);
  }
  const setCurrent = (id) => {
    S.setId = id;
    put('shelfSet', id);
  };
  const size = (p) => {
    const ids = new Set(p.ids);
    return list().filter((b) => !b.expired && ids.has(b.id)).length;
  };
  async function apply(p) {
    const all = list(),
      { toShelf, toLibrary } = plan(all, p.ids);
    if (toLibrary.length && !savedAs(all, S.sets)) {
      const names = toLibrary.slice(0, 12).map((id) => '· ' + ctx.title(books.get(id)));
      if (toLibrary.length > 12) names.push(fmt('setMore', { n: toLibrary.length - 12 }));
      if (!confirm(fmt('setConfirm', { s: p.name, n: toLibrary.length, list: names.join('\n') }))) return;
    }
    S.clearPicks();
    setCurrent(p.id);
    const moves = [...toShelf.map((id) => [id, 'shelf']), ...toLibrary.map((id) => [id, 'library'])];
    for (let i = 0; i < moves.length; i += 200)
      await Promise.all(
        moves.slice(i, i + 200).map(([id, place]) => {
          const b = books.get(id);
          if (!b) return null;
          b.place = place;
          return ctx.persist(b);
        }),
      );
    notice(null, fmt('setApplied', { s: p.name }));
    S.draw();
    ctx.emit('books');
  }
  const menu = presetMenu(ctx, $('setBtn'), $('setPop'), {
    items: () => S.sets,
    current: () => S.setId,
    modified: (p) => !sameShelf(list(), p.ids),
    sub: (p) => fmt('setBooks', { n: size(p) }),
    addLabel: () => t('setSave'),
    addDisabled: () => false,
    defaultName: () => fmt('setDefault', { n: S.sets.length + 1 }),
    create(name) {
      const p = { id: crypto.randomUUID(), name, ids: shelfIds(list()) };
      save((sets) => sets.push(p));
      setCurrent(p.id);
    },
    apply,
    update(p) {
      save((sets) => {
        const x = sets.find((s) => s.id === p.id);
        if (x) x.ids = shelfIds(list());
      });
    },
    rename(p, name) {
      save((sets) => {
        const x = sets.find((s) => s.id === p.id);
        if (x) x.name = name;
      });
    },
    remove(p) {
      save((sets) => sets.splice(0, sets.length, ...sets.filter((s) => s.id !== p.id)));
      if (S.setId === p.id) setCurrent(null);
    },
    // 退出预设：只离开当前预设，书架与书库的归属不动。
    leave: () => setCurrent(null),
    leaveHint: 'setLeaveHint',
    changed: () => {},
    empty: 'setEmpty',
    updateLabel: 'setUpdate',
    idle: 'sets',
    now: 'setNow',
  });
  // 别的窗口改了书架预设：重新读入（正在命名时先不重画菜单）。
  ctx.on('storage', (key) => {
    if (key !== 'shelfSets') return;
    S.sets = load();
    if (S.setId && !S.sets.some((p) => p.id === S.setId)) setCurrent(null);
    menu.sync();
  });
  // 书架重画（书的归属变了、语言变了等）时更新按钮的「已修改」状态。
  S.drawSets = () => menu.sync();
}
