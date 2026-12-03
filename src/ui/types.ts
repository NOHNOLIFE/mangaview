// ui/ 在 ctx 上的成员契约（切片）：提示条、自绘确认框、DOM 小工具、固定的两块容器元素。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 成员签名按各目录的实际实现写全（数据形状在本文件或 ../types/）；新增 ctx 成员先加进本切片，不要直接往 types/ctx.ts 加。
/** ui/dom.ts 的长按进度环（holdRing）：show 开始填充，done 显示完成后自动消失。 */
export interface HoldRing {
  show(icon: string, label: string): void;
  done(icon: string, label: string): void;
  hide(): void;
}
export interface ConfirmOptions {
  /** 确认按钮的文字（已翻译）。 */
  ok?: string;
  danger?: boolean;
}

export interface UiCtx {
  /** 阅读区容器 #main 与书架容器 #shelf（ui/dom.ts）。 */
  main: HTMLElement;
  shelf: HTMLDialogElement;
  /** 提示条：只给 core/ 用，别的模块直接 import say / sayKey（现状约定，见 app.ts）。 */
  sayKey(key: string, ms?: number): void;
  make<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string | null,
  ): HTMLElementTagNameMap[K];
  icon(name: string): SVGSVGElement;
  iconButton(name: string, label: string, action: (e: MouseEvent) => unknown, className?: string): HTMLButtonElement;
  /** 包装事件处理函数：出错（AbortError 除外）时记警告并提示 'failed'。 */
  safe<A extends unknown[]>(fn: (...args: A) => unknown): (...args: A) => Promise<void>;
  /** 自绘确认框（不用浏览器原生 confirm）。 */
  confirm(message: string, opts?: ConfirmOptions): Promise<boolean>;
  ring: HoldRing;
  /** 浮动面板淡出后再隐藏。 */
  fade(el: HTMLElement, show: boolean): void;
  showing(el: HTMLElement): boolean;
  settled(el: HTMLElement): boolean;
}
