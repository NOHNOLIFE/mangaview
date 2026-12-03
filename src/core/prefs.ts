// 偏好的存取与跨窗口同步：登记（prefs.sync / prefs.add / prefs.runtime）、读写（get / put / dropKey），
// 别的窗口的改动（kv 的外部变化通知），还原默认设置（resetPrefs）。存取经装配时注入的 StorageAdapter（core/store.ts），不直接碰 localStorage。
import type { Ctx } from '../types/ctx.ts';
import type { WindowHost } from '../types/platform.ts';
import type { PrefAccess, PrefKey, PrefRegistry, PrefSchema, UserDataKey, UserDataSchema } from '../types/prefs.ts';
import { isFrozen, storage } from './store.ts';
import { emit } from './events.ts';
// 本模块用到的 ctx 成员（切片）：提示条、保存阅读位置，以及 windows.ts 稍后装上的全局操作前后的通知。
type PrefsCtx = Pick<Ctx, 'sayKey' | 'flush' | 'hold' | 'reloadOthers'>;
let ctx: PrefsCtx, host: Pick<WindowHost, 'reload'>;
export const prefix = 'mv2:';
// 偏好（界面设置与布局）：「还原默认设置」只清除这些键，再重新载入页面，各模块按默认值重新安装。
// 书目、书签、标签、阅读位置（pos:*）、最近打开的书（last）、搜索预设等数据不在其中。键名不含 mv2: 前缀；以 * 结尾表示该前缀下的所有键。
// 偏好由拥有它的模块在 install 里登记（这里没有总表；键名与值类型的总表是 types/prefs.ts 的 PrefSchema），多个窗口时分三类：
// - 设置类：ctx.prefs.sync('键名', apply, 默认值?)。跨窗口即时同步：别的窗口改动后，本窗口调用 apply(新值) 并派发 'pref' 事件（键名, 新值）。
//   设置面板里的开关用 panels/settings.ts 的 toggle 登记（偏好与设置条目一处完成，默认值也在那里）。
// - 布局类：ctx.prefs.add('键名', 默认值?)。侧栏、宽度、列表样式等，各窗口互不影响：本窗口读过或写过之后只用自己的值，最后写入的作为下次启动的值。
// - 运行时类：ctx.prefs.runtime('键名', 默认值?)。播放设置（滚动 / 播放模式与速率、循环、自动播放、音量、字幕开关等）：全部存在一个 localStorage 键（mv2:play，值为对象）里；
//   本窗口第一次读时载入一次，之后读写都在内存里（别的窗口的写入不理会，kv 的外部变化对它无效），put 任何一项即把本窗口的整套写回，所以下次启动（任何窗口）读到的是最后写入的那一整套。
//   prefs.save() 立刻把本窗口的整套写回（窗口副本在新开窗口前调用）。「还原默认设置」清除这一个键。
// 默认值只在登记时写一处：get(键名) 不给第二个参数时取它（给了就用给的，数据类的键没有登记的默认值）。其余的键（数据）总是读最新值。
const keys = new Set<string>(), // 登记过的偏好键（运行时类的单项键不在其中，它们合在 PLAY 一个键里）
  wild: string[] = [], // 以 * 结尾的键拆出的前缀，判断一个键是不是偏好时不必每次展开整个集合
  synced = new Map<string, ((value: unknown) => void) | null>(),
  defaults = new Map<string, unknown>(),
  own = new Map<string, unknown>(); // 本窗口的布局类偏好
export const runtime = new Set<string>(); // 运行时类偏好的键
const PLAY = 'play';
// 本窗口的整套运行时类偏好：第一次读时从存档载入一次，之后只在内存里读写。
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

// 设置类与布局类都要登记键与默认值。
function register(key: string, def?: unknown): void {
  if (key.endsWith('*')) wild.push(key.slice(0, -1));
  if (def !== undefined) defaults.set(key, def);
  keys.add(key);
}
// 登记表：具名对象（不再是被改造的 Set）。方法都返回 prefs 自己，可以链式调用。
// 内部实现按 string 键写；对外的键名与值类型由 PrefRegistry 的签名约束。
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
  // 冻结时（别的窗口正在做全局操作，本窗口即将重新载入）不写，见 windows.ts。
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

// 读：偏好键取登记的默认值（第二个参数优先）；数据类的键（UserDataKey、pos:*）总是读最新值。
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
// 编译期检查：get / put 的重载与契约 PrefAccess 一致（ctx.get / ctx.put 直接用它们）。
const _access: Pick<PrefAccess, 'get' | 'put' | 'dropKey'> = { get, put, dropKey };
void _access;

// host：重新载入本窗口（WindowHost.reload，app.ts 装配时传入）。
export function install(c: PrefsCtx, h: Pick<WindowHost, 'reload'>) {
  ctx = c;
  host = h;
  // 别的窗口写入 localStorage：设置类即时应用；布局类与运行时类（mv2:play）不理会；其余派发 'storage' 事件（键名, 新值），如书架页据此更新搜索预设。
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
// 其他窗口先停止写入，本窗口清除偏好后连同它们一起重新载入（windows.ts）。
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
