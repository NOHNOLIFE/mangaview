// 跨目录共用的运行时形状（不属于数据模型、也不属于某一个目录）。只放类型，零运行时代码。
// 目录切片（*/types.ts）只能 import ../types/*.ts，所以会被两个以上目录用到的类型放这里。

/** ctx.keys 里登记的键盘处理器：down 返回 true 表示已处理（不再往下传）。 */
export interface KeyHandler {
  down?(e: KeyboardEvent): boolean | void;
  up?(e: KeyboardEvent): void;
  blur?(): void;
}

/** 设置面板条目（各模块在 install 里登记到 ctx.settings；panels/settings.ts 的 createPanel 按 panel 分到设置面板或「存储与备份」面板渲染）。 */
export interface SettingOption {
  value: string | number | boolean | null;
  /** 文案 key。 */
  label?: string;
  /** 已翻译的文字（如语言名）。 */
  text?: string;
}
interface SettingBase {
  id: string;
  group: string;
  /** 所在的面板：缺省为设置面板；'storage' 为「存储与备份」面板（panels/storage.ts）。 */
  panel?: 'storage';
  /** 说明文案 key。 */
  hint?: string;
}
/** 带文案 key 的标准行（custom 自绘整行，没有 label）。 */
interface SettingRow extends SettingBase {
  /** 文案 key。 */
  label: string;
}
export interface SettingToggle extends SettingRow {
  type: 'toggle';
  get(): unknown;
  set(value: unknown): void | Promise<void>;
}
export interface SettingChoice extends SettingRow {
  type: 'choice';
  options: SettingOption[];
  get(): unknown;
  set(value: unknown): void | Promise<void>;
}
export interface SettingButton extends SettingRow {
  type: 'button';
  /** 按钮文字的文案 key（缺省用 label）。 */
  action?: string;
  /** 图标名。 */
  icon?: string;
  danger?: boolean;
  run(): void | Promise<void>;
}
/** 自绘整行：render 收到 ctx（泛型 C，由 panels/types.ts 绑定为 Ctx），返回要放进行里的节点。 */
export interface SettingCustom<C = unknown> extends SettingBase {
  type: 'custom';
  render(ctx: C): Node;
}
export type SettingItem<C = unknown> = SettingToggle | SettingChoice | SettingButton | SettingCustom<C>;
