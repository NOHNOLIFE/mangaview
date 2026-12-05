// 多窗口字段级指纹合并（l 仅看内容；s 另区分句柄/对象标识，如换同名新句柄）。
type Rec = object;
const at = (rec: Rec, k: string): unknown => (rec as Record<string, unknown>)[k];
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
// mediaPos、subPick 无 id，按 page 作条目键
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
function union(base: unknown[], mine: unknown[], theirs: unknown[]) {
  const was = new Set(base),
    m = new Set(mine),
    t = new Set(theirs);
  return [...theirs.filter((x) => !was.has(x) || m.has(x)), ...mine.filter((x) => !was.has(x) && !t.has(x))];
}
// 任一边删除不再加回；双边均修改同一条目时以本窗口为准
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
/** keys 省略时合并全部字段；否则仅合并指定字段，其余保留存储值。 */
export interface Merged {
  out: Record<string, unknown>;
  take: string[];
  joined: string[];
  /** 供 books.ts 判断是否触发 updatedAt。 */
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
// 仅收集无未保存改动的远端字段；有未保存改动的留待保存时合并
export function changes(base: Base, mine: Rec, theirs: Rec): string[] {
  const out: string[] = [];
  for (const k of keysOf(base, mine, theirs)) {
    const was = base.get(k) ?? NONE;
    if (print(at(mine, k)).s === was.s && print(at(theirs, k)).l !== was.l) out.push(k);
  }
  return out;
}
// 数组中内容相同的条目沿用原对象，保住页对象上的缩略图标识与句柄会话状态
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
