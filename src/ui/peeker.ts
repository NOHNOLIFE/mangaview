export const DWELL = 150,
  LEAVE = 400;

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
