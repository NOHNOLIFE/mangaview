// 书的顺序（纯逻辑，界面见 sort.mjs，tests/core/order.test.mjs 覆盖）。
// 每本书有一个位次 rank（数字，越大越靠前；没有时取添加时间 added，所以新添加的在前）。书架、书库、全部、过期书籍各列表都按位次排列，
// 是同一条线上的不同子集；位次是用户数据，只在明确的操作里改变：整理顺序（一次性排序）、移动到顶部、移入书架 / 书库、重复添加、应用书架预设。
// - rankOf(书) → 位次；byRank(tie) → 显示顺序的比较函数（位次相同时用 tie）；
// - arrange(按期望顺序排好的书) → [[书, 新位次]]：把这些书原有的位次从大到小重新分给它们，不在其中的书与它们的相对位置不变；
//   原有位次相同的依次减 1 拉开。只返回位次有变化的。
// - lift(要移到最前的书（按期望顺序）, 全部书, 现在) → [[书, 新位次]]：位次都大于其余的书；已经在最前且顺序相同时为空。
// - topRank(全部书, 现在) → 比所有书都靠前的位次（新添加、重复添加的书用）。
// - pickRange(显示顺序的 id 列表, 上一次点选的 id, 这次的 id) → 两者之间（含两端）的 id，按显示顺序；上一次的不在列表里时只有这次的（Shift+右键选一段，select.mjs）。
// - sorter(种类, 名称比较) → 一次性排序的比较函数。种类：添加时间 addedNew / addedOld、文件夹时间 folderNew / folderOld（未知的排在最后）、
//   名称 nameAsc / nameDesc；时间相同或未知时按名称。
export const SORTS = ['addedNew', 'addedOld', 'folderNew', 'folderOld', 'nameAsc', 'nameDesc'];
export const rankOf = (b) => (Number.isFinite(b.rank) ? b.rank : Number.isFinite(b.added) ? b.added : 0);
export const byRank =
  (tie = () => 0) =>
  (a, b) =>
    rankOf(b) - rankOf(a) || tie(a, b);
export function arrange(list) {
  const slots = list.map(rankOf).sort((a, b) => b - a);
  for (let i = 1; i < slots.length; i++) if (slots[i] >= slots[i - 1]) slots[i] = slots[i - 1] - 1;
  return list.map((b, i) => [b, slots[i]]).filter(([b, r]) => b.rank !== r);
}
export function topRank(all, now = Date.now()) {
  let max = -Infinity;
  for (const b of all) max = Math.max(max, rankOf(b));
  return Math.max(now, max + 1);
}
export function lift(list, all, now = Date.now()) {
  if (!list.length) return [];
  const moving = new Set(list);
  let max = -Infinity;
  for (const b of all) if (!moving.has(b)) max = Math.max(max, rankOf(b));
  if (list.every((b, i) => rankOf(b) > max && (!i || rankOf(b) < rankOf(list[i - 1])))) return [];
  const top = Math.max(now, max + list.length);
  return list.map((b, i) => [b, top - i]);
}
export function pickRange(order, from, to) {
  const a = order.indexOf(from),
    b = order.indexOf(to);
  if (b < 0) return [];
  if (a < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}
export function sorter(kind, name = () => 0) {
  const num = (key, dir) => (a, b) => {
    const ka = Number.isFinite(a[key]),
      kb = Number.isFinite(b[key]);
    return ka !== kb ? (ka ? -1 : 1) : ka && a[key] !== b[key] ? dir * (a[key] - b[key]) : name(a, b);
  };
  return {
    addedNew: num('added', -1),
    addedOld: num('added', 1),
    folderNew: num('folderTime', -1),
    folderOld: num('folderTime', 1),
    nameAsc: name,
    nameDesc: (a, b) => name(b, a),
  }[kind];
}
