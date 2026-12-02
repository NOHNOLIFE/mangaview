// 导航历史的纯规则（reader/navhistory.ts 调用，tests/core/navstack.test.mjs 覆盖）：用户在书、书架页签、播放器模式之间走过的状态栈，供后退 / 前进。
// 状态 {book: 书的 id 或 null, view: 书架开着时的页签（'shelf' | 'library' | 'all' | 'expired'）或 null, deck: 是否在播放器模式}；不含阅读位置（每本书自己记着）。
// 栈 {list, at}：at 是当前状态的下标，其后是可以前进的状态；
// - create() → 空栈；
// - note(栈, 当前状态, auto) 记下当前的状态：栈空时作为起点，与栈顶相同什么也不做；auto（程序自己切书等，不是用户的操作）只改写栈顶；否则丢掉前进的部分、追加（至多 LIMIT 条）；
// - go(栈, d, ok) 走 d（±1）步，跳过 ok 判为不可用的状态，返回走到的状态；没有可走的返回 null、栈不动；
// - same(a, b) 两个状态是否相同。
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
