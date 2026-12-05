// 后退/前进导航栈（不含阅读位置）；auto 为程序自动切书，仅覆盖栈顶而不丢前进历史。
import type { BookId } from '../types/model.ts';
import type { ShelfView } from '../types/prefs.ts';

export type NavView = ShelfView | 'expired';
export interface NavState {
  book: BookId | null;
  view: NavView | null;
  deck: boolean;
}
export interface NavStack {
  list: NavState[];
  at: number;
}

export const LIMIT = 50;
export const create = (): NavStack => ({ list: [], at: -1 });
export const same = (a: NavState, b: NavState): boolean => a.book === b.book && a.view === b.view && a.deck === b.deck;
export function note(s: NavStack, st: NavState, auto = false): void {
  const now: NavState = { book: st.book, view: st.view, deck: st.deck };
  if (s.at < 0) {
    s.list = [now];
    s.at = 0;
    return;
  }
  if (same(s.list[s.at], now)) return;
  if (auto) {
    s.list[s.at] = now;
    return;
  }
  s.list.length = s.at + 1;
  s.list.push(now);
  if (s.list.length > LIMIT) s.list.shift();
  s.at = s.list.length - 1;
}
export function go(s: NavStack, d: number, ok: (state: NavState) => boolean = () => true): NavState | null {
  for (let i = s.at + d; i >= 0 && i < s.list.length; i += d)
    if (ok(s.list[i])) {
      s.at = i;
      return s.list[i];
    }
  return null;
}
