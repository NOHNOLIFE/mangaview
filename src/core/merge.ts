// 多窗口写入合并（纯逻辑，core/books.ts 的保存 persist / persistFields 与接收其他窗口改动 pull 共用，tests/core/merge.test.mjs 覆盖）。
// 每本书只记“本窗口所知的存储版本”各字段的指纹（base），不保留整本副本。保存时在同一个读写事务里读出存储中的最新记录：
// 本窗口没改过的字段沿用存储中的值；两边都改过的字段，带 id 的条目数组（如书签；按页名记的 mediaPos、subPick 以 page 为键）按条目合并，基本类型数组（如标签）按集合合并，其余以本窗口为准。
// 字段名一律不写死：新增的字段自动参与合并，不认识的字段原样保留。页面列表等由磁盘推导的数据冲突时以后写的为准，刷新时会重新得出。
// 指纹分两种：s 区分句柄等对象本身（本窗口换成同名文件夹的新句柄也算改动），l 只看内容（存储读出的句柄总是新对象，按种类和名称比较）。
// 一条记录的各字段按字段名取值：记录是任意形状的对象（书目、备份里的记录），字段名一律不写死。
type Rec = object;
const at = (rec: Rec, k: string): unknown => (rec as Record<string, unknown>)[k];
// 一个字段值的指纹：l 只看内容，s 另含对象本身的标识；v 为基本类型数组的取值，e 为带 id 的条目数组里各条目的指纹。
export interface Print {
  l: number;
  s: number;
  v?: unknown[];
  e?: Map<string | number, Print>;
}
export type Base = Map<string, Print>;
type Entry = Record<string, unknown>;
const ids = new WeakMap<object, number>();
let seq = 0,
  a = 0,
  b = 0,
  sid = 0;
const plain = (v: object) => {
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};
function mix(c: number) {
  a = Math.imul(a ^ c, 2654435761);
  b = Math.imul(b ^ c, 1597334677);
}
function str(s: string) {
  mix(s.length);
  for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i));
}
function walk(v: unknown): void {
  switch (typeof v) {
    case 'string':
      mix(1);
      str(v);
      return;
    case 'number':
      mix(2);
      if (Number.isInteger(v) && Math.abs(v) < 2 ** 31) mix(v | 0);
      else str(String(v));
      return;
    case 'boolean':
      mix(v ? 3 : 4);
      return;
    case 'bigint':
      mix(6);
      str(String(v));
      return;
    case 'undefined':
    case 'function':
    case 'symbol':
      mix(5);
      return;
  }
  if (v === null) {
    mix(7);
    return;
  }
  if (Array.isArray(v)) {
    mix(8);
    mix(v.length);
    for (let i = 0; i < v.length; i++) walk(v[i]);
    return;
  }
  if (plain(v as object)) {
    // 键值对的指纹相加：与键的先后顺序无关
    mix(9);
    const pa = a,
      pb = b;
    let sa = 0,
      sb = 0;
    for (const k in v as object) {
      const x = (v as Record<string, unknown>)[k];
      if (x === undefined) continue;
      a = pa;
      b = pb;
      str(k);
      walk(x);
      sa = (sa + a) | 0;
      sb = (sb + b) | 0;
    }
    a = pa;
    b = pb;
    mix(sa);
    mix(sb);
    return;
  }
  // 句柄、Blob、日期等：内容按可同步读到的属性，对象本身另记在 sid
  mix(10);
  const o = v as object;
  if (o instanceof Date) str(String(o.getTime()));
  else {
    str(o.constructor?.name ?? '');
    for (const k of ['kind', 'name', 'size', 'type']) {
      const x = at(o, k);
      if (typeof x === 'string' || typeof x === 'number') str(String(x));
    }
  }
  let i = ids.get(o);
  if (i == null) ids.set(o, (i = ++seq));
  sid = (sid + Math.imul(i, 2654435761)) | 0;
}
const pack = (x: number, y: number) => (x >>> 0) * 2097152 + (y >>> 11);
// 字段值的指纹：{l 内容, s 内容 + 对象标识}。
export function print(v: unknown): Print {
  a = 0x811c9dc5;
  b = 0x9e3779b9;
  sid = 0;
  walk(v);
  const l = pack(a, b);
  if (!sid) return { l, s: l };
  mix(sid);
  return { l, s: pack(a, b) };
}
const NONE = print(undefined);
// 条目的键：带 id 的取 id（书签）；按页名记的（播放位置 mediaPos、字幕选择 subPick）没有 id，取页名 page。
const idOf = (x: Entry) => (x.id ?? x.page) as string | number;
const keyed = (v: unknown): v is Entry[] =>
  Array.isArray(v) &&
  v.every(
    (x) => x && typeof x === 'object' && plain(x) && (typeof idOf(x) === 'string' || typeof idOf(x) === 'number'),
  ) &&
  new Set(v.map(idOf)).size === v.length;
