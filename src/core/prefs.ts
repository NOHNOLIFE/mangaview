import type { Ctx } from '../types/ctx.ts';
import type { WindowHost } from '../types/platform.ts';
import type { PrefAccess, PrefKey, PrefRegistry, PrefSchema, UserDataKey, UserDataSchema } from '../types/prefs.ts';
import { isFrozen, storage } from './store.ts';
import { emit } from './events.ts';
type PrefsCtx = Pick<Ctx, 'sayKey' | 'flush' | 'hold' | 'reloadOthers'>;
let ctx: PrefsCtx, host: Pick<WindowHost, 'reload'>;
export const prefix = 'mv2:';
const keys = new Set<string>(),
  wild: string[] = [], // 以 * 结尾的键拆出的前缀，避免每次遍历全集
  synced = new Map<string, ((value: unknown) => void) | null>(),
  defaults = new Map<string, unknown>(),
  own = new Map<string, unknown>(); // 本窗口的布局类偏好（跨窗口互不影响）
export const runtime = new Set<string>();
const PLAY = 'play';
// 运行时类偏好首次读取时从存档加载，之后仅在内存中读写（忽略外部变更）
let play: Record<string, unknown> | null = null;
const mine = () => {
  if (!play) {
    play = {};
    try {
      const v: unknown = JSON.parse(storage().kv.get(prefix + PLAY) ?? 'null');
      if (v && typeof v === 'object' && !Array.isArray(v)) play = v as Record<string, unknown>;
    } catch {}
  }
  return play;
};
const isPref = (k: string) => keys.has(k) || wild.some((p) => k.startsWith(p));
const layout = (k: string) => !synced.has(k) && isPref(k);

function register(key: string, def?: unknown): void {
  if (key.endsWith('*')) wild.push(key.slice(0, -1));
  if (def !== undefined) defaults.set(key, def);
  keys.add(key);
}
export const prefs: PrefRegistry = {
  sync(key: string, apply: ((value: never) => void) | null = null, def?: unknown) {
    register(key, def);
    synced.set(key, apply as ((value: unknown) => void) | null); // 内部按 unknown 存：调用方的 apply 由 PrefRegistry 的签名保证值的类型
    own.delete(key);
    return prefs;
  },
  add(key: string, def?: unknown) {
    register(key, def);
    return prefs;
  },
  runtime(key: string, def?: unknown) {
    runtime.add(key);
    if (def !== undefined) defaults.set(key, def);
    keys.add(PLAY);
    return prefs;
  },
  // 冻结时不写（其他窗口正执行全局操作，本窗口即将重载）
  save() {
    if (isFrozen()) return;
    try {
      storage().kv.set(prefix + PLAY, JSON.stringify(mine()));
      emit('kv', PLAY);
    } catch {
      ctx.sayKey('storage');
    }
  },
  has: (key: string) => keys.has(key),
};

export function get<K extends PrefKey>(key: K): PrefSchema[K];
export function get<K extends UserDataKey>(key: K, fallback: UserDataSchema[K]): UserDataSchema[K];
export function get<K extends PrefKey>(key: K, fallback: PrefSchema[K]): PrefSchema[K];
export function get(key: string, ...rest: unknown[]): unknown {
  const otherwise = rest.length ? rest[0] : (defaults.get(key) ?? null);
  if (runtime.has(key)) return mine()[key] ?? otherwise;
  if (own.has(key)) return own.get(key) ?? otherwise;
  let value: unknown = null;
  try {
    value = JSON.parse(storage().kv.get(prefix + key) ?? 'null');
  } catch {}
  if (layout(key)) own.set(key, value);
  return value ?? otherwise;
}
export function put<K extends PrefKey>(key: K, value: PrefSchema[K]): void;
export function put<K extends UserDataKey>(key: K, value: UserDataSchema[K]): void;
export function put(key: string, value: unknown): void {
  if (isFrozen()) return;
  if (runtime.has(key)) {
    mine()[key] = value;
    prefs.save();
    return;
  }
  if (layout(key)) own.set(key, value);
  try {
    storage().kv.set(prefix + key, JSON.stringify(value));
    emit('kv', key);
  } catch {
    ctx.sayKey('storage');
  }
}
export function dropKey(key: PrefKey | UserDataKey | string): void {
  if (isFrozen()) return;
  if (runtime.has(key)) {
    delete mine()[key];
    prefs.save();
    return;
  }
  own.delete(key);
  try {
    storage().kv.remove(prefix + key);
    emit('kv', key);
  } catch {
    ctx.sayKey('storage');
  }
}
// 编译期检查：确保重载签名与 PrefAccess 一致
const _access: Pick<PrefAccess, 'get' | 'put' | 'dropKey'> = { get, put, dropKey };
void _access;

export function install(c: PrefsCtx, h: Pick<WindowHost, 'reload'>) {
  ctx = c;
  host = h;
  storage().kv.onExternalChange((k, newValue) => {
    if (!k?.startsWith(prefix) || isFrozen()) return;
    const key = k.slice(prefix.length);
    if (layout(key)) return;
    let value: unknown = null;
    try {
      value = JSON.parse(newValue ?? 'null');
    } catch {}
    if (synced.has(key)) {
      try {
        synced.get(key)?.(value);
      } catch (err) {
        console.warn(err);
      }
      emit('pref', key, value);
    }
    emit('storage', key, value);
  });
}
export async function resetPrefs() {
  ctx.flush();
  await ctx.hold();
  try {
    const { kv, session } = storage();
    for (const key of kv.keys()) if (key.startsWith(prefix) && isPref(key.slice(prefix.length))) kv.remove(key);
    session.set(prefix + 'reset', '1');
  } catch {
    ctx.sayKey('storage');
    ctx.reloadOthers('reset');
    return;
  }
  ctx.reloadOthers('reset');
  host.reload();
}
