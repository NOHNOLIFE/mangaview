// 排序选项的共用组件：阅读区的排序对话框（reader/sort.mjs，持续生效的排序，当前项按下）、书架的「整理顺序」菜单（shelf/sort.mjs）、
// 画中画的「整理书籍顺序」「整理文件顺序」（media/pipview.mjs；后两者是一次性的整理）都用 sortItem 建选项：图标 + 短描述，同一套样式（sortmenu.css）。
// 图标按种类（SORT_ICON）：名称正序 / 反序是 ↑A-Z / ↓A-Z，时间（修改时间、文件夹时间）正序 / 反序是顺时针 / 逆时针的弯箭头（中间是表针），
// 添加时间同样的弯箭头、中间是加号；其余各有图标（打乱、跟随默认、书架顺序、书内顺序）。正序：A→Z、从旧到新。
// limit：选项右侧的小限制图标（区段方括号加斜杠，悬停提示为文案 key 的内容，经 data-label 随语言更新），阅读区的排序对话框用它标出
// 图片区段不可用的排序（reader/sort.mjs）。
// 文案经 data-t 登记在描述上：阅读区的对话框随 index.html 的静态标签一起换语言（reader/shell.mjs localize），别处用 relabel(根元素)。
// 可装进别的文档（画中画）：元素在主文档里建好再搬过去，图标引用 sprite（画中画复制了主窗口的 sprite），样式表由 pipview.mjs 注入。
import { t } from '../core/locale.mjs';
import { make, icon } from './dom.mjs';
import { addIcons } from './icons.mjs';

const AZ = '<path d="M14 11l2.5-7 2.5 7M14.9 8.6h3.2M14 14h5l-5 6h5"/>',
  HANDS = '<path d="M12 7.5V12l2.8 1.8"/>',
  PLUS = '<path d="M12 8.5v7M8.5 12h7"/>';
addIcons({
  'sort-added-asc': '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5"/>' + PLUS,
  'sort-added-desc': '<path d="M3 12a9 9 0 1 0 2.64-6.36L3 8M3 3v5h5"/>' + PLUS,
  'sort-name-asc': '<path d="M7 20V4M3 8l4-4 4 4"/>' + AZ,
  'sort-name-desc': '<path d="M7 4v16M3 16l4 4 4-4"/>' + AZ,
  'sort-pages': '<path d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  'sort-time-asc': '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5"/>' + HANDS,
  'sort-time-desc': '<path d="M3 12a9 9 0 1 0 2.64-6.36L3 8M3 3v5h5"/>' + HANDS,
  'sec-off': '<path d="M9 4.5H5.5v15H9M15 4.5h3.5v15H15"/><path d="M4 20L20 4"/>',
});
// 种类 → 图标。名称（文件名、书名、名称）、时间（修改时间、文件夹时间）各用同一个种类名。
export const SORT_ICON = {
  nameAsc: 'sort-name-asc',
  nameDesc: 'sort-name-desc',
  timeAsc: 'sort-time-asc',
  timeDesc: 'sort-time-desc',
  folderOld: 'sort-time-asc',
  folderNew: 'sort-time-desc',
  addedOld: 'sort-added-asc',
  addedNew: 'sort-added-desc',
  shuffle: 'shuffle',
  default: 'sliders',
  shelf: 'library',
  pages: 'sort-pages',
};
// 一个选项：<button class="sort-item" data-sort=种类>[图标][描述（sub 为小字的第二行，可带 id）][check 时末尾的对勾，按下时显示]。
// label 为文案 key。按下状态由调用方设 aria-pressed。limit 为限制图标的提示文案 key（见文件开头），调用方可按需设它的 hidden。
export function sortItem(kind, label, { sub = null, check = false, limit = null } = {}) {
  const b = make('button', 'sort-item'),
    text = make('span', 'sort-label'),
    name = make('span', '', t(label));
  b.type = 'button';
  b.dataset.sort = kind;
  name.dataset.t = label;
  text.append(name);
  if (sub) {
    const s = make('small', 'sort-sub');
    if (sub.id) s.id = sub.id;
    text.append(s);
  }
  b.append(icon(SORT_ICON[kind] ?? 'sort'), text);
  if (limit) {
    const l = make('span', 'sort-limit');
    l.setAttribute('role', 'img');
    l.dataset.label = limit;
    l.title = t(limit);
    l.setAttribute('aria-label', l.title);
    l.append(icon('sec-off'));
    b.append(l);
  }
  if (check) {
    const c = icon('check');
    c.classList.add('sort-check');
    b.append(c);
  }
  return b;
}
// 换界面语言后重写 root 里各选项的描述。
export function relabel(root) {
  for (const s of root.querySelectorAll('.sort-item [data-t]')) s.textContent = t(s.dataset.t);
}
