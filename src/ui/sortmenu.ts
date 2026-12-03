// 排序选项的共用组件：阅读区的排序对话框（reader/sort.ts，持续生效的排序，当前项按下）、书架的「整理顺序」菜单（shelf/sort.ts）、
// 播放器的「整理书的顺序」「整理文件顺序」（media/deckview.ts；后两者是一次性的整理）都用 sortItem 建选项：图标 + 短描述，同一套样式（sortmenu.css）。
// 图标按种类（SORT_ICON）：名称正序 / 反序是 ↑A-Z / ↓A-Z，时间（修改时间、文件夹时间）正序 / 反序是顺时针 / 逆时针的弯箭头（中间是表针），
// 添加时间同样的弯箭头、中间是加号；其余各有图标（打乱、跟随默认、书架顺序、书内顺序）。正序：A→Z、从旧到新。
// 选项因条件不可用（虚拟书只有手动顺序，reader/sort.ts）时由调用方设 aria-disabled 与说明原因的 title，这里不管。
// 文案经 data-t 登记在描述上：阅读区的对话框随 index.html 的静态标签一起换语言（reader/shell.ts localize），别处用 relabel(根元素)。
import { t } from '../core/locale.ts';
import { make, icon } from './dom.ts';

export interface SortItemOptions {
  sub?: { id?: string } | null;
  check?: boolean;
}

// 种类 → 图标。名称（文件名、书名、名称）、时间（修改时间、文件夹时间）各用同一个种类名。
export const SORT_ICON: Record<string, string> = {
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
// label 为文案 key。按下状态由调用方设 aria-pressed。
export function sortItem(
  kind: string,
  label: string,
  { sub = null, check = false }: SortItemOptions = {},
): HTMLButtonElement {
  const b = make('button', 'sort-item'),
    text = make('span', 'sort-label'),
    name = make('span', '', t(label));
  b.dataset.sort = kind;
  name.dataset.t = label;
  text.append(name);
  if (sub) {
    const s = make('small', 'sort-sub');
    if (sub.id) s.id = sub.id;
    text.append(s);
  }
  b.append(icon(SORT_ICON[kind] ?? 'sort'), text);
  if (check) {
    const c = icon('check');
    c.classList.add('sort-check');
    b.append(c);
  }
  return b;
}
// 换界面语言后重写 root 里各选项的描述。
export function relabel(root: ParentNode): void {
  for (const s of root.querySelectorAll<HTMLElement>('.sort-item [data-t]')) s.textContent = t(s.dataset.t!);
}
