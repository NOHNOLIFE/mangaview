// 书架多选与书架预设的纯逻辑（不含界面，见 select.mjs、shelfsets.mjs）：
// - pickRange(显示顺序的 id 列表, 上一次点选的 id, 这次的 id) → 两者之间（含两端）的 id，按显示顺序；上一次的不在列表里时只有这次的；
// - 书架预设存的是书架里有哪些书（书的 id 集合）。书 = {id, place, expired}：过期书不参与（应用时不动、比较时不算），
//   place 不是 'library' 的算在书架里；预设里已不存在的书忽略。
//   shelfIds(书) → 书架里的书的 id；plan(书, 预设的 ids) → {toShelf, toLibrary} 应用预设要移动的书的 id；
//   sameShelf(书, ids) → 书架正好是这个预设（plan 为空）；savedAs(书, 预设列表) → 与当前书架相同的第一个预设。
export function pickRange(order, from, to) {
  const a = order.indexOf(from),
    b = order.indexOf(to);
  if (b < 0) return [];
  if (a < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}
const live = (list) => list.filter((b) => b && !b.expired);
const onShelf = (b) => b.place !== 'library';
export const shelfIds = (list) =>
  live(list)
    .filter(onShelf)
    .map((b) => b.id);
export function plan(list, ids) {
  const want = new Set(ids),
    toShelf = [],
    toLibrary = [];
  for (const b of live(list))
    if (want.has(b.id) && !onShelf(b)) toShelf.push(b.id);
    else if (!want.has(b.id) && onShelf(b)) toLibrary.push(b.id);
  return { toShelf, toLibrary };
}
export function sameShelf(list, ids) {
  const p = plan(list, ids);
  return !p.toShelf.length && !p.toLibrary.length;
}
export const savedAs = (list, sets) => sets.find((s) => sameShelf(list, s.ids)) ?? null;
// 读入存储里的书架预设：坏数据跳过，名称修整，ids 去重、只留字符串。
export function cleanSets(v) {
  return (Array.isArray(v) ? v : [])
    .filter((p) => p && typeof p.name === 'string' && p.name.trim())
    .map((p) => ({
      id: String(p.id || crypto.randomUUID()),
      name: p.name.trim().slice(0, 60),
      ids: [...new Set((Array.isArray(p.ids) ? p.ids : []).filter((x) => typeof x === 'string'))],
    }));
}
