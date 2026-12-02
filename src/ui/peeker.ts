// 悬停浮出的状态机（播放器面板的功能栏与播放列表，media/deckview.ts、media/decklist.ts）：根元素 root 上的一个类 cls 表示「已浮出」。
// 显示前有短暂停留（防误触，与阅读界面的侧栏一致），收起时稍等再淡出，快速划过不弹出。
// peeker(root, cls, busy, changed) → {shown(), want(是否显示, 延迟?), check()}：
// - want(v, ms)：要显示 / 收起；ms 省略时显示前停留 DWELL、收起前停留 LEAVE，ms 为 0 立即切换；同一个目标重复调用不重新计时；
// - busy()：为真时不收起（如键盘聚焦其中、弹出层开着），check() 在 busy 变化之后补收起；
// - changed(是否显示)：在类切换之后调用。
export const DWELL = 150, // 浮出前的停留（毫秒）
  LEAVE = 400; // 指针离开后多久淡出

export interface PeekerHandle {
  shown(): boolean;
  want(v: boolean, ms?: number): void;
  check(): void;
}

export function peeker(
  root: Element,
  cls: string,
  busy: () => boolean,
  changed: (shown: boolean) => void = () => {},
): PeekerHandle {
  let target = false,
    timer = 0;
  const shown = (): boolean => root.classList.contains(cls);
  const set = (v: boolean): void => {
    if (shown() === v) return;
    root.classList.toggle(cls, v);
    changed(v);
  };
  const apply = (): void => {
    timer = 0;
    if (!target && busy()) return;
    set(target);
  };
  return {
    shown,
    want(v, ms = v ? DWELL : LEAVE) {
      if (v === target && (timer || shown() === v)) return;
      target = v;
      clearTimeout(timer);
      timer = 0;
      if (ms) timer = setTimeout(apply, ms);
      else apply();
    },
    check() {
      if (!target && !timer && shown() && !busy()) set(false);
    },
  };
}
