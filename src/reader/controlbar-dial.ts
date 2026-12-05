import type { Ctx } from '../types/ctx.ts';
import { extend } from '../core/lang.ts';
import { nudge as step } from '../core/model.ts';
import { make, icon, setIcon, setLabel } from '../ui/dom.ts';
import { hoverPop } from '../ui/hoverpop.ts';

export interface SliderSpec {
  min: number;
  max: number;
  step: number;
  get(): number;
  set(v: number): void;
  text(v: number): string;
}
export interface SliderPreset {
  value: number;
  text: string;
}
export interface SliderOptions {
  slider: SliderSpec;
  presets?: readonly SliderPreset[];
}
export interface SliderHandle {
  range: HTMLInputElement;
  value: HTMLOutputElement;
  presets: HTMLDivElement;
  sync(label?: string): void;
}
export interface DialOptions extends SliderOptions {
  id: string;
  cls?: string;
  label(): string;
  face(btn: HTMLButtonElement): void;
  click(): void;
  nudge(d: number): void;
  extra?: HTMLElement;
}
export interface DialHandle {
  button: HTMLButtonElement;
  pop: HTMLDivElement;
  sync(): void;
  hide(): void;
}
export interface VolumeModel {
  set(v: number): void;
  toggleMute(): void;
  nudge(d: number): void;
  level(): number;
  slider: SliderSpec;
  presets: SliderPreset[];
}
export interface VolumeDialHandle extends DialHandle {
  nudge(d: number): void;
}
interface VolumeMedia {
  readonly volume: number;
  readonly muted: boolean;
  setVolume(v: number, hud?: unknown): void;
  setMuted(on: boolean): void;
  volIcon(): string;
}

extend({
  cbVolume: ['Volume', '音量', '音量', '볼륨'],
  cbMute: ['Mute', '静音', 'ミュート', '음소거'],
  cbUnmute: ['Unmute', '取消静音', 'ミュート解除', '음소거 해제'],
});

const ARROWS: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 };

export function arrows(btn: HTMLElement, nudge: (d: number) => void): void {
  btn.addEventListener('keydown', (e) => {
    const d = ARROWS[e.key];
    if (d == null) return;
    e.preventDefault();
    e.stopPropagation();
    nudge(d);
  });
}

export function slider(opt: SliderOptions): SliderHandle {
  const range = make('input', 'dial-range'),
    value = make('output', 'dial-value'),
    presets = make('div', 'dial-presets');
  range.type = 'range';
  Object.assign(range, { min: opt.slider.min, max: opt.slider.max, step: opt.slider.step });
  range.addEventListener('input', () => opt.slider.set(Number(range.value)));
  range.addEventListener('keydown', (e) => e.stopPropagation()); // 方向键只调这个滑杆，不翻屏
  for (const p of opt.presets ?? []) {
    const b = make('button', 'dial-preset', p.text);
    b.dataset.value = String(p.value);
    b.addEventListener('click', () => opt.slider.set(p.value));
    presets.append(b);
  }
  function sync(label?: string) {
    const v = opt.slider.get();
    if (label) range.setAttribute('aria-label', label);
    if (document.activeElement !== range) range.value = String(v);
    range.style.setProperty('--v', String((v - opt.slider.min) / (opt.slider.max - opt.slider.min)));
    value.textContent = opt.slider.text(v);
    for (const b of presets.children)
      b.setAttribute('aria-pressed', String(Math.abs(Number((b as HTMLElement).dataset.value) - v) < 1e-6));
  }
  return { range, value, presets, sync };
}
export function wheelOn(el: HTMLElement & { disabled?: boolean }, nudge: (d: number) => void): void {
  el.addEventListener(
    'wheel',
    (e) => {
      if (el.disabled || !e.deltaY) return;
      e.preventDefault();
      nudge(e.deltaY < 0 ? 1 : -1);
    },
    { passive: false },
  );
}

export function dial(opt: DialOptions): DialHandle {
  const btn = make('button', 'cb-btn cb-dial keep-pop ' + (opt.cls ?? ''));
  btn.dataset.id = opt.id;
  const pop = make('div', 'cb-pop dial-pop'),
    s = slider(opt);
  pop.dataset.for = opt.id;
  const line = make('div', 'dial-line');
  line.append(s.range, s.value);
  pop.append(...(opt.extra ? [opt.extra] : []), line, s.presets);

  const { hide } = hoverPop(btn, pop, sync);
  btn.addEventListener('click', () => opt.click());
  wheelOn(btn, opt.nudge);
  arrows(btn, opt.nudge);
  function sync() {
    opt.face(btn);
    const label = opt.label();
    btn.setAttribute('aria-label', label);
    btn.title = label;
    s.sync(label);
    if (btn.disabled) hide();
  }
  return { button: btn, pop, sync, hide };
}

export function volumeModel(ctx: Ctx, hud: unknown = null): VolumeModel {
  const M = () => ctx.media as (Ctx['media'] & VolumeMedia) | undefined;
  const set = (v: number) => M()?.setVolume(v, hud),
    toggleMute = () => {
      const m = M();
      if (m) m.setMuted(!m.muted);
    },
    nudge = (d: number) => {
      const m = M();
      if (m) set(step(m.muted ? 0 : m.volume, d));
    },
    level = () => {
      const m = M();
      return m ? (m.muted ? 0 : Math.round(m.volume * 100)) : 100;
    };
  return {
    set,
    toggleMute,
    nudge,
    level,
    slider: { min: 0, max: 100, step: 5, get: level, set: (v) => set(v / 100), text: (v) => v + '%' },
    presets: [25, 50, 75, 100].map((v) => ({ value: v, text: v + '%' })),
  };
}

export function volumeDial(ctx: Ctx, { cls = '', hud = null }: { cls?: string; hud?: unknown } = {}): VolumeDialHandle {
  const M = () => ctx.media as Ctx['media'] | undefined,
    { t } = ctx;
  const { toggleMute, nudge, level, slider: sl, presets } = volumeModel(ctx, hud);
  const mute = make('button', 'cb-btn dial-mute');
  mute.append(icon('volume-x'));
  mute.addEventListener('click', toggleMute);
  const d = dial({
    id: 'volume',
    cls: ('cb-volume ' + cls).trim(),
    label: () => t('cbVolume') + ' ' + level() + '%',
    face: (b) => {
      if (!b.firstChild) b.append(icon('volume'));
      setIcon(b, M()?.volIcon() ?? 'volume');
      b.setAttribute('aria-pressed', String(!!M()?.muted));
    },
    click: toggleMute,
    nudge,
    slider: sl,
    presets,
    extra: mute,
  });
  function sync() {
    d.sync();
    const m = M()?.muted;
    setIcon(mute, m ? 'volume-x' : 'volume'); // 图标表示当前状态：静音时带 ×；提示写点击后的动作
    setLabel(mute, t(m ? 'cbUnmute' : 'cbMute'));
    mute.setAttribute('aria-pressed', String(!!m));
  }
  sync();
  return { button: d.button, pop: d.pop, sync, hide: d.hide, nudge };
}
