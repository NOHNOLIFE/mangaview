import { t } from '../core/locale.ts';
import { make, icon } from './dom.ts';

export interface SortItemOptions {
  sub?: { id?: string } | null;
  check?: boolean;
}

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
export function relabel(root: ParentNode): void {
  for (const s of root.querySelectorAll<HTMLElement>('.sort-item [data-t]')) s.textContent = t(s.dataset.t!);
}