const flat = (v: unknown): v is unknown[] => Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object');
function field(v: unknown): Print {
  const f = print(v);
  if (Array.isArray(v) && v.length) {
    if (flat(v)) f.v = [...v];
    else if (keyed(v)) f.e = new Map(v.map((x) => [idOf(x), print(x)]));
  }
  return f;
}
// 一条记录的 base：字段名 → 指纹（条目数组另记各条目的指纹，基本类型数组另记取值）。
export function snap(rec: Rec): Base {
  const m: Base = new Map();
  for (const k of Object.keys(rec)) if (k !== 'id' && at(rec, k) !== undefined) m.set(k, field(at(rec, k)));
  return m;
}
export function refresh(base: Base, rec: Rec, keys: Iterable<string>): void {
  for (const k of keys) {
    if (at(rec, k) === undefined) base.delete(k);
    else base.set(k, field(at(rec, k)));
  }
}
const keysOf = (base: Base, ...recs: Rec[]) =>
  new Set([...base.keys(), ...recs.flatMap((r) => Object.keys(r))].filter((k) => k !== 'id'));
// 集合合并：保留对方的，去掉本窗口删掉的，加上本窗口新增的。
function union(base: unknown[], mine: unknown[], theirs: unknown[]) {
  const was = new Set(base),
    m = new Set(mine),
    t = new Set(theirs);
  return [...theirs.filter((x) => !was.has(x) || m.has(x)), ...mine.filter((x) => !was.has(x) && !t.has(x))];
}
// 条目合并（按 id）：顺序沿用存储中的，本窗口新增的接在后面；任一边删除的不再加回；两边都改了同一条时以本窗口为准。
function entries(base: Map<string | number, Print>, mine: Entry[], theirs: Entry[]) {
  const mm = new Map(mine.map((x) => [idOf(x), x])),
    out: Entry[] = [],
    seen = new Set();
  for (const x of theirs) {
    const m = mm.get(idOf(x)),
      was = base.get(idOf(x));
    if (!m) {
      if (!was) out.push(x);
      continue;
    }
    seen.add(idOf(x));
    out.push(!was || print(m).s !== was.s || print(x).l === print(m).l ? m : x);
  }
  for (const m of mine) if (!seen.has(idOf(m)) && !base.has(idOf(m))) out.push(m);
  return out;
}
// 保存：mine 是内存中的书，theirs 是存储中的最新记录。返回要写入的记录 out，
// take：本窗口没改、存储中已变的字段（内存随之跟进）；joined：两边合并出的新值（内存也换成它）。
// keys：只合并这几个字段（按字段的批量保存 persistFields，其余字段原样取存储中的），不给时为全部字段。
export interface Merged {
  out: Record<string, unknown>;
  take: string[];
  joined: string[];
  /** 本窗口改过的字段（相对 base）：books.ts 据此判断用户有没有改动（updatedAt）。 */
  edited: string[];
}
export function merge(base: Base, mine: Rec, theirs: Rec, keys: Iterable<string> = keysOf(base, mine, theirs)): Merged {
  const out: Record<string, unknown> = { ...theirs },
    take: string[] = [],
    joined: string[] = [],
    edited: string[] = [];
  for (const k of keys) {
    const was = base.get(k) ?? NONE,
      m = print(at(mine, k)),
      t = print(at(theirs, k));
    if (m.s === was.s) {
      if (t.l !== was.l) take.push(k);
      continue;
    }
    edited.push(k);
    let v = at(mine, k);
    if (t.l !== was.l && t.l !== m.l) {
      const tv = at(theirs, k);
      if (flat(v) && flat(tv)) v = union(was.v ?? [], v, tv);
      else if (keyed(v) && keyed(tv)) v = entries(was.e ?? new Map(), v, tv);
      if (v !== at(mine, k)) joined.push(k);
    }
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return { out, take, joined, edited };
}
// 接收其他窗口的改动：返回存储中已变、而本窗口没有未保存改动的字段（有未保存改动的留到保存时合并）。
export function changes(base: Base, mine: Rec, theirs: Rec): string[] {
  const out: string[] = [];
  for (const k of keysOf(base, mine, theirs)) {
    const was = base.get(k) ?? NONE;
    if (print(at(mine, k)).s === was.s && print(at(theirs, k)).l !== was.l) out.push(k);
  }
  return out;
}
// 把存储中的字段值换进内存中的书：数组里内容相同的条目沿用本窗口的对象（页面对象带着缩略图缓存的标识和本次会话的句柄状态）。
export function adopt(target: Rec, k: string, value: unknown): void {
  const t = target as Record<string, unknown>,
    old = t[k];
  if (value === undefined) {
    delete t[k];
    return;
  }
  if (Array.isArray(old) && Array.isArray(value)) {
    const pool = new Map<number, unknown[]>();
    for (const x of old)
      if (x && typeof x === 'object') {
        const l = print(x).l;
        if (!pool.has(l)) pool.set(l, []);
        pool.get(l)!.push(x);
      }
    t[k] = value.map((x: unknown) => {
      if (!x || typeof x !== 'object') return x;
      const list = pool.get(print(x).l);
      return list?.length ? list.shift() : x;
    });
  } else t[k] = value;
}
