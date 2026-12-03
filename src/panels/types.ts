// panels/ 在 ctx 上的成员契约（切片）：设置面板的条目登记表（面板本身不往 ctx 上放成员）。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 设置面板、备份面板、帮助面板自身不暴露其他 ctx 成员，面板内部状态在各自文件里；
// 备份面板用到的存档格式见 ../types/model.ts 的 BackupFile，导入 / 导出读写经 ../types/storage.ts 与 platform.ts 的 FileHost。
import type { Ctx } from '../types/ctx.ts';
import type { SettingItem } from '../types/runtime.ts';
import type { SyncPrefKey, SyncPrefs } from '../types/prefs.ts';
import type { PackCache } from '../types/pack.ts';

/** 设置类偏好里值为布尔的键：可以用 toggle 登记成开关。 */
export type ToggleKey = { [K in SyncPrefKey]: SyncPrefs[K] extends boolean ? K : never }[SyncPrefKey];
/** panels/settings.ts toggle 的选项：偏好键就是 id，值是布尔，缺省为 def（默认 true）；apply 在本窗口与别的窗口切换后调用。 */
export interface ToggleOptions {
  id: ToggleKey;
  group: string;
  /** 文案 key。 */
  label: string;
  hint?: string;
  def?: boolean;
  apply?: (on: boolean) => void;
}
/** toggle 用到的 ctx 成员。 */
export type ToggleCtx = Pick<Ctx, 'prefs' | 'settings' | 'get' | 'put'>;

/** 数据文件夹（panels/datadir.ts 安装）：给要写解压缓存等数据的功能用。 */
export interface DataDirCtx {
  /**
   * 数据文件夹可用（含「暂用浏览器存储」）即真。未选时弹对话框「选择文件夹 / 暂用浏览器存储（C 盘）/ 取消」；
   * 已选但本次会话还没授权（'prompt'）时请求恢复授权。要在用户手势里调用（选择框与授权请求需要）。
   */
  ensure(): Promise<boolean>;
  /** 解压缓存：数据文件夹当前可用时为它，否则 null（不弹框、不请求授权）。 */
  cache(): Promise<PackCache | null>;
}

export interface PanelsCtx {
  /** 数据文件夹（panels/datadir.ts）。 */
  dataDir: DataDirCtx;
  /** 设置面板条目：各模块在 install 里 push（toggle 辅助见 panels/settings.ts）；panels/settings.ts、panels/backup.ts、reader/shell.ts 读取。 */
  settings: SettingItem<Ctx>[];
}
