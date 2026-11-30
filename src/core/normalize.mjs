// 书目记录：新建（newBook、folderSource：建书记录只在这里）与读入存储时的归一化（normalize：类型防御，以及 2.2.16 改名前旧字段名的转换，见 renameOld）。
import { orderOf, sortedPages } from './model.mjs';
import { dirOf } from './sources.mjs';
// 新建一本书的记录，fields 覆盖默认值。place 区分书架 / 书库；tags、bookmarks 随书目保存，导出时一并带走；
// added 是添加时间；sort（本书的排序设置）为 null 表示页序跟随默认排序（页表实际的排序记在 ordered）；mediaPos、subPick 是按页记的播放位置与字幕选择（media/）。
// 不放进 books（调用方 books.set 后 persist）。
export const newBook = (fields = {}) => ({
  id: crypto.randomUUID(),
  added: Date.now(),
  place: 'shelf',
  sort: null,
  tags: [],
  bookmarks: [],
  mediaPos: [],
  subPick: [],
  sources: [],
  pages: [],
  ...fields,
});
// 导入的一组文件（sources.mjs 的 scan / handleGroups 等产出的 group）对应的源：key 为卷的 key（单文件夹的书用 ''）。
export const folderSource = (group, key = '') => ({
  key,
  title: group.title ?? null,
  ...(group.path && { path: group.path }),
  ...(group.dir && { dir: group.dir }),
});
// 2.2.16 改名前的记录（整个转换只在这里读旧字段名，别处不再兼容；以后不再需要时连同 tests/core/normalize.test.mjs 里的用例整段删除）：
// 书签与区段书签 end：name（页名）→ page、label（显示名）→ name、at → created；mediaPos、subPick 的条目 id（页名）→ page；
// 书的 sortOverride → sort、sortMode → ordered。已是新名的原样保留；备份导入、别的窗口新增的书也都经 normalize。
const isObj = (v) => !!v && typeof v === 'object';
function renamePoint(m) {
  if (!isObj(m) || 'page' in m || typeof m.name !== 'string') return;
  const { name, label, at } = m;
  m.page = name;
  delete m.name;
  if (label !== undefined) m.name = label;
  if (at !== undefined) m.created = at;
  delete m.label;
  delete m.at;
}
function renameOld(b) {
  for (const [from, to] of [
    ['sortOverride', 'sort'],
    ['sortMode', 'ordered'],
  ]) {
    if (from in b && !(to in b)) b[to] = b[from];
    delete b[from];
  }
  for (const m of b.bookmarks) {
    renamePoint(m);
    if (isObj(m)) renamePoint(m.end);
  }
  for (const k of ['mediaPos', 'subPick'])
    for (const x of b[k])
      if (isObj(x) && !('page' in x) && 'id' in x) {
        x.page = x.id;
        delete x.id;
      }
}
// 读入存储中的记录时（启动、别的窗口新增的书、备份导入）：数组字段不是数组就置空，坏的源跳过，place 取不到认识的值就放书架，旧字段名转成新名；
// 找不到的标记只在本次会话有效，载入时清掉并把暂存的页放回原位，由启动时的检查重新判断。
const LISTS = ['tags', 'bookmarks', 'pages', 'mediaPos', 'subPick', 'sources'];
export function normalize(b) {
  if (b.place !== 'library') b.place = 'shelf';
  for (const k of LISTS) if (!Array.isArray(b[k])) b[k] = [];
  renameOld(b);
  if (b.parked != null && !Array.isArray(b.parked)) delete b.parked;
  b.sources = b.sources.filter((s) => s && typeof s === 'object' && typeof s.key === 'string');
  if (b.roots != null && !Array.isArray(b.roots)) delete b.roots;
  for (const s of b.sources) delete s.missing;
  if (b.parked?.length) {
    b.pages = b.pages.concat(b.parked);
    delete b.parked;
    if (orderOf(b) !== 'shuffle') b.pages = sortedPages(b.pages, orderOf(b), dirOf(b));
  }
  return b;
}
