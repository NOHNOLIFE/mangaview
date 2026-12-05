// ui/ 向 ctx 提供的成员类型切片（零运行时代码，仅可 import type 自 ../types/）。
export interface HoldRing {
  show(icon: string, label: string): void;
  done(icon: string, label: string): void;
  hide(): void;
}
export interface ConfirmOptions {
  ok?: string;
  danger?: boolean;
}

export interface UiCtx {
  main: HTMLElement;
  shelf: HTMLDialogElement;
  /** 仅供 core/ 通过 ctx 调用，其余模块直接 import say / sayKey。 */
  sayKey(key: string, ms?: number): void;
  make<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string | null,
  ): HTMLElementTagNameMap[K];
  icon(name: string): SVGSVGElement;
  iconButton(name: string, label: string, action: (e: MouseEvent) => unknown, className?: string): HTMLButtonElement;
  safe<A extends unknown[]>(fn: (...args: A) => unknown): (...args: A) => Promise<void>;
  confirm(message: string, opts?: ConfirmOptions): Promise<boolean>;
  ring: HoldRing;
  fade(el: HTMLElement, show: boolean): void;
  showing(el: HTMLElement): boolean;
  settled(el: HTMLElement): boolean;
}
