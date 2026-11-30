// 书目记录的归一化（纯逻辑；读入存储中的记录、新建书时都经它）：补齐默认值、对坏数据做类型防御，清掉只在一次会话内有效的标记。
import { sortMode, sortedPages } from './model.mjs';
import { dirOf } from './sources.mjs';
// place 区分书架 / 书库；tags、bookmarks 随书目保存，导出时一并带走。added：新建的书（shelf/import.mjs）靠它补上添加时间。
// 单文件夹的写法（shelf/import.mjs 新建书时用）：b.dir / b.title / b.path 转为一个 key 为 '' 的源。
// 找不到的标记只在本次会话有效，载入时清掉并把暂存的页放回原位，由启动时的检查重新判断。
export function normalize(b) {
  b.place ??= 'shelf';
  b.added ??= Date.now();
  for (const k of ['tags', 'bookmarks', 'pages']) if (!Array.isArray(b[k])) b[k] = [];
  if (b.parked != null && !Array.isArray(b.parked)) delete b.parked;
  if (!Array.isArray(b.sources))
    b.sources =
      b.dir || b.title != null
        ? [{ key: '', title: b.title ?? null, ...(b.path && { path: b.path }), ...(b.dir && { dir: b.dir }) }]
        : [];
  b.sources = b.sources.filter((s) => s && typeof s === 'object' && typeof s.key === 'string');
  if (b.roots != null && !Array.isArray(b.roots)) delete b.roots;
  for (const s of b.sources) delete s.missing;
  delete b.dir;
  delete b.missing;
  if (b.parked?.length) {
    b.pages = b.pages.concat(b.parked);
    delete b.parked;
    if (sortMode(b) !== 'shuffle') b.pages = sortedPages(b.pages, sortMode(b), dirOf(b));
  }
  return b;
}
