// 书目记录：新建（newBook、folderSource：建书记录只在这里）与读入存储时的归一化（normalize：只做类型防御，不做版本转换；2.3.0 起的兼容处理见 docs/todo-2.3.0.zh-CN.md）。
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
// 读入存储中的记录时（启动、别的窗口新增的书、备份导入）：数组字段不是数组就置空，坏的源跳过，place 取不到认识的值就放书架；
// 找不到的标记只在本次会话有效，载入时清掉并把暂存的页放回原位，由启动时的检查重新判断。
const LISTS = ['tags', 'bookmarks', 'pages', 'mediaPos', 'subPick', 'sources'];
export function normalize(b) {
  if (b.place !== 'library') b.place = 'shelf';
  for (const k of LISTS) if (!Array.isArray(b[k])) b[k] = [];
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
