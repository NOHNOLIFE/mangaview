// panels/ 在 ctx 上的成员契约（零运行时代码）。
import type { Ctx } from '../types/ctx.ts';
import type { SettingItem } from '../types/runtime.ts';
import type { SyncPrefKey, SyncPrefs } from '../types/prefs.ts';
import type { PackCache } from '../types/pack.ts';

export type ToggleKey = { [K in SyncPrefKey]: SyncPrefs[K] extends boolean ? K : never }[SyncPrefKey];
export interface ToggleOptions {
  id: ToggleKey;
  group: string;
  label: string;
  hint?: string;
  panel?: 'storage';
  def?: boolean;
  apply?: (on: boolean) => void;
}
export type ToggleCtx = Pick<Ctx, 'prefs' | 'settings' | 'get' | 'put'>;

export interface DataDirCtx {
  /** 数据文件夹可用时返回缓存实例，否则 null（不弹框、不请求授权）。 */
  cache(): Promise<PackCache | null>;
}

export interface AutoBackupCtx {
  /** 自动备份关闭或位置不可用时静默跳过，出错不抛。 */
  snapshot(kind: 'restore' | 'clear'): Promise<void>;
  /** 换到新文件夹后，若已有自动备份则询问是否恢复。 */
  offer(): Promise<void>;
  /** 位置不可用时返回 false。 */
  run(): Promise<boolean>;
}

export interface PanelsCtx {
  dataDir: DataDirCtx;
  autoBackup: AutoBackupCtx;
  settings: SettingItem<Ctx>[];
}
