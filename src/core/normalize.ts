// @ts-nocheck
// 书目记录：新建（newBook、folderSource：建书记录只在这里）与读入存储时的归一化（normalize：只做类型防御，不做版本转换；2.3.0 起的兼容处理见 {HiBako_H}/pwa/docs/tracking/todo-2.3.0.zh-CN.md）。
// 虚拟书（virtual）读入时只留可用的引用页、顺序固定为手动（normalizeVirtual）。
import { orderOf, sortedPages } from './model.ts';
import { dirOf } from './sources.ts';
import { MANUAL, fullOf } from './virtual.ts';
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
// 导入的一组文件（sources.ts 的 scan / handleGroups 等产出的 group）对应的源：key 为卷的 key（单文件夹的书用 ''）。
export const folderSource = (group, key = '') => ({
  key,
  title: group.title ?? null,
  ...(group.path && { path: group.path }),
  ...(group.dir && { dir: group.dir }),
});
// 读入存储中的记录时（启动、别的窗口新增的书、备份导入）：数组字段不是数组就置空，坏的源跳过，place 取不到认识的值就放书架；
// 找不到的标记只在本次会话有效，载入时清掉并把暂存的页放回原位，由启动时的检查重新判断。
// 虚拟书（virtual.ts）：没有源、页表只有手动顺序；页不是对象或引用（ref）不全的跳过，时间范围（a、b）不合理的去掉；暂存的页（失效的引用）按完整页序（order）放回。
const LISTS = ['tags', 'bookmarks', 'pages', 'mediaPos', 'subPick', 'sources'];
const isStr = (x) => typeof x === 'string' && !!x;
function normalizeVirtual(b) {
  b.virtual = true;
  b.ordered = MANUAL;
  b.sort = null;
  b.sources = [];
  delete b.roots;
  if (!Array.isArray(b.order)) delete b.order;
  const good = (p) =>
    p && typeof p === 'object' && isStr(p.name) && isStr(p.file) && isStr(p.ref?.book) && isStr(p.ref?.page);
  b.pages = b.pages.filter(good);
  if (b.parked) b.parked = b.parked.filter(good);
  for (const p of b.pages.concat(b.parked ?? [])) {
    if (!(p.a >= 0 && Number.isFinite(p.a))) delete p.a;
    if (!(p.b >= 0 && Number.isFinite(p.b)) || p.b <= (p.a ?? 0)) delete p.b;
  }
  if (b.parked?.length) {
    b.pages = fullOf(b);
    delete b.parked;
  }
  return b;
}
export function normalize(b) {
  if (b.place !== 'library') b.place = 'shelf';
  for (const k of LISTS) if (!Array.isArray(b[k])) b[k] = [];
  if (b.parked != null && !Array.isArray(b.parked)) delete b.parked;
  b.sources = b.sources.filter((s) => s && typeof s === 'object' && typeof s.key === 'string');
  if (b.roots != null && !Array.isArray(b.roots)) delete b.roots;
  for (const s of b.sources) delete s.missing;
  if (b.virtual) return normalizeVirtual(b);
  if (b.parked?.length) {
    b.pages = b.pages.concat(b.parked);
    delete b.parked;
    if (orderOf(b) !== 'shuffle') b.pages = sortedPages(b.pages, orderOf(b), dirOf(b));
  }
  return b;
}
