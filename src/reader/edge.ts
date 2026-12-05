// 边缘呼出与悬停延时收起（toolbar/panel/controlbar 共用）：pointermove 兜底面板弹出时浏览器未必补发 enter/leave。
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
export const atEdge = (side: EdgeSide, e: PointerEvent | MouseEvent, inset = 0, box: EdgeBox | null = null): boolean =>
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
    watch(e: PointerEvent) {
      if (inside(e)) return stay();
      timer ||= setTimeout(() => {
        timer = 0;
        if (idle()) close();
      }, leave);
    },
  };
}

// 缓存顶缘起点，避免在 pointermove 里读布局；仅在窗口、WCO 或 --top 样式变化时失效。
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
