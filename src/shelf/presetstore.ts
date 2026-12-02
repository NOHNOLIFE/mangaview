// @ts-nocheck
// 预设列表的存取（搜索预设 shelfPresets、书架预设 shelfSets 共用，菜单见 ui/presetmenu.ts；纯函数 cleanList 可在 Node 里测试）。
// 列表是用户数据，存 localStorage（ctx.get / ctx.put，不随「还原默认设置」清除，随备份导出、按 id 合并）；
// 当前预设是哪个记在布局类偏好 currentKey（ctx.prefs.add，各窗口各自的）。
// cleanList(存储里读出的值, 各类预设自己的字段(p) → 对象) → 预设列表：坏数据跳过，名称修整并截断，缺 id 的补上。
// presetStore(ctx, {key, currentKey, clean}) → {items() 当前列表, current() 当前预设 id, setCurrent(id),
//   save(change) 读最新值（别的窗口可能刚改过）→ change(列表) 就地修改 → 写回, reload() 重新读入（当前预设已被删除时置空）,
//   watch(after) 别的窗口改了这个键（'storage' 事件）时重新读入并调用 after()}。
export function cleanList(v, extra = () => ({})) {
  return (Array.isArray(v) ? v : [])
    .filter((p) => p && typeof p.name === 'string' && p.name.trim())
    .map((p) => ({ id: String(p.id || crypto.randomUUID()), name: p.name.trim().slice(0, 60), ...extra(p) }));
}
export function presetStore(ctx, { key, currentKey, clean }) {
  const read = () => clean(ctx.get(key, []));
  let list = read(),
    cur = ctx.get(currentKey, null);
  const known = () => list.some((p) => p.id === cur);
  if (!known()) cur = null;
  const store = {
    items: () => list,
    current: () => cur,
    setCurrent(id) {
      cur = id;
      ctx.put(currentKey, id);
    },
    save(change) {
      list = read();
      change(list);
      ctx.put(key, list);
    },
    reload() {
      list = read();
      if (cur && !known()) cur = null;
    },
    watch(after) {
      ctx.on('storage', (k) => {
        if (k !== key) return;
        store.reload();
        after();
      });
    },
  };
  return store;
}
