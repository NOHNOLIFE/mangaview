// 边缘呼出（顶部工具栏 toolbar.ts、右侧缩略图栏 panel.ts、底部总控栏 controlbar.ts 共用）：
// - edgeReveal：鼠标进入 side 边的触发区（atEdge，距离见上方的 EDGE）并停留 dwell 毫秒即 open()；条件不再成立或指针离开窗口即取消。
//   allow()：此刻允许呼出（没有对话框、没有显示、开关打开等，不依赖指针；先判触发区、再问它，所以读偏好也不在每次移动里发生）；near(e)：触发区的判定，默认是 atEdge(side, e, inset())。
//   inset 是顶缘的起点（窗口控件覆盖区以下），它要读布局，所以只在需要时算一次并缓存，窗口缩放、窗口控件区变化、根元素样式变化（--top）后重算，不在 pointermove 里读布局。
// - leaveWatch：呼出之后指针移开时延时收起：inside(e) 在栏上或触发区里就保持（stay），否则 leave 毫秒后若 idle()（没有悬停、没有键盘焦点）即 close()。
//   指针在新出现的面板下方时浏览器未必补发 pointerenter / pointerleave，所以由 pointermove 兜底。
// 边缘触发区（像素）：顶、左、右三边同为 EDGE；底缘（总控栏）为 EDGE_BOTTOM，宽一些，容易唤出。
// inset：顶缘从窗口控件覆盖区（--top）以下算起。box：按这个矩形（如播放器面板）而不是阅读界面的四边算。
// 指针在按钮、输入框、进度条等控件上时不算（靠边的控件如音频卡片的播放键、工具栏两端的按钮不被弹出的栏盖住）。
export type EdgeSide = 'left' | 'right' | 'top' | 'bottom';
export interface EdgeBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface EdgeRevealOptions {
  side: EdgeSide;
  inset?: (() => number) | null;
  dwell: number;
  allow: () => boolean;
  near?: ((e: PointerEvent) => boolean) | null;
  open: () => void;
}
export interface LeaveWatchOptions {
  leave: number;
  inside: (e: PointerEvent) => boolean;
  idle: () => boolean;
  close: () => void;
}
interface NavigatorWithWco extends Navigator {
  windowControlsOverlay?: EventTarget;
}

export const EDGE = 48,
  EDGE_BOTTOM = 72,
  CONTROLS = 'button, a[href], input, select, textarea, [role="slider"], .mv-tbox';
export const atEdge = (
  side: EdgeSide,
  e: PointerEvent | MouseEvent,
  inset = 0,
  box: EdgeBox | null = null,
): boolean =>
  !(e.target instanceof Element && e.target.closest(CONTROLS)) &&
  (side === 'left'
    ? e.clientX - (box?.left ?? 0) < EDGE
    : side === 'right'
      ? (box?.right ?? innerWidth) - e.clientX <= EDGE
      : side === 'top'
        ? e.clientY - (box?.top ?? 0) - inset < EDGE
        : (box?.bottom ?? innerHeight) - e.clientY <= EDGE_BOTTOM);
export function edgeReveal(
  _ctx: unknown,
  { side, inset = null, dwell, allow, near = null, open }: EdgeRevealOptions,
): { cancel: () => void } {
  let timer = 0;
  const cancel = (): void => {
    clearTimeout(timer);
    timer = 0;
  };
  document.addEventListener('pointermove', (e) => {
    const hit =
      e.pointerType === 'mouse' && !e.buttons && (near ? near(e) : atEdge(side, e, inset?.() ?? 0)) && allow();
    if (!hit) cancel();
    else if (!timer)
      timer = setTimeout(() => {
        timer = 0;
        if (allow()) open();
      }, dwell);
  });
  document.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget) cancel();
  });
  return { cancel };
}

export function leaveWatch({ leave, inside, idle, close }: LeaveWatchOptions): {
  stay: () => void;
  watch: (e: PointerEvent) => void;
} {
  let timer = 0;
  const stay = (): void => {
    clearTimeout(timer);
    timer = 0;
  };
  return {
    stay,
    // 在 pointermove 里调用（只在栏显示、由边缘呼出时调用）。
    watch(e: PointerEvent) {
      if (inside(e)) return stay();
      timer ||= setTimeout(() => {
        timer = 0;
        if (idle()) close();
      }, leave);
    },
  };
}

// 缓存的顶缘起点：measure() 读布局，失效条件见文件开头。
export function cachedInset(measure: () => number): () => number {
  let value: number | null = null;
  const dirty = (): void => {
    value = null;
  };
  addEventListener('resize', dirty);
  (navigator as NavigatorWithWco).windowControlsOverlay?.addEventListener('geometrychange', dirty);
  new MutationObserver(dirty).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  return () => (value ??= measure());
}
