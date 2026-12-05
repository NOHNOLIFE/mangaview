/** down 返回 true 表示已处理，不再往下传。 */
export interface KeyHandler {
  down?(e: KeyboardEvent): boolean | void;
  up?(e: KeyboardEvent): void;
  blur?(): void;
}

export interface SettingOption {
  value: string | number | boolean | null;
  label?: string;
  /** 已翻译的文字（如语言名），优先于 label。 */
  text?: string;
}
interface SettingBase {
  id: string;
  group: string;
  panel?: 'storage';
  hint?: string;
}
interface SettingRow extends SettingBase {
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
  action?: string;
  icon?: string;
  danger?: boolean;
  run(): void | Promise<void>;
}
export interface SettingCustom<C = unknown> extends SettingBase {
  type: 'custom';
  render(ctx: C): Node;
}
export type SettingItem<C = unknown> = SettingToggle | SettingChoice | SettingButton | SettingCustom<C>;
