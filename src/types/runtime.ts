// 跨目录共用的运行时形状（不属于数据模型、也不属于某一个目录）。只放类型，零运行时代码。
// 目录切片（*/types.ts）只能 import ../types/*.ts，所以会被两个以上目录用到的类型放这里。

/** 签名待定的函数（占位）：P3 填充时逐个换成具体签名；不要在新代码里依赖它的返回类型。 */
export type Todo = (...args: any[]) => any;

/** ctx.keys 里登记的键盘处理器：down 返回 true 表示已处理（不再往下传）。 */
export interface KeyHandler {
  down?(e: KeyboardEvent): boolean | void;
  up?(e: KeyboardEvent): void;
  blur?(): void;
}

/** 设置面板条目（各模块在 install 里登记到 ctx.settings；panels/settings.ts 渲染）。 */
export interface SettingOption {
  value: string | number | boolean | null;
  /** 文案 key。 */
  label?: string;
  /** 已翻译的文字（如语言名）。 */
  text?: string;
}
export interface SettingItem {
  id: string;
  group: string;
  /** 文案 key。 */
  label: string;
  hint?: string;
  type: 'toggle' | 'choice' | 'button';
  options?: SettingOption[];
  get?(): unknown;
  set?(value: unknown): void;
  run?(): void | Promise<void>;
}
