// 固定行高的虚拟列表的挂载与回收（范围与滚动位置的规则在 core/rows.ts）：只为可视范围（前后各多 extra 行）建行，
// 滚出范围的行摘下来放进备用（每种至多 SPARE 个），滚进来的行先用备用的再新建，快速滚动时不反复建节点。
// 行按键认：同一个键的行在重画之间保持同一个元素（焦点、悬停详情框所在的元素不换），键变了的（滚出范围又滚回来）重新取行。
// 行元素定位用 transform（translateY(第 k 行 × 行高)），容器的总高度由调用方设。
// vrows({host, row, extra, key, type, build, fill}) → {paint(n, top, height), rowOf(key), clear()}
//   host 行的容器；row 行高（像素）；key(k) 第 k 行的键（字符串或对象）；type(k) 行的种类（备用按种类分，缺省同一种）；
//   build(type) 建一个这种的空行；fill(el, k) 把第 k 行的内容、状态全部（含按钮的可用状态）写到 el 上——备用的行带着上一次的内容，所以不能只改变化的部分。
//   paint(n, top, height)：n 行、可视区从 top 起 height 高；rowOf(key) 当前挂着的行（没有为 undefined）；clear() 全部摘下。
import { span } from '../core/rows.ts';

type TaggedRow<T extends string> = HTMLElement & { _vtype?: T };
export interface VRowsOptions<K, T extends string = string, E extends HTMLElement = HTMLElement> {
  host: HTMLElement;
  row: number;
  extra?: number;
  key(k: number): K;
  type?(k: number): T;
  build(type: T): E;
  fill(el: E, k: number): void;
}
export interface VRowsHandle<K, E extends HTMLElement = HTMLElement> {
  paint(n: number, top: number, height: number): void;
  rowOf(id: K): E | undefined;
  clear(): void;
}

const SPARE = 40;
export function vrows<K, T extends string = string, E extends HTMLElement = HTMLElement>({
  host,
  row,
  extra = 4,
  key,
  type = () => '' as T,
  build,
  fill,
}: VRowsOptions<K, T, E>): VRowsHandle<K, E> {
  const live = new Map<K, E>(), // 键 → 行元素
    spare = new Map<T, E[]>(); // 种类 → 备用的行元素
  const keep = (el: E): void => {
    el.remove();
    const ty = (el as TaggedRow<T>)._vtype!;
    let list = spare.get(ty);
    if (!list) spare.set(ty, (list = []));
    if (list.length < SPARE) list.push(el);
  };
  function paint(n: number, top: number, height: number): void {
    const [from, to] = span(n, row, top, height, extra),
      used = new Set<E>();
    for (let k = from; k < to; k++) {
      const id = key(k);
      let el = live.get(id);
      if (!el) {
        const ty = type(k);
        el = spare.get(ty)?.pop() ?? build(ty);
        (el as TaggedRow<T>)._vtype = ty;
        live.set(id, el);
      }
      fill(el, k);
      el.style.transform = 'translateY(' + k * row + 'px)';
      used.add(el);
      if (el.parentNode !== host) host.append(el);
    }
    for (const [id, el] of live)
      if (!used.has(el)) {
        live.delete(id);
        keep(el);
      }
  }
  return {
    paint,
    rowOf: (id) => live.get(id),
    clear() {
      for (const el of live.values()) keep(el);
      live.clear();
    },
  };
}
