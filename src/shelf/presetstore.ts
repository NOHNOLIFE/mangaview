// 预设列表的用户数据存取（localStorage 跨窗口同步）与各窗口独立的当前预设状态。
import type { Ctx } from '../types/ctx.ts';
import type { LayoutPrefKey, PrefSchema, UserDataKey, UserDataSchema } from '../types/prefs.ts';

export interface PresetItem {
  id: string;
  name: string;
}
export interface PresetStore<T extends PresetItem> {
  items(): T[];
  current(): string | null;
  setCurrent(id: string | null): void;
  save(change: (list: T[]) => void): void;
  reload(): void;
  watch(after: () => void): void;
}
type RawRecord = Record<string, unknown>;
type PresetListKey = { [K in UserDataKey]: UserDataSchema[K] extends PresetItem[] ? K : never }[UserDataKey];
type PresetCurrentKey = { [K in LayoutPrefKey]: string | null extends PrefSchema[K] ? K : never }[LayoutPrefKey];

export function cleanList<E extends object = Record<string, never>>(
  v: unknown,
  extra: (p: RawRecord) => E = () => ({}) as E,
): Array<PresetItem & E> {
  return (Array.isArray(v) ? v : [])
    .filter(
      (p): p is RawRecord & { name: string } =>
        !!p &&
        typeof p === 'object' &&
        typeof (p as RawRecord).name === 'string' &&
        Boolean(((p as RawRecord).name as string).trim()),
    )
    .map((p) => ({ id: String(p.id || crypto.randomUUID()), name: p.name.trim().slice(0, 60), ...extra(p) }));
}
export function presetStore<K extends PresetListKey, CK extends PresetCurrentKey>(
  ctx: Pick<Ctx, 'get' | 'put' | 'on'>,
  {
    key,
    currentKey,
    clean,
  }: {
    key: K;
    currentKey: CK;
    clean: (v: unknown) => UserDataSchema[K];
  },
): PresetStore<UserDataSchema[K][number]> {
  type T = UserDataSchema[K][number];
  const read = (): T[] => clean(ctx.get(key, [] as UserDataSchema[K]));
  let list: T[] = read(),
    cur: string | null = ctx.get(currentKey, null as PrefSchema[CK]) as string | null;
  const known = () => list.some((p) => p.id === cur);
  if (!known()) cur = null;
  const store: PresetStore<T> = {
    items: () => list,
    current: () => cur,
    setCurrent(id) {
      cur = id;
      ctx.put(currentKey, id as PrefSchema[CK]);
    },
    save(change) {
      list = read();
      change(list);
      ctx.put(key, list as UserDataSchema[K]);
    },
    reload() {
      list = read();
      if (cur && !known()) cur = null;
    },
    watch(after) {
      ctx.on('storage', (k) => {
        if (k !== key) return;
        store.reload();
        after();
      });
    },
  };
  return store;
}
